// Axion Canvas. All conversion, extraction and preview run on the device.
const asset = (path) => new URL('./vendor/studio/' + path, import.meta.url).href
const zipTools = () => import('./vendor/studio/fflate.js')
const translator = (lang) => (ru, en) =>
  (typeof lang === 'string' ? lang : document.documentElement.lang || navigator.language).startsWith('ru')
    ? ru
    : en
const fileName = (name) =>
  String(name || '')
    .replace(/[\x00-\x1f<>:"/\\|?*\u202a-\u202e\u2066-\u2069]/g, '_')
    .trim()
    .slice(0, 160)
    .replace(/^\.+|[. ]+$/g, '') || 'document.txt'
const extension = (name) => (name.includes('.') ? name.split('.').pop().toLowerCase() : '')
const MAX_TEXT = 160000
const MiB = 1024 ** 2

// Process images as pixels. SVG is always opened as editable text.
async function imageData(file, t) {
  const img = await createImageBitmap(file)
  try {
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d', { alpha: false })
    let scale = Math.min(1, 1600 / Math.max(img.width, img.height))
    for (let i = 0; i < 7; i++) {
      canvas.width = Math.max(1, Math.round(img.width * scale))
      canvas.height = Math.max(1, Math.round(img.height * scale))
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      const url = canvas.toDataURL('image/jpeg', Math.max(0.7, 0.9 - 0.05 * i))
      if (url.startsWith('data:image/jpeg;base64,') && url.length <= 640000) return url
      scale *= 0.8
    }
    throw new Error(t('Не удалось сжать изображение.', 'Could not compress image.'))
  } finally {
    img.close()
  }
}

async function extractPDF(file, t, check) {
  const pdf = await import('./vendor/studio/pdf.min.mjs')
  pdf.GlobalWorkerOptions.workerSrc = asset('pdf.worker.min.mjs')
  const task = pdf.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    useWorkerFetch: false,
    useWasm: false,
    disableFontFace: true,
    isEvalSupported: false,
    stopAtErrors: true,
  })
  let text = ''
  try {
    const doc = await task.promise
    if (doc.numPages > 150)
      throw new Error(t('Выберите PDF до 150 страниц.', 'Choose a PDF with up to 150 pages.'))
    for (let i = 1; i <= doc.numPages; ++i) {
      const page = await doc.getPage(i)
      const { items } = await page.getTextContent()
      for (const item of items) {
        if (item.str !== undefined) text += item.str + (item.hasEOL ? '\n' : ' ')
        check(text.length)
      }
      text += '\n'
      page.cleanup()
    }
    if (!text.trim())
      throw new Error(
        t(
          'В PDF нет текста. Прикрепите скан как изображение.',
          'No text in PDF. Attach the scan as an image.',
        ),
      )
    return text.trim()
  } finally {
    await task.destroy()
  }
}

const xmlNodes = (node, tag) => Array.from(node.getElementsByTagNameNS('*', tag))
const xmlText = (node) =>
  xmlNodes(node, 't')
    .map((n) => n.textContent)
    .join('')
async function extractOffice(file, ext, t, check) {
  const { unzipSync, strFromU8 } = await zipTools()
  const allow = {
    docx: /^word\/document\.xml$/,
    xlsx: /^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/,
    pptx: /^ppt\/slides\/slide\d+\.xml$/,
  }
  let bytes = 0,
    entries = 0
  const files = unzipSync(new Uint8Array(await file.arrayBuffer()), {
    filter: (entry) => {
      if (++entries > 4096)
        throw new Error(t('Слишком много частей документа.', 'Too many document parts.'))
      if (!allow[ext].test(entry.name)) return false
      bytes += Math.max(entry.originalSize, entry.size)
      if (bytes > 12 * MiB) throw new Error(t('Документ слишком объёмный.', 'Document is too large.'))
      return true
    },
  })
  function parse(name) {
    const data = strFromU8(files[name])
    if (/<!DOCTYPE/i.test(data))
      throw new Error(t('Этот формат XML не поддерживается.', 'Unsupported XML.'))
    const dom = new DOMParser().parseFromString(data, 'application/xml')
    if (dom.getElementsByTagName('parsererror').length)
      throw new Error(t('Повреждён документ.', 'Invalid document.'))
    return dom
  }
  const key = 'xl/sharedStrings.xml'
  const strings = files[key] ? xmlNodes(parse(key), 'si').map(xmlText) : []
  let text = ''
  for (const name of Object.keys(files).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))) {
    if (name === key) continue
    const xml = parse(name)
    if (ext === 'xlsx') {
      for (const row of xmlNodes(xml, 'row')) {
        let column = 0
        for (const cell of xmlNodes(row, 'c')) {
          const ref = cell.getAttribute('r')?.match(/^[A-Z]{1,3}/)?.[0]
          const index = ref ? [...ref].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) : column + 1
          const v = xmlNodes(cell, 'v')[0]?.textContent || ''
          const type = cell.getAttribute('t')
          const value = type === 's' ? strings[Number(v)] || '' : type === 'inlineStr' ? xmlText(cell) : v
          text += '\t'.repeat(Math.max(column ? 1 : 0, index - column - (column ? 0 : 1))) + value
          column = index
          check(text.length)
        }
        text += '\n'
        check(text.length)
      }
    } else {
      for (const p of xmlNodes(xml, 'p')) {
        text += xmlText(p) + '\n'
        check(text.length)
      }
    }
    text += '\n'
  }
  if (!text.trim()) throw new Error(t('Не удалось извлечь текст.', 'No extractable text.'))
  return text.replace(/\n+$/, '')
}

export async function readAttachment(file, lang) {
  const t = translator(lang)
  const name = fileName(file.name)
  const ext = extension(name)
  const check = (length) => {
    if (length > MAX_TEXT)
      throw new Error(
        t(
          'Лимит файла — 160 000 символов. Разделите его на части.',
          'Split this file into parts of up to 160,000 characters.',
        ),
      )
  }
  if (file.size > 12 * MiB) throw new Error(t('Выберите файл до 12 МБ.', 'Choose a file up to 12 MB.'))
  if (
    /^(png|jpe?g|gif|webp|bmp|avif)$/i.test(ext) ||
    /^image\/(png|jpeg|gif|webp|bmp|avif)$/.test(file.type)
  ) {
    return { name, image: await imageData(file, t) }
  }
  let text
  if (ext === 'pdf' || file.type === 'application/pdf') text = await extractPDF(file, t, check)
  else if (['docx', 'pptx', 'xlsx'].includes(ext)) text = await extractOffice(file, ext, t, check)
  else {
    if (file.size > MiB)
      throw new Error(t('Выберите текстовый файл до 1 МБ.', 'Choose a text file up to 1 MB.'))
    const bytes = new Uint8Array(await file.arrayBuffer())
    const encoding =
      bytes[0] === 255 && bytes[1] === 254
        ? 'utf-16le'
        : bytes[0] === 254 && bytes[1] === 255
          ? 'utf-16be'
          : 'utf-8'
    try {
      text = new TextDecoder(encoding, { fatal: true }).decode(bytes)
    } catch {
      text = null
    }
    if (text == null || text.includes('\0'))
      throw new Error(
        t(
          'Поддерживаются текст в UTF-8, изображения, PDF, DOCX, XLSX, PPTX.',
          'Use UTF-8 text, images, PDF, DOCX, XLSX or PPTX.',
        ),
      )
  }
  check(text.length)
  return { name, text }
}

// Build small, standards-based OOXML packages. Spreadsheet values stay strings,
// even when supplied text begins with a formula prefix.
const xml = (str) =>
  str
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
const ns = 'http://schemas.openxmlformats.org'
const rel = ns + '/officeDocument/2006/relationships'
const mime = 'application/vnd.openxmlformats-officedocument.'
function sheetColumn(index) {
  let label = ''
  while (index) {
    label = String.fromCharCode(65 + ((index - 1) % 26)) + label
    index = Math.floor((index - 1) / 26)
  }
  return label
}
function grid(text, name, t) {
  if (!/\t/.test(text) && !/\.csv$/i.test(name)) return text.split('\n').map((line) => [line])
  const sep = /\t/.test(text) ? '\t' : text.split('\n', 1)[0].includes(';') ? ';' : ','
  const rows = [[]]
  let cell = '',
    quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '"' && (quoted || !cell)) {
      if (quoted && text[i + 1] === '"') {
        cell += c
        ++i
      } else quoted = !quoted
    } else if (!quoted && (c === sep || c === '\n')) {
      rows.at(-1).push(cell)
      cell = ''
      if (c === '\n') rows.push([])
    } else cell += c
  }
  if (quoted) throw new Error(t('Проверьте кавычки в CSV.', 'Check CSV quotation marks.'))
  rows.at(-1).push(cell)
  return rows
}
async function archive(name, text, format, t) {
  const { zipSync, strToU8 } = await zipTools()
  if (format === 'zip')
    return new Blob([zipSync({ [fileName(name)]: strToU8(text) })], { type: 'application/zip' })
  const doc = format === 'docx'
  const main = doc ? 'word/document.xml' : 'xl/workbook.xml'
  const kind = doc ? 'wordprocessingml.document' : 'spreadsheetml.sheet'
  const relationships = (type, path) =>
    `<Relationships xmlns="${ns}/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/${type}" Target="${path}"/></Relationships>`
  const parts = {
    '[Content_Types].xml': `<Types xmlns="${ns}/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/>
      <Override PartName="/${main}" ContentType="${mime}${kind}.main+xml"/>
      ${doc ? '' : `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="${mime}spreadsheetml.worksheet+xml"/>`}
      </Types>`,
    '_rels/.rels': relationships('officeDocument', main),
  }
  if (doc) {
    const paragraphs = text.split('\n').map((line) => {
      const heading = /^#{1,3} /.test(line)
      const styles = heading ? '<w:b/><w:sz w:val="32"/>' : '<w:sz w:val="23"/>'
      return `<w:p><w:r><w:rPr>${styles}</w:rPr><w:t xml:space="preserve">${xml(line.replace(/^#{1,3} /, ''))}</w:t></w:r></w:p>`
    })
    parts[main] =
      `<w:document xmlns:w="${ns}/wordprocessingml/2006/main"><w:body>${paragraphs.join('')}<w:sectPr/></w:body></w:document>`
  } else {
    const spreadsheet = ns + '/spreadsheetml/2006/main'
    parts[main] =
      `<workbook xmlns="${spreadsheet}" xmlns:r="${rel}"><sheets><sheet name="Axion" sheetId="1" r:id="rId1"/></sheets></workbook>`
    parts['xl/_rels/workbook.xml.rels'] = relationships('worksheet', 'worksheets/sheet1.xml')
    const rows = grid(text, name, t).map((cells, r) => {
      if (cells.length > 16384 || cells.some((cell) => cell.length > 32767))
        throw new Error(
          t(
            'Таблица превышает лимит столбцов или длины ячейки.',
            'Sheet exceeds column or cell length limits.',
          ),
        )
      return `<row r="${r + 1}">${cells.map((cell, c) => `<c r="${sheetColumn(c + 1)}${r + 1}" t="inlineStr"><is><t xml:space="preserve">${xml(cell)}</t></is></c>`).join('')}</row>`
    })
    parts['xl/worksheets/sheet1.xml'] =
      `<worksheet xmlns="${spreadsheet}"><sheetFormatPr defaultColWidth="22" defaultRowHeight="16"/><sheetData>${rows.join('')}</sheetData></worksheet>`
  }
  return new Blob([zipSync(Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, strToU8(v)])))], {
    type: mime + kind,
  })
}

const libraries = new Map()
function loadScript(path) {
  if (!libraries.has(path))
    libraries.set(
      path,
      new Promise((resolve, reject) => {
        const script = document.createElement('script')
        script.src = asset(path)
        script.onload = resolve
        script.onerror = () => {
          libraries.delete(path)
          reject(new Error('Cannot load ' + path))
        }
        document.head.append(script)
      }),
    )
  return libraries.get(path)
}
async function pdfFile(name, text) {
  await loadScript('jspdf.umd.min.js')
  const font = await fetch(asset('LiberationSans-Regular.ttf'))
  if (!font.ok) throw new Error('Font unavailable')
  const data = new Uint8Array(await font.arrayBuffer())
  let binary = ''
  for (let i = 0; i < data.length; i += 8192) binary += String.fromCharCode(...data.subarray(i, i + 8192))
  const pdf = new window.jspdf.jsPDF({ unit: 'pt', format: 'a4', compress: true, putOnlyUsedFonts: true })
  pdf.addFileToVFS('LiberationSans-Regular.ttf', btoa(binary))
  pdf.addFont('LiberationSans-Regular.ttf', 'Liberation', 'normal')
  pdf.setFont('Liberation')
  pdf.setProperties({ title: name, creator: 'Axion Canvas' })
  let y
  function page() {
    pdf.setDrawColor('#FF3636').setLineWidth(3).line(48, 42, 76, 42)
    pdf.setTextColor('#686868').setFontSize(9).text(name.slice(0, 68), 85, 45)
    pdf.text(String(pdf.getNumberOfPages()), 546, 798, { align: 'right' })
    y = 81
  }
  page()
  for (const para of text.split('\n')) {
    const heading = /^#{1,3} /.test(para)
    const lineHeight = heading ? 24 : 16
    if (heading) y += 6
    pdf.setFontSize(heading ? 17 : 11)
    const lines = pdf.splitTextToSize(para.replace(/^#{1,3} /, '').replace(/\t/g, '    '), 496)
    for (const line of lines) {
      if (y > 760) {
        pdf.addPage()
        page()
      }
      pdf
        .setTextColor('#1D1D1E')
        .setFontSize(heading ? 17 : 11)
        .text(line, 48, y)
      y += lineHeight
    }
  }
  return pdf.output('blob')
}

async function slidesFile(name, text, t) {
  await loadScript('pptxgen.bundle.js')
  const ppt = new window.PptxGenJS()
  ppt.layout = 'LAYOUT_WIDE'
  ppt.author = 'Axion AI'
  ppt.title = name
  const pages = []
  const textWidth = 64
  for (const block of text.split(/^---\s*$|(?=^#{1,2} )/gm)) {
    if (!block.trim()) continue
    const lines = block.trim().split('\n')
    let heading = name
    if (lines[0].length <= 84) heading = lines.shift().replace(/^#{1,2} /, '')
    const body = []
    for (let line of lines) {
      while (line.length > textWidth) {
        const space = line.lastIndexOf(' ', textWidth)
        const cut = space > 22 ? space : textWidth
        body.push(line.slice(0, cut))
        line = line.slice(cut).trimStart()
      }
      body.push(line)
    }
    do {
      pages.push([heading, body.splice(0, 11).join('\n')])
      if (pages.length > 100)
        throw new Error(t('Сократите текст до 100 слайдов.', 'Shorten the text to 100 slides or fewer.'))
    } while (body.length)
  }
  if (!pages.length) pages.push([name, ''])
  for (const [i, [heading, body]] of pages.entries()) {
    const slide = ppt.addSlide()
    slide.background = { color: '151517' }
    slide.addShape(ppt.ShapeType.rect, {
      x: 0.74,
      y: 0.54,
      w: 0.52,
      h: 0.064,
      line: { transparency: 100 },
      fill: { color: 'FF3636' },
    })
    const opts = { x: 0.7, w: 11.92, fontFace: 'Arial', fit: 'shrink', valign: 'top', margin: 0.03 }
    slide.addText(heading, { ...opts, y: 0.85, h: 1.04, fontSize: 28, bold: true, color: 'FFFFFF' })
    slide.addText(body, { ...opts, y: 2.08, h: 4.7, fontSize: 20, color: 'DFDFE4' })
    slide.addText(String(i + 1).padStart(2, '0') + ' / ' + String(pages.length).padStart(2, '0'), {
      ...opts,
      y: 6.93,
      h: 0.3,
      align: 'right',
      fontSize: 11,
      color: 'B8B8BE',
    })
  }
  return ppt.write({ outputType: 'blob', compression: true })
}

async function download(name, text, format, t) {
  const blob =
    format === 'pdf'
      ? await pdfFile(name, text)
      : format === 'pptx'
        ? await slidesFile(name, text, t)
        : format === 'source'
          ? new Blob([text], { type: 'text/plain;charset=utf-8' })
          : await archive(name, text, format, t)
  const link = document.createElement('a')
  link.download = format === 'source' ? name : name.replace(/\.[^.]*$/, '') + '.' + format
  link.href = URL.createObjectURL(blob)
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60000)
}

function previewPage(name, text, interactive) {
  const kind = extension(name)
  const csp =
    "default-src 'none'; script-src " +
    (interactive ? "'unsafe-inline'" : "'none'") +
    "; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; worker-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'; manifest-src 'none'"
  let html
  if (['htm', 'html', 'svg'].includes(kind)) html = text
  else if (['js', 'mjs'].includes(kind) && interactive) {
    html =
      '<body><pre id="log"></pre><script>console.log=(...args)=>document.getElementById("log").append(args.join(" ")+"\\n"); window.onerror=console.log;<\/script><script>' +
      text.replace(/<\/script/gi, '<\\/script') +
      '<\/script>'
  } else if (kind === 'css') {
    html =
      '<style>' +
      text.replace(/<\/style/gi, '<\\/style') +
      '</style><main><h1>Axion</h1><p>Canvas</p><button>OK</button></main>'
  } else if (['md', 'markdown'].includes(kind) && window.marked) {
    const renderer = new window.marked.Renderer()
    renderer.html = ({ text }) => xml(text)
    renderer.image = ({ text }) => xml(text)
    html =
      '<style>body{font:16px/1.6 system-ui,sans-serif;color:#18181b;padding:24px;margin:auto;max-width:70ch;overflow-wrap:anywhere}pre,code{background:#f4f4f6;padding:.12em .25em;border-radius:4px}pre{padding:1em;overflow:auto}td,th{border:1px solid #ddd;padding:.5em}table{border-collapse:collapse;display:block;overflow:auto}blockquote{color:#555;border-left:3px solid #ff3644;padding-left:1em;margin-left:0}</style>' +
      window.marked.parse(text, { renderer })
  } else html = '<pre style="white-space:pre-wrap;overflow-wrap:anywhere">' + xml(text) + '</pre>'
  // Template parsing is inert. Remove navigations and discovery hints before
  // loading the sandbox; active scripting always needs a separate user action.
  const template = document.createElement('template')
  template.innerHTML = html
  template.content
    .querySelectorAll('meta,base,link,iframe,object,embed,frame,portal,noscript')
    .forEach((el) => el.remove())
  template.content.querySelectorAll('*').forEach((el) => {
    for (const attr of [
      'ping',
      'target',
      'srcset',
      'action',
      'formaction',
      'background',
      'attributionsrc',
    ])
      el.removeAttribute(attr)
    for (const attr of ['src', 'href', 'xlink:href', 'poster']) {
      if (!/^(?:#|data:(?:image|audio|video)\/)/i.test(el.getAttribute(attr) || ''))
        el.removeAttribute(attr)
    }
  })
  return (
    '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' +
    csp +
    '"><meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width, initial-scale=1"><body>' +
    template.innerHTML +
    '</body>'
  )
}

export function openStudio(file = {}, onSave, lang) {
  const t = translator(lang)
  const dialog = document.createElement('dialog')
  dialog.className = 'studio-shell'
  dialog.setAttribute('aria-label', 'Canvas')
  const icon = (id, fallback) =>
    window.lucide ? '<i data-lucide="' + id + '" width="17" height="17"></i>' : fallback
  const iconButton = (key, id, fallback, title) =>
    '<button class="studio-icon studio-' +
    key +
    '" title="' +
    title +
    '" aria-label="' +
    title +
    '">' +
    icon(id, fallback) +
    '</button>'
  dialog.innerHTML = `
    <div class="studio-top">
      <span class="studio-brand">${icon('panels-top-left', '')}Canvas</span>
      <input class="studio-name" maxlength="160" aria-label="${t('Имя файла', 'Filename')}" autocomplete="off" spellcheck="false">
      <button class="studio-preview" aria-pressed="false">${icon('eye', '')}${t('Просмотр', 'Preview')}</button>
      <button class="studio-save">${icon('check', '')}${t('Сохранить', 'Save')}</button>
      ${iconButton('close', 'x', '×', t('Закрыть', 'Close'))}
    </div>
    <div class="studio-bar">
      ${iconButton('undo', 'undo-2', '↶', t('Предыдущая версия', 'Previous version'))}
      ${iconButton('redo', 'redo-2', '↷', t('Следующая версия', 'Next version'))}
      <select class="studio-history" aria-label="${t('Версии этого сеанса', 'Session versions')}"></select>
      <span class="studio-gap"></span>
      <span class="studio-count"></span>
      <button class="studio-run" hidden>${icon('play', '')}${t('Запустить JS', 'Run JS')}</button>
    </div>
    <div class="studio-body">
      <textarea class="studio-editor" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" aria-label="${t('Содержимое файла', 'File contents')}" placeholder="${t('Введите текст или вставьте код…', 'Write something or paste code…')}"></textarea>
      <div class="studio-frame" hidden></div>
    </div>
    <div class="studio-status" role="status" hidden></div>
    <div class="studio-bottom">
      <form class="studio-instruct">
        ${icon('sparkles', '')}
        <input class="studio-prompt" maxlength="2000" autocomplete="off" aria-label="${t('Инструкции для Axion', 'Instructions for Axion')}" required>
        <button type="submit" class="studio-icon" title="${t('Отправить в чат', 'Send to chat')}" aria-label="${t('Отправить в чат', 'Send to chat')}">${icon('arrow-up', '↑')}</button>
      </form>
      <div class="studio-export">
        <select class="studio-type" aria-label="${t('Формат файла', 'File format')}">
          <option value="source">${t('Исходник', 'Source')}</option>
          ${['zip', 'pdf', 'docx', 'xlsx', 'pptx'].map((type) => '<option value="' + type + '">' + type.toUpperCase() + '</option>').join('')}
        </select>
        <button class="studio-download">${icon('download', '')}${t('Скачать', 'Download')}</button>
      </div>
    </div>`
  document.body.append(dialog)
  window.lucide?.createIcons({ attrs: { 'stroke-width': 1.7, 'aria-hidden': true } })
  const el = (key) => dialog.querySelector('.studio-' + key)
  const name = el('name'),
    editor = el('editor'),
    frame = el('frame'),
    history = el('history')
  const prompt = el('prompt'),
    type = el('type'),
    status = el('status')
  name.value = fileName(file.name || 'document.md')
  editor.value = file.text || ''
  const formats = ['pdf', 'docx', 'xlsx', 'pptx', 'zip']
  if (formats.includes(extension(name.value))) type.value = extension(name.value)
  const snapshot = () => ({ name: fileName(name.value), text: editor.value })
  const matches = (data) => data.name === fileName(name.value) && data.text === editor.value
  let saved = snapshot(),
    versions = [],
    cursor = -1,
    timer,
    renderTimer,
    saving = false
  let selection = [0, 0]
  const message = (text = '', error = false) => {
    status.hidden = !text
    status.textContent = text
    status.classList.toggle('studio-error', error)
  }
  function updateSelection() {
    selection = [editor.selectionStart, editor.selectionEnd]
    prompt.placeholder =
      selection[0] !== selection[1]
        ? t('Изменить выделение…', 'Edit selection…')
        : t('Попросить Axion…', 'Ask Axion to edit…')
  }
  function refresh() {
    const pending = !matches(versions[cursor])
    el('undo').disabled = cursor === 0 && !pending
    el('redo').disabled = cursor + 1 >= versions.length || pending
    el('count').textContent = editor.value.length.toLocaleString(lang) + ' ' + t('зн.', 'chars')
    history.replaceChildren(
      ...versions.map((v, i) => new Option(t('Версия ', 'Version ') + (i + 1) + ' · ' + v.time, i)),
    )
    history.value = String(cursor)
    el('save').classList.toggle('studio-dirty', !matches(saved))
    el('run').hidden = frame.hidden || !['html', 'htm', 'js', 'mjs'].includes(extension(name.value))
    updateSelection()
  }
  function capture() {
    clearTimeout(timer)
    if (cursor >= 0 && matches(versions[cursor])) return
    versions.length = cursor + 1
    versions.push({
      ...snapshot(),
      time: new Date().toLocaleTimeString(lang, {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }),
    })
    if (versions.length > 25) versions.shift()
    cursor = versions.length - 1
    refresh()
  }
  function restore(index) {
    if (index < 0 || !versions[index]) return
    clearTimeout(timer)
    cursor = index
    name.value = versions[index].name
    editor.value = versions[index].text
    message()
    refresh()
    preview()
  }
  function preview(active = false) {
    clearTimeout(renderTimer)
    frame.replaceChildren()
    if (frame.hidden) return
    const iframe = document.createElement('iframe')
    iframe.setAttribute('sandbox', active ? 'allow-scripts' : '')
    iframe.setAttribute(
      'allow',
      "camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'",
    )
    iframe.referrerPolicy = 'no-referrer'
    iframe.title = t('Предпросмотр файла', 'File preview')
    iframe.srcdoc = previewPage(name.value, editor.value, active)
    frame.append(iframe)
  }
  function changed() {
    clearTimeout(timer)
    clearTimeout(renderTimer)
    message()
    refresh()
    timer = setTimeout(capture, 1200)
    if (!frame.hidden) renderTimer = setTimeout(preview, 350)
  }
  editor.oninput = name.oninput = changed
  editor.onselect = editor.onkeyup = editor.onmouseup = editor.onblur = updateSelection
  el('preview').onclick = () => {
    frame.hidden = !frame.hidden
    el('preview').setAttribute('aria-pressed', String(!frame.hidden))
    el('body').classList.toggle('studio-split', !frame.hidden)
    refresh()
    preview()
  }
  el('run').onclick = () => {
    if (
      window.confirm(
        t(
          'Запустить скрипты в изолированном окне? Используйте только проверенный код. Скрипт может перенаправить окно или замедлить вкладку.',
          'Run scripts in an isolated frame? Only run trusted code. Scripts can navigate the frame or slow down this tab.',
        ),
      )
    )
      preview(true)
  }
  el('undo').onclick = () => {
    capture()
    restore(cursor - 1)
  }
  el('redo').onclick = () => restore(cursor + 1)
  history.onchange = () => {
    const selected = versions[Number(history.value)]
    capture()
    restore(versions.indexOf(selected))
  }
  async function save(forEdit = false) {
    if (saving) return false
    saving = true
    el('save').disabled = true
    try {
      capture()
      const current = snapshot()
      const persisted = await onSave?.(current)
      if (persisted === false) {
        message(
          t(
            'Временный чат. Для сохранения скачайте файл.',
            'Temporary chat. Download the file to keep it.',
          ),
        )
        return forEdit
      }
      saved = current
      refresh()
      message(t('Сохранено', 'Saved'))
      return true
    } catch (error) {
      message(error.message || String(error), true)
      return false
    } finally {
      saving = false
      el('save').disabled = false
    }
  }
  el('save').onclick = () => save()
  function leave() {
    if (
      !saving &&
      (matches(saved) ||
        window.confirm(t('Закрыть без сохранения изменений?', 'Discard unsaved changes?')))
    )
      dialog.close()
  }
  el('close').onclick = leave
  dialog.oncancel = (event) => {
    event.preventDefault()
    leave()
  }
  dialog.onclose = () => {
    clearTimeout(timer)
    clearTimeout(renderTimer)
    dialog.remove()
  }
  dialog.onkeydown = (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault()
      save()
    }
  }
  el('download').onclick = async () => {
    const btn = el('download')
    btn.disabled = true
    message()
    try {
      let target = fileName(name.value)
      if (type.value === 'source' && formats.includes(extension(target)))
        target = target.replace(/\.[^.]*$/, '.txt')
      await download(target, editor.value, type.value, t)
    } catch (error) {
      message(t('Ошибка экспорта. ', 'Export failed. ') + error.message, true)
    } finally {
      btn.disabled = false
    }
  }
  el('instruct').onsubmit = async (event) => {
    event.preventDefault()
    const instruction = prompt.value.trim()
    const [start, end] = selection
    if (!instruction || !(await save(true))) return
    const target =
      start === end
        ? ''
        : t('Измени только выделенный фрагмент', 'Only edit the selected section') +
          ' (' +
          start +
          '–' +
          end +
          ', UTF-16):\n' +
          editor.value.slice(start, end).slice(0, 2000) +
          '\n'
    const detail = {
      ...snapshot(),
      prompt:
        target +
        instruction +
        '\n' +
        t(
          'Верни полный обновлённый файл, сохрани остальное без изменений.',
          'Return the entire updated file and preserve all other content.',
        ),
    }
    dialog.close()
    window.dispatchEvent(new CustomEvent('axion-edit', { detail }))
  }
  capture()
  dialog.showModal()
  editor.focus()
}
