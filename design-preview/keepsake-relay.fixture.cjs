// In-process household for the browser suites. No session/provider traffic.
const assert = require('node:assert/strict');
const {change,address} = require('./keepsake-data.js');
module.exports = function household(token) {
  let version = 0;
  const rows = new Map();
  return async (req,res) => {
    assert.equal(req.headers.authorization,'Bearer ' + token);
    const send = (value,code = 200) => res.writeHead(code,{'Content-Type':'application/json',
      'Cache-Control':'private, no-store'}).end(JSON.stringify({ok:code === 200,contract_version:1,version,...value}));
    const items = [...rows.values()].filter(Boolean);
    if (req.method === 'GET') return send({items,cursor:''});
    assert.equal(req.method,'POST');
    let text = '';
    for await (const chunk of req.setEncoding('utf8')) text += chunk;
    const body = JSON.parse(text), previous = version;
    const conflict = () => send({error:'changed'},409);
    if (body.op === 'create') {
      const item = body.item;
      if (JSON.stringify(rows.get(item.id)) === JSON.stringify(item)) return send({item,previous});
      if (rows.has(item.id) || items.some(other => address(other.space,other) === address(item.space,item))) return conflict();
      rows.set(item.id,item);
      version++;
      return send({item,previous});
    }
    const before = rows.get(body.id);
    if (!before || before.revision !== body.revision) return conflict();
    const item = change(before,body.op,body.fields ?? body.level);
    rows.set(body.id,item);
    version++;
    send({item,previous});
  };
};
