/* Manual, account-local projections. A source can belong to both spaces.
   source_id(s) always identify the original. id belongs to this placement only. */
((root, factory) => {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./home-data.js'));
  else root.GuitingKeepsakeData = factory(root.GuitingHomeData);
})(globalThis, home => {
  'use strict';
  const levels = Object.freeze({core:'核心', protected:'守护', sealed:'封存'});
  const uuid = () => crypto.randomUUID();
  const text = (s, limit) => typeof s === 'string' && s.length <= limit;
  const filled = (s, limit) => text(s, limit) && !!s.trim();
  const validId = id => filled(id, 4096);
  const validIds = ids => Array.isArray(ids) && ids.length > 0 && ids.length <= 64 && ids.every(validId);
  const check = (ok, code = 'invalid') => { if (!ok) throw Error(code); };
  const address = (space, {source}) => JSON.stringify([space, source.kind, source.id]);
  const pick = (value, names) => Object.fromEntries(names.filter(k => Object.hasOwn(value,k)).map(k => [k,value[k]]));

  // Use the existing version-pinned favorite as a reference, never store
  // credentials, media URLs or a copy of a world book manuscript.
  function fromFavorite(item) {
    check(home.isFavorite(item));
    const reference = pick(item, ['id','version','savedAt','title','role','messageAt','hasAttachments','chapter','text']);
    reference.source = pick(item.source, ['sessionId','conversationId','messageId','textHash','imageCount','imageHash','bookId','n']);
    if (item.version !== 3) reference.source.range = item.source.range ? pick(item.source.range,['start','end']) : null;
    const ids = item.source_ids ?? item.source.source_ids;
    const source_id = [item.source_id,item.source.source_id,validIds(ids) && ids[0],item.id].find(validId);
    return {source_id, source_ids:validIds(ids) ? [...ids] : [source_id], source:{kind:'favorite',id:item.id,reference},
      title:item.version === 3 ? item.chapter : item.title, text:''};
  }
  function fromEvidence(row, sessionId, conversationId, title) {
    check(row.status === 'found' && filled(row.answer,4000) && validIds(row.sources));
    return {source_id:row.sources[0], source_ids:[...row.sources], text:row.answer, title,
      source:{kind:'memory', id:JSON.stringify([sessionId,row.case,row.sources]), sessionId,conversationId, asOf:row.asOf}};
  }
  function written() {
    const id = 'local:' + uuid();
    return {source_id:id, source_ids:[id], source:{kind:'manual', id}, title:'', text:''};
  }
  function content(item) {
    const f = item.source.reference;
    if (!f) return item.text;
    if (f.version === 3) return f.chapter + ' · V' + f.source.n;
    if (f.version === 2) return f.source.imageCount + ' 张图片';
    return f.text;
  }
  function origin(item) {
    return item.source.reference?.source || item.source;
  }
  function valid(item) {
    if (item?.schema !== 1 || !validId(item.id) || !validId(item.revision) ||
        !validId(item.source_id) || !validIds(item.source_ids) || !filled(item.source?.id,32768) ||
        !filled(item.title,240) || !text(item.note,2000) ||
        ![item.createdAt,item.updatedAt].every(d => text(d,40) && Number.isFinite(Date.parse(d))) ||
        !(item.space === 'deep' ? item.level === null : item.space === 'chapel' && Object.hasOwn(levels,item.level))) return false;
    const s = item.source;
    if (s.kind === 'favorite') return home.isFavorite(s.reference) && s.id === s.reference.id && item.text === '';
    if (s.reference !== undefined) return false;
    if (s.kind === 'memory') return validId(s.sessionId) && validId(s.conversationId) && filled(item.text,4000) && text(s.asOf,10);
    return s.kind === 'manual' && s.id === item.source_id && filled(item.text,12000);
  }
  function permissions(item) {
    const free = item.level === null || item.level === 'core';
    return {title:free, text:free && item.source.kind === 'manual', note:item.level !== 'sealed', remove:free};
  }
  function applyFields(item, fields) {
    const allow = permissions(item);
    for (const [key,value] of Object.entries(fields)) {
      check(['text','title','note'].includes(key) && allow[key] && typeof value === 'string', 'restricted');
      item[key] = value.trim();
    }
    if (!item.title) item.title = (content(item) || '').trim().split(/\r?\n/)[0].slice(0,36) || '未题名';
    return item;
  }
  function create(space, candidate, fields, level = 'core') {
    const now = new Date().toISOString();
    const {source,source_id,source_ids,title,text} = structuredClone(candidate);
    const item = applyFields({schema:1,id:uuid(),revision:uuid(),source,source_id,source_ids,
      title,text,note:'',space,level:space === 'deep' ? null : 'core',createdAt:now,updatedAt:now}, fields);
    if (space === 'chapel') item.level = level;
    check(valid(item));
    return item;
  }
  function change(item, action, payload) {
    check(valid(item));
    const next = {...item,revision:uuid(),updatedAt:new Date().toISOString()};
    if (action === 'remove') {
      check(permissions(item).remove,'restricted');
      return null;
    }
    if (action === 'edit') {
      check(permissions(item).note,'restricted');
      applyFields(next,payload);
    } else {
      check(action === 'level' && item.space === 'chapel' && Object.hasOwn(levels,payload)
        && item.level !== payload && (item.level !== 'sealed' || payload === 'protected'),'restricted');
      next.level = payload;
    }
    check(valid(next));
    return next;
  }

  // Remote adapters can map their own IDs and revisions to these four methods
  // without changing the readers or forms.
  function localRepository(storage, visible) {
    async function commit(before, after) {
      const item = before || after;
      const guard = () => visible(item);
      check(guard(),'unavailable');
      await storage.commitKeepsake(address(item.space,item), before?.revision ?? null, after, guard);
      return after;
    }
    return Object.freeze({
      async candidates() {
        const rows = await storage.loadFavorites();
        return rows.filter(home.isFavorite).sort((a,b) => b.savedAt.localeCompare(a.savedAt))
          .map(fromFavorite).filter(visible);
      },
      async list() {
        const raw = await storage.loadKeepsakes();
        const readable = raw.filter(valid);
        return {items:readable.filter(visible).sort((a,b) => b.createdAt.localeCompare(a.createdAt)),
          partial:raw.length !== readable.length};
      },
      add:(...args) => commit(null, create(...args)),
      update:(item,...args) => commit(item, change(item,...args))
    });
  }
  return Object.freeze({levels,content,origin,permissions,address,fromFavorite,fromEvidence,written,valid,create,change,localRepository});
});
