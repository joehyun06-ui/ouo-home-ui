// Synthetic records only. Use Node's independent compressor and CRC implementation.
const {deflateRawSync,crc32} = require('node:zlib');
function bundle(items) {
  const records = [], central = [];
  let start = 0;
  for (const [path, value, options={}] of items) {
    const name = Buffer.from(path), body = Buffer.from(value);
    const method = options.stored ? 0 : 8;
    const data = method ? deflateRawSync(body) : body;
    const flags = (options.legacy ? 0 : 0x800) | (options.descriptor ? 8 : 0) | (options.locked ? 1 : 0);
    const metadata = Buffer.alloc(12);
    metadata.writeUInt32LE(crc32(body),0);
    metadata.writeUInt32LE(data.length,4);
    metadata.writeUInt32LE(options.declared ?? body.length,8);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20,4);
    local.writeUInt16LE(flags,6);
    local.writeUInt16LE(method,8);
    if (!options.descriptor) metadata.copy(local,14);
    local.writeUInt16LE(name.length,26);
    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50);
    header.writeUInt16LE(0x0314,4);
    local.copy(header,6,4,14);
    metadata.copy(header,16);
    header.writeUInt16LE(name.length,28);
    if (options.link) header.writeUInt32LE(0xa1ff0000,38);
    header.writeUInt32LE(start,42);
    const extra = options.descriptor ? Buffer.concat([Buffer.from([80,75,7,8]),metadata]) : Buffer.alloc(0);
    records.push(local,name,data,extra);
    central.push(header,name);
    start += local.length + name.length + data.length + extra.length;
  }
  const dir = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(items.length,8);
  end.writeUInt16LE(items.length,10);
  end.writeUInt32LE(dir.length,12);
  end.writeUInt32LE(start,16);
  return Buffer.concat([...records,dir,end]);
}
module.exports = {bundle};
