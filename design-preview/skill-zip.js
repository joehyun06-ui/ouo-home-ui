/* Local, read-only ZIP import. Only selected text is inflated. No extraction
   to disk, remote references, execution, or persistent archive storage. */
((root, factory) => {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GuitingSkillZip = factory();
})(globalThis, () => {
  'use strict';
  const archiveLimit = 10 * 1024 * 1024, maxEntries = 512, textLimit = 64 * 1024;
  const encoder = new TextEncoder();
  function check(ok, error = 'zipInvalid') {
    if (!ok) throw Error(error);
  }
  function decode(bytes) {
    try { return new TextDecoder('utf-8', {fatal:true}).decode(bytes); }
    catch { throw Error('utf8'); }
  }
  function entryName(raw, flags) {
    try { return decode(raw); }
    catch (error) {
      // Older Chinese Windows ZIP writers may use the system code page
      // for unmarked filenames. Text documents themselves must be UTF-8.
      if (flags & 0x800) throw error;
      try { return new TextDecoder('gb18030', {fatal:true}).decode(raw); }
      catch { throw error; }
    }
  }
  function crc32(data) {
    let crc = -1;
    for (const byte of data) {
      crc ^= byte;
      for (let j = 0; j < 8; j++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    return (crc ^ -1) >>> 0;
  }

  // Read the central directory first so streaming writers with data
  // descriptors work too. Check the matching local record before slicing.
  function directory(data) {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const u16 = pos => view.getUint16(pos, true);
    const u32 = pos => view.getUint32(pos, true);
    const last = data.length - 22, first = Math.max(0, last - 65535);
    let end = last;
    while (end >= first && !(u32(end) === 0x06054b50 && end + u16(end + 20) === last)) end--;
    check(end >= first);
    const count = u16(end + 10), start = u32(end + 16);
    check(!u16(end + 4) && !u16(end + 6) && u16(end + 8) === count, 'zipFormat');
    check(count <= maxEntries, 'zipCount');
    check(start + u32(end + 12) === end);
    const names = new Set(), entries = [], ranges = [];
    let pos = start;
    for (let i = 0; i < count; i++) {
      check(pos + 46 <= end && u32(pos) === 0x02014b50);
      const flags = u16(pos + 8), method = u16(pos + 10), crc = u32(pos + 16);
      const packed = u32(pos + 20), size = u32(pos + 24), length = u16(pos + 28);
      const offset = u32(pos + 42), attr = u32(pos + 38);
      check(!(flags & 0x2041), 'zipLocked');
      check(!u16(pos + 34) && size !== 0xffffffff && packed !== 0xffffffff, 'zipFormat');
      check(length > 0 && length <= 1024 && pos + 46 + length <= end);
      const raw = data.subarray(pos + 46, pos + 46 + length);
      pos += 46 + length + u16(pos + 30) + u16(pos + 32);
      check(offset + 30 <= start && u32(offset) === 0x04034b50);
      check(u16(offset + 6) === flags && u16(offset + 8) === method && u16(offset + 26) === length);
      const from = offset + 30 + length + u16(offset + 28);
      check(from + packed <= start && raw.every((v, n) => v === data[offset + 30 + n]));
      if (!(flags & 8)) {
        check(u32(offset + 14) === crc && u32(offset + 18) === packed && u32(offset + 22) === size);
      }
      ranges.push([offset, from + packed]);
      const path = entryName(raw, flags).normalize('NFC').replaceAll('\\', '/').replace(/^(?:\.\/)+/, '');
      if (!path && !size) continue; // Optional "./" root directory entry.
      const folder = path.endsWith('/'), parts = path.split('/');
      if (folder) parts.pop();
      check((attr >>> 28) !== 10 && !/[\x00-\x1f\x7f:\u202a-\u202e\u2066-\u2069]/.test(path) &&
        parts.every(p => p && p !== '.' && p !== '..'), 'zipPath');
      if (folder || parts.some(p => p === '__MACOSX' || p.startsWith('._') || p === '.DS_Store')) continue;
      const key = path.toLowerCase();
      check(!names.has(key), 'zipPath');
      names.add(key);
      entries.push({path, method, crc, size, data:data.subarray(from, from + packed)});
    }
    check(pos === end);
    ranges.sort((a,b) => a[0] - b[0]);
    for (let i = 1; i < ranges.length; i++) check(ranges[i-1][1] <= ranges[i][0]);
    return entries;
  }

  async function inflate(data, size) {
    let stream;
    try { stream = new DecompressionStream('deflate-raw'); }
    catch { throw Error('zipBrowser'); }
    // Never trust the declared output size or buffer unlimited stream output.
    let offset = 0, written = 0;
    const reader = new ReadableStream({
      pull(controller) {
        if (offset === data.length) return controller.close();
        const chunk = data.subarray(offset, offset + 1024);
        offset += chunk.length;
        controller.enqueue(chunk);
      }
    }).pipeThrough(stream).getReader();
    const out = new Uint8Array(size);
    try {
      for (;;) {
        const {value, done} = await reader.read();
        if (done) break;
        check(value.length <= size - written);
        out.set(value, written);
        written += value.length;
      }
      check(written === size);
      return out;
    } catch {
      reader.cancel().catch(() => {});
      throw Error('zipInvalid');
    } finally { reader.releaseLock(); }
  }
  async function read(entry) {
    check(entry.size <= textLimit, 'large');
    check(entry.method === 0 || entry.method === 8, 'zipFormat');
    const data = entry.method === 8 ? await inflate(entry.data, entry.size) : entry.data;
    check(data.length === entry.size && crc32(data) === entry.crc);
    const text = decode(data).replace(/\r\n?/g, '\n');
    check(!/[\x00-\x08\x0b-\x1f\x7f]/.test(text), 'utf8');
    return text;
  }
  function titleOf(text, fallback) {
    const yaml = text.match(/^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/)?.[1];
    const name = yaml?.match(/^name:[ \t]*([^\n]+)$/m)?.[1].trim().replace(/^['"]|['"]$/g, '');
    return name || text.match(/^#[ \t]+(.+)$/m)?.[1].trim() || fallback;
  }
  function referenced(text, name) {
    // Avoid selecting "notes.md" just because "old-notes.md" was mentioned.
    for (let i = text.indexOf(name); i !== -1; i = text.indexOf(name, i + name.length)) {
      const start = text.slice(Math.max(0,i-2), i) === './' ? i-2 : i;
      if (!/[\w./-]/.test(text[start-1] || '') && !/[\w/-]/.test(text[i+name.length] || '')) return true;
    }
    return false;
  }
  async function open(file) {
    check(file.size <= archiveLimit, 'zipLarge');
    const buffer = await file.arrayBuffer();
    check(buffer.byteLength === file.size);
    const files = directory(new Uint8Array(buffer));
    const mains = files.filter(f => /(^|\/)skill\.md$/i.test(f.path));
    check(mains.length, 'zipMissing');
    // A file belongs to the nearest enclosing skill. A parent skill must
    // never pull in another skill's instructions or supplementary files.
    const folder = path => path.slice(0, path.lastIndexOf('/') + 1);
    const roots = new Set(mains.map(f => folder(f.path)));
    function owner(path) {
      let dir = folder(path);
      while (dir && !roots.has(dir)) dir = folder(dir.slice(0,-1));
      return dir;
    }
    async function select(path) {
      const main = mains.find(f => f.path === path);
      check(main);
      const text = await read(main);
      check(text.trim(), 'body');
      const prefix = folder(path);
      const related = files.filter(f => f !== main && f.path.startsWith(prefix) && owner(f.path) === prefix);
      const refs = new Map(), choices = [];
      for (const f of related) {
        const name = f.path.slice(prefix.length);
        if (!/\.(md|markdown|txt)$/i.test(name) || /(^|\/)\./.test(name)) continue;
        refs.set(name,f);
        const available = f.size <= textLimit && [0,8].includes(f.method);
        choices.push({name, size:f.size, available,
          checked:available && (/^references\//i.test(name) || referenced(text,name))});
      }
      const fallback = prefix.split('/').at(-2) || file.name.replace(/\.zip$/i, '');
      const title = titleOf(text, fallback);
      const intro = '\n\n---\n\n## 随附资料\n\n文中引用的下列文件已按相对路径附在此处，可直接查阅。';
      const section = name => '\n\n### `' + name.replaceAll('`', 'ˋ') + '`\n\n';
      function estimate(names) {
        let n = encoder.encode(text + (names.length ? intro : '')).length;
        for (const name of names) {
          check(refs.has(name));
          n += encoder.encode(section(name)).length + refs.get(name).size;
        }
        return n;
      }
      async function compose(names) {
        check(estimate(names) <= textLimit, 'zipBudget');
        let body = text + (names.length ? intro : '');
        for (const name of names) body += section(name) + await read(refs.get(name));
        check(encoder.encode(body).length <= textLimit, 'zipBudget');
        return {title, body};
      }
      return {title, choices, ignored:related.length - refs.size, estimate, compose};
    }
    return {paths:mains.map(f => f.path), select};
  }
  return Object.freeze({open, titleOf});
});
