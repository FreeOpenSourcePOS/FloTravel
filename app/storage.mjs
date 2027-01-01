// Keeps records in this browser. The phone apps can swap this file for on-device storage.
const done = target => new Promise((resolve, reject) => {
  target.onsuccess = target.oncomplete = () => resolve(target.result);
  target.onerror = target.onabort = () => reject(target.error);
});

// Each business gets its own database, so one phone can hold several later.
export async function openStorage(business = 'main') {
  const request = indexedDB.open('flotravel-' + business, 1);
  request.onupgradeneeded = () => request.result.createObjectStore('records', { keyPath: 'id' });
  const db = await done(request);
  const write = async change => {
    const transaction = db.transaction('records', 'readwrite');
    change(transaction.objectStore('records'));
    await done(transaction);
  };
  return {
    load: () => done(db.transaction('records').objectStore('records').getAll()),
    save: (records, removed) => write(store => {
      for (const record of records) store.put(record);
      for (const id of removed) store.delete(id);
    }),
    replace: records => write(store => {
      store.clear();
      for (const record of records) store.put(record);
    }),
  };
}
