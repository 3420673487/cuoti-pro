/* 数据层：IndexedDB 本地持久化 + 设置 + 存档。无后端，数据不上传 */
window.CT = window.CT || {};
(function (CT) {
  'use strict';

  const DB_NAME = 'cuoti-pro-db';
  const VER = 1;
  const S_ITEMS = 'items';
  const S_CONF = 'conf';

  let db = null;
  let memoryMode = false;

  function open() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) { memoryMode = true; return resolve(null); }
      let req;
      try { req = indexedDB.open(DB_NAME, VER); }
      catch (e) { memoryMode = true; return resolve(null); }

      req.onupgradeneeded = e => {
        const d = e.target.result;
        if (!d.objectStoreNames.contains(S_ITEMS)) {
          const os = d.createObjectStore(S_ITEMS, { keyPath: 'id' });
          os.createIndex('order', 'order');
        }
        if (!d.objectStoreNames.contains(S_CONF)) {
          d.createObjectStore(S_CONF, { keyPath: 'k' });
        }
      };
      // 老标签页占着旧版本连接时会阻塞升级：必须显式处理，否则界面会卡死
      req.onblocked = () => { memoryMode = true; resolve(null); };
      req.onsuccess = e => { db = e.target.result; memoryMode = false; resolve(db); };
      req.onerror = e => { memoryMode = true; resolve(null); };
    });
  }

  function tx(store, mode, fn) {
    if (!db || memoryMode) return Promise.resolve(null);
    return new Promise((resolve, reject) => {
      let t;
      try { t = db.transaction(store, mode); }
      catch (e) { return resolve(null); }
      const req = fn(t.objectStore(store));
      t.oncomplete = () => resolve(req ? req.result : null);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  }

  const getAll = () => tx(S_ITEMS, 'readonly', s => s.getAll()).then(r => r || []);
  const put = item => tx(S_ITEMS, 'readwrite', s => s.put(item));
  const del = id => tx(S_ITEMS, 'readwrite', s => s.delete(id));
  const clear = () => tx(S_ITEMS, 'readwrite', s => s.clear());
  const getConf = k => tx(S_CONF, 'readonly', s => s.get(k)).then(r => (r && r.v !== undefined) ? r.v : null);
  const setConf = (k, v) => tx(S_CONF, 'readwrite', s => s.put({ k, v }));

  async function exportAll() {
    const rows = await getAll();
    const settings = (await getConf('settings')) || {};
    return JSON.stringify({ app: 'cuoti-pro', version: 2, exportedAt: new Date().toISOString(), settings, items: rows });
  }

  async function importAll(text) {
    const o = JSON.parse(text);
    if (!o || !Array.isArray(o.items)) throw new Error('存档格式不对');
    await clear();
    for (const it of o.items) await put(it);
    if (o.settings) await setConf('settings', o.settings);
    return { count: o.items.length, settings: o.settings || null };
  }

  CT.db = {
    open, getAll, put, del, clear, getConf, setConf, exportAll, importAll,
    isMemory: () => memoryMode
  };
})(window.CT);
