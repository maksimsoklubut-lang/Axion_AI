// ZIP "stored" entries with UTF-8 filenames, CRC32 and a central directory.
const utf8 = new TextEncoder();
function header(size, fields) {
  const bytes = new Uint8Array(size),
    v = new DataView(bytes.buffer);
  for (const [offset, width, value] of fields) v['setUint' + width](offset, value, true);
  return bytes;
}
function crc32(bytes) {
  let crc = -1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ -1) >>> 0;
}
export function zipFiles(files) {
  const blocks = [],
    catalog = [];
  let offset = 0,
    centralSize = 0;
  for (const [name, text] of Object.entries(files)) {
    const path = utf8.encode(name),
      data = utf8.encode(text),
      crc = crc32(data);
    const local = header(30, [
      [0, 32, 0x04034b50],
      [4, 16, 20],
      [6, 16, 0x800],
      [12, 16, 33],
      [14, 32, crc],
      [18, 32, data.length],
      [22, 32, data.length],
      [26, 16, path.length],
    ]);
    const central = header(46, [
      [0, 32, 0x02014b50],
      [4, 16, 20],
      [6, 16, 20],
      [8, 16, 0x800],
      [14, 16, 33],
      [16, 32, crc],
      [20, 32, data.length],
      [24, 32, data.length],
      [28, 16, path.length],
      [42, 32, offset],
    ]);
    blocks.push(local, path, data);
    catalog.push(central, path);
    offset += local.length + path.length + data.length;
    centralSize += central.length + path.length;
  }
  const end = header(22, [
    [0, 32, 0x06054b50],
    [8, 16, catalog.length / 2],
    [10, 16, catalog.length / 2],
    [12, 32, centralSize],
    [16, 32, offset],
  ]);
  return new Blob([...blocks, ...catalog, end], { type: 'application/zip' });
}
