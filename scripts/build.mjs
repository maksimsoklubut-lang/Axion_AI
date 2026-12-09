import { build } from 'esbuild';
import { mkdir, cp, readFile, writeFile, readdir } from 'node:fs/promises';
const vendor = 'assets/vendor';
await mkdir(vendor, { recursive: true });
const entries = {
  auth: ['@supabase/supabase-js', 'export { createClient }'],
  markdown: ['markdown-it', 'export { default }'],
  math: ['katex', 'export { default }'],
  grapheme: ['unicode-segmenter/grapheme', 'export { graphemeSegments }'],
};
for (const [name, [pkg, exp]] of Object.entries(entries)) {
  await bundle(name, exp + ' from ' + JSON.stringify(pkg));
}
await bundle(
  'highlight',
  `import Prism from 'prismjs';
import 'prismjs/components/prism-python';
import 'prismjs/components/prism-json';
import 'prismjs/components/prism-bash';
import 'prismjs/components/prism-sql';
import 'prismjs/components/prism-typescript';
export default Prism;`,
);
async function bundle(name, contents) {
  await build({
    stdin: { contents, resolveDir: process.cwd() },
    bundle: true,
    format: 'esm',
    platform: 'browser',
    minify: true,
    target: 'es2020',
    outfile: vendor + '/' + name + '.js',
    legalComments: 'eof',
    define: { 'process.env.NODE_ENV': '"production"' },
  });
}
const fonts = vendor + '/fonts';
await mkdir(fonts, { recursive: true });
for (const subset of ['cyrillic', 'latin']) {
  await cp(
    'node_modules/@fontsource-variable/manrope/files/manrope-' + subset + '-wght-normal.woff2',
    fonts + '/manrope-' + subset + '.woff2',
  );
}
let css = await readFile('node_modules/katex/dist/katex.min.css', 'utf8');
css = css.replace(/,url\(fonts\/[^)]+\) format\("(woff|truetype)"\)/g, '');
await writeFile(vendor + '/math.css', css);
for (const file of await readdir('node_modules/katex/dist/fonts')) {
  if (file.endsWith('.woff2'))
    await cp('node_modules/katex/dist/fonts/' + file, fonts + '/' + file);
}
const lock = JSON.parse(await readFile('package-lock.json', 'utf8'));
const licenses = [];
for (const path of Object.keys(lock.packages).sort()) {
  if (!path || lock.packages[path].dev) continue;
  const file = (await readdir(path)).find((f) => /^licen[sc]e(\.md|\.txt)?$/i.test(f));
  if (file) licenses.push(path.slice(13) + '\n' + (await readFile(path + '/' + file, 'utf8')));
}
await writeFile(vendor + '/LICENSES.txt', licenses.join('\n\n'));
