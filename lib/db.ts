import {
  SyllabusData,
  StoredNoteRecord,
  StoredAssetRecord,
} from "@/types/syllabus";

const DB_NAME = "theseus_db";
const DB_VERSION = 2;

export const STORE_SYLLABI = "syllabi";
export const STORE_NOTES = "notes";
export const STORE_ASSETS = "assets";
export const STORE_FILE_HANDLES = "fileHandles";

let dbPromise: Promise<IDBDatabase> | null = null;

export function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { name?: string; code?: number };
  return (
    e.name === "QuotaExceededError" ||
    e.name === "NS_ERROR_DOM_QUOTA_REACHED" ||
    e.code === 22 ||
    e.code === 1014
  );
}

export function openTheseusDB(): Promise<IDBDatabase> {
  if (typeof window === "undefined" || typeof indexedDB === "undefined") {
    return Promise.reject(new Error("IndexedDB is not available in this environment."));
  }

  if (dbPromise) {
    return dbPromise.then((db) => {
      if (db.objectStoreNames.contains(STORE_FILE_HANDLES)) {
        return db;
      }
      db.close();
      dbPromise = null;
      return openTheseusDB();
    });
  }

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;

      if (!db.objectStoreNames.contains(STORE_SYLLABI)) {
        const syllabiStore = db.createObjectStore(STORE_SYLLABI, {
          keyPath: "id",
        });
        syllabiStore.createIndex("by_updatedAt", "updatedAt", { unique: false });
      }

      if (!db.objectStoreNames.contains(STORE_NOTES)) {
        const notesStore = db.createObjectStore(STORE_NOTES, {
          keyPath: ["syllabusId", "topicId"],
        });
        notesStore.createIndex("by_syllabusId", "syllabusId", { unique: false });
      }

      if (!db.objectStoreNames.contains(STORE_ASSETS)) {
        const assetsStore = db.createObjectStore(STORE_ASSETS, {
          keyPath: ["syllabusId", "assetId"],
        });
        assetsStore.createIndex("by_syllabusId", "syllabusId", { unique: false });
      }

      if (!db.objectStoreNames.contains(STORE_FILE_HANDLES)) {
        db.createObjectStore(STORE_FILE_HANDLES, {
          keyPath: "syllabusId",
        });
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };

    request.onerror = () => {
      dbPromise = null;
      reject(request.error || new Error("Failed to open IndexedDB."));
    };

    request.onblocked = () => {
      dbPromise = null;
      reject(new Error("IndexedDB open was blocked by another tab."));
    };
  });

  return dbPromise;
}

function requestToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error("IndexedDB transaction failed."));
    tx.onabort = () => reject(tx.error || new Error("IndexedDB transaction aborted."));
  });
}

// ---------------------------------------------------------------------------
// Syllabi store
// ---------------------------------------------------------------------------

export async function dbGetAllSyllabi(): Promise<SyllabusData[]> {
  const db = await openTheseusDB();
  const tx = db.transaction(STORE_SYLLABI, "readonly");
  const all = await requestToPromise<SyllabusData[]>(
    tx.objectStore(STORE_SYLLABI).getAll(),
  );
  return all.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export async function dbGetSyllabus(id: string): Promise<SyllabusData | null> {
  const db = await openTheseusDB();
  const tx = db.transaction(STORE_SYLLABI, "readonly");
  const result = await requestToPromise<SyllabusData | undefined>(
    tx.objectStore(STORE_SYLLABI).get(id),
  );
  return result ?? null;
}

export async function dbPutSyllabus(syllabus: SyllabusData): Promise<void> {
  const db = await openTheseusDB();
  const tx = db.transaction(STORE_SYLLABI, "readwrite");
  tx.objectStore(STORE_SYLLABI).put(syllabus);
  await transactionDone(tx);
}

export async function dbDeleteSyllabusCascade(id: string): Promise<void> {
  const db = await openTheseusDB();
  const hasFileHandles = db.objectStoreNames.contains(STORE_FILE_HANDLES);
  const storeNames = hasFileHandles
    ? [STORE_SYLLABI, STORE_NOTES, STORE_ASSETS, STORE_FILE_HANDLES]
    : [STORE_SYLLABI, STORE_NOTES, STORE_ASSETS];
  const tx = db.transaction(storeNames, "readwrite");

  tx.objectStore(STORE_SYLLABI).delete(id);
  if (hasFileHandles) {
    tx.objectStore(STORE_FILE_HANDLES).delete(id);
  }

  // Delete all notes for this syllabus
  const notesIndex = tx.objectStore(STORE_NOTES).index("by_syllabusId");
  const noteKeys = await requestToPromise<IDBValidKey[]>(
    notesIndex.getAllKeys(IDBKeyRange.only(id)),
  );
  const notesStore = tx.objectStore(STORE_NOTES);
  for (const key of noteKeys) {
    notesStore.delete(key);
  }

  // Delete all assets for this syllabus
  const assetsIndex = tx.objectStore(STORE_ASSETS).index("by_syllabusId");
  const assetKeys = await requestToPromise<IDBValidKey[]>(
    assetsIndex.getAllKeys(IDBKeyRange.only(id)),
  );
  const assetsStore = tx.objectStore(STORE_ASSETS);
  for (const key of assetKeys) {
    assetsStore.delete(key);
  }

  await transactionDone(tx);
}

// ---------------------------------------------------------------------------
// Notes store
// ---------------------------------------------------------------------------

export async function dbGetNote(
  syllabusId: string,
  topicId: string,
): Promise<StoredNoteRecord | null> {
  const db = await openTheseusDB();
  const tx = db.transaction(STORE_NOTES, "readonly");
  const rec = await requestToPromise<StoredNoteRecord | undefined>(
    tx.objectStore(STORE_NOTES).get([syllabusId, topicId]),
  );
  return rec ?? null;
}

export async function dbGetNotesForSyllabus(
  syllabusId: string,
): Promise<StoredNoteRecord[]> {
  const db = await openTheseusDB();
  const tx = db.transaction(STORE_NOTES, "readonly");
  const index = tx.objectStore(STORE_NOTES).index("by_syllabusId");
  return requestToPromise<StoredNoteRecord[]>(
    index.getAll(IDBKeyRange.only(syllabusId)),
  );
}

export async function dbPutNote(record: StoredNoteRecord): Promise<void> {
  const db = await openTheseusDB();
  const tx = db.transaction(STORE_NOTES, "readwrite");
  tx.objectStore(STORE_NOTES).put(record);
  await transactionDone(tx);
}

export async function dbPutNotesBatch(records: StoredNoteRecord[]): Promise<void> {
  if (records.length === 0) return;
  const db = await openTheseusDB();
  const tx = db.transaction(STORE_NOTES, "readwrite");
  const store = tx.objectStore(STORE_NOTES);
  for (const rec of records) {
    store.put(rec);
  }
  await transactionDone(tx);
}

// ---------------------------------------------------------------------------
// Assets store
// ---------------------------------------------------------------------------

export async function dbGetAsset(
  syllabusId: string,
  assetId: string,
): Promise<StoredAssetRecord | null> {
  const db = await openTheseusDB();
  const tx = db.transaction(STORE_ASSETS, "readonly");
  const rec = await requestToPromise<StoredAssetRecord | undefined>(
    tx.objectStore(STORE_ASSETS).get([syllabusId, assetId]),
  );
  return rec ?? null;
}

export async function dbGetAssetsForSyllabus(
  syllabusId: string,
): Promise<StoredAssetRecord[]> {
  const db = await openTheseusDB();
  const tx = db.transaction(STORE_ASSETS, "readonly");
  const index = tx.objectStore(STORE_ASSETS).index("by_syllabusId");
  return requestToPromise<StoredAssetRecord[]>(
    index.getAll(IDBKeyRange.only(syllabusId)),
  );
}

export async function dbPutAsset(record: StoredAssetRecord): Promise<void> {
  const db = await openTheseusDB();
  const tx = db.transaction(STORE_ASSETS, "readwrite");
  tx.objectStore(STORE_ASSETS).put(record);
  await transactionDone(tx);
}

export async function dbPutAssetsBatch(
  records: StoredAssetRecord[],
): Promise<void> {
  if (records.length === 0) return;
  const db = await openTheseusDB();
  const tx = db.transaction(STORE_ASSETS, "readwrite");
  const store = tx.objectStore(STORE_ASSETS);
  for (const rec of records) {
    store.put(rec);
  }
  await transactionDone(tx);
}

// ---------------------------------------------------------------------------
// Atomic multi-store restore / write helper
// ---------------------------------------------------------------------------

export async function dbWriteSyllabusBundle(
  syllabus: SyllabusData,
  notes: StoredNoteRecord[],
  assets: StoredAssetRecord[],
): Promise<void> {
  const db = await openTheseusDB();
  const tx = db.transaction(
    [STORE_SYLLABI, STORE_NOTES, STORE_ASSETS],
    "readwrite",
  );

  tx.objectStore(STORE_SYLLABI).put(syllabus);

  const notesStore = tx.objectStore(STORE_NOTES);
  for (const rec of notes) {
    notesStore.put(rec);
  }

  const assetsStore = tx.objectStore(STORE_ASSETS);
  for (const rec of assets) {
    assetsStore.put(rec);
  }

  await transactionDone(tx);
}

// ---------------------------------------------------------------------------
// File System Access handle store
// ---------------------------------------------------------------------------

export async function dbGetFileHandle(
  syllabusId: string,
): Promise<FileSystemFileHandle | null> {
  if (!syllabusId) return null;
  try {
    const db = await openTheseusDB();
    if (!db.objectStoreNames.contains(STORE_FILE_HANDLES)) return null;
    const tx = db.transaction(STORE_FILE_HANDLES, "readonly");
    const rec = await requestToPromise<
      { syllabusId: string; handle: FileSystemFileHandle } | undefined
    >(tx.objectStore(STORE_FILE_HANDLES).get(syllabusId));
    return rec?.handle ?? null;
  } catch {
    return null;
  }
}

export async function dbPutFileHandle(
  syllabusId: string,
  handle: FileSystemFileHandle,
): Promise<void> {
  if (!syllabusId || !handle) return;
  try {
    const db = await openTheseusDB();
    if (!db.objectStoreNames.contains(STORE_FILE_HANDLES)) return;
    const tx = db.transaction(STORE_FILE_HANDLES, "readwrite");
    tx.objectStore(STORE_FILE_HANDLES).put({ syllabusId, handle });
    await transactionDone(tx);
  } catch {
    // Ignore browsers that cannot structured-clone FileSystemFileHandle into IDB
  }
}

export async function dbDeleteFileHandle(syllabusId: string): Promise<void> {
  if (!syllabusId) return;
  try {
    const db = await openTheseusDB();
    if (!db.objectStoreNames.contains(STORE_FILE_HANDLES)) return;
    const tx = db.transaction(STORE_FILE_HANDLES, "readwrite");
    tx.objectStore(STORE_FILE_HANDLES).delete(syllabusId);
    await transactionDone(tx);
  } catch {
    // Ignore IDB errors when removing stale file handles
  }
}
