/**
 * Keeps the tab file that goes with each audio file (in IndexedDB, since it is
 * binary), so opening the audio again brings its tab back without a second
 * file picker. Failures are silent: this is a convenience, not a requirement.
 */

export interface StoredTabFile {
  name: string;
  bytes: ArrayBuffer;
}

const DB_NAME = 'guitar-practice';
const STORE = 'tab-files';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB unavailable'));
  });
}

async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  try {
    const db = await openDb();
    try {
      return await new Promise<T>((resolve, reject) => {
        const request = run(db.transaction(STORE, mode).objectStore(STORE));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
      });
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

export async function saveTabFile(trackId: string, file: StoredTabFile): Promise<void> {
  await withStore('readwrite', (store) => store.put(file, trackId));
}

export async function loadTabFile(trackId: string): Promise<StoredTabFile | null> {
  const found = await withStore<unknown>('readonly', (store) => store.get(trackId));
  if (typeof found !== 'object' || found === null) return null;
  const { name, bytes } = found as Partial<StoredTabFile>;
  return typeof name === 'string' && bytes instanceof ArrayBuffer ? { name, bytes } : null;
}

export async function deleteTabFile(trackId: string): Promise<void> {
  await withStore('readwrite', (store) => store.delete(trackId));
}
