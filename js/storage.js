/* ==========================================================================
   FOLIO — INDEXEDDB STORAGE (Immutable Sources, Crash Recovery, Signatures)
   ========================================================================== */
(function (global) {
  'use strict';

  const DB_NAME = 'folio_studio_db_v1';
  let dbPromise = null;

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('sources')) db.createObjectStore('sources', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('sessions')) db.createObjectStore('sessions', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('savedAssets')) db.createObjectStore('savedAssets', { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }

  async function txRun(storeName, mode, fn) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      const req = fn(store);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  global.FolioStorage = {
    saveSource: async (src) => txRun('sources', 'readwrite', s => s.put({
      id: src.id,
      name: src.name,
      size: src.size,
      bytes: src.bytes,
      createdAt: src.createdAt
    })),
    getSource: async (id) => txRun('sources', 'readonly', s => s.get(id)),
    saveSession: async (snap) => txRun('sessions', 'readwrite', s => s.put(snap)),
    getSession: async () => txRun('sessions', 'readonly', s => s.get('active')),
    clearSession: async () => txRun('sessions', 'readwrite', s => s.delete('active')),
    clearUnusedSources: async (keepIds) => {
      const db = await openDB();
      const keep = new Set(keepIds);
      return new Promise((resolve) => {
        const tx = db.transaction('sources', 'readwrite');
        const store = tx.objectStore('sources');
        const req = store.openCursor();
        req.onsuccess = () => {
          const cur = req.result;
          if (!cur) return resolve();
          if (!keep.has(cur.key)) cur.delete();
          cur.continue();
        };
        req.onerror = () => resolve();
      });
    },
    listAssets: async () => txRun('savedAssets', 'readonly', s => s.getAll()),
    saveAsset: async (asset) => txRun('savedAssets', 'readwrite', s => s.put(asset)),
    deleteAsset: async (id) => txRun('savedAssets', 'readwrite', s => s.delete(id))
  };
})(window);
