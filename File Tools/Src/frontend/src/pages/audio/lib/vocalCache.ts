import { VOCAL_ANALYSIS_VERSION, type VocalTrack } from './wordMatch.ts';

const DATABASE = 'dev.tomaxikz.filetools';
const STORE = 'vocals';
const MAX_SONGS = 60;

interface Entry {
  key: string;
  version: number;
  hop: number;
  onset: Float32Array;
  saved: number;
}

let opening: Promise<IDBDatabase | null> | null = null;

const open = () => {
  opening ??= new Promise((resolve) => {
    try {
      const request = indexedDB.open(DATABASE, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'key' });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return opening;
};

const done = <T>(request: IDBRequest<T>) =>
  new Promise<T | null>((resolve) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
  });

export async function readVocals(key: string): Promise<VocalTrack | null> {
  try {
    const database = await open();
    if (!database) {
      return null;
    }

    const entry = (await done(database.transaction(STORE).objectStore(STORE).get(key))) as Entry | null;
    if (!entry) {
      return null;
    }

    if (entry.version !== VOCAL_ANALYSIS_VERSION) {
      return null;
    }

    return { hop: entry.hop, onset: entry.onset };
  } catch {
    return null;
  }
}

export async function saveVocals(key: string, track: VocalTrack) {
  try {
    const database = await open();
    if (!database) {
      return;
    }

    const store = database.transaction(STORE, 'readwrite').objectStore(STORE);
    const entry: Entry = {
      key,
      version: VOCAL_ANALYSIS_VERSION,
      hop: track.hop,
      onset: track.onset,
      saved: Date.now(),
    };
    await done(store.put(entry));
    const all = ((await done(database.transaction(STORE).objectStore(STORE).getAll())) ?? []) as Entry[];
    if (all.length <= MAX_SONGS) {
      return;
    }

    const pruning = database.transaction(STORE, 'readwrite').objectStore(STORE);
    for (const old of all.sort((a, b) => a.saved - b.saved).slice(0, all.length - MAX_SONGS)) pruning.delete(old.key);
  } catch {
    void 0;
  }
}
