// Drafts and photos live in IndexedDB on this device only.
import type { Draft } from './types';

const open = new Promise<IDBDatabase>((resolve, reject) => {
  const req = indexedDB.open('arlo', 1);
  req.onupgradeneeded = () => {
    req.result.createObjectStore('drafts');
    req.result.createObjectStore('photos');
  };
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});
open.catch(() => {});

async function run<T>(store: string, mode: IDBTransactionMode, act: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const req = act(tx.objectStore(store));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

export const getDraft = (key: string) => run<Draft | undefined>('drafts', 'readonly', (s) => s.get(key));
export const putDraft = (key: string, draft: Draft) => run('drafts', 'readwrite', (s) => s.put(structuredClone(draft), key));
// Stored as raw bytes: older iOS versions lose Blobs kept in IndexedDB.
export const getPhoto = async (key: string) => {
  const bytes = await run<ArrayBuffer | undefined>('photos', 'readonly', (s) => s.get(key));
  return bytes && new Blob([bytes], { type: 'image/jpeg' });
};
export const putPhoto = async (key: string, photo: Blob) => {
  const bytes = await photo.arrayBuffer();
  return run('photos', 'readwrite', (s) => s.put(bytes, key));
};
export const deletePhoto = (key: string) => run('photos', 'readwrite', (s) => s.delete(key));

export function remember(name: string, value: unknown) {
  try { localStorage.setItem(`arlo.${name}`, JSON.stringify(value)); } catch { /* private mode */ }
}
export function recall<T>(name: string): T | null {
  try { return JSON.parse(localStorage.getItem(`arlo.${name}`) ?? 'null'); } catch { return null; }
}
