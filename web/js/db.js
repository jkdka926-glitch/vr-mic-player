// Small IndexedDB wrapper so uploaded files survive a page reload.
const DB_NAME = 'vrmic-player';
const DB_VERSION = 1;
const STORE = 'tracks';

let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('IndexedDB is not available in this browser.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open the track database.'));
  });
  return dbPromise;
}

async function withStore(mode, action) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const store = tx.objectStore(STORE);
    let result;
    try {
      result = action(store);
    } catch (error) {
      reject(error);
      return;
    }
    tx.oncomplete = () => resolve(result && result.__request ? result.__request.result : result);
    tx.onerror = () => reject(tx.error || new Error('Track database error.'));
    tx.onabort = () => reject(tx.error || new Error('Track database write was aborted.'));
  });
}

export async function getAllTracks() {
  const rows = await withStore('readonly', (store) => ({ __request: store.getAll() }));
  return Array.isArray(rows) ? rows : [];
}

export async function putTrack(record) {
  await withStore('readwrite', (store) => {
    store.put(record);
  });
}

export async function removeTrack(id) {
  await withStore('readwrite', (store) => {
    store.delete(id);
  });
}
