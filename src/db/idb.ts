// IndexedDB 轻封装：殿宇 / 构件档案 / 残损记录 / 照片（Blob 分库存）
import type { ComponentArchive, DamageRecord, Hall, PhotoMeta } from '../types';

const DB_NAME = 'dougong-db';
const DB_VERSION = 1;
const STORE = {
  halls: 'halls',
  archives: 'archives',
  damage: 'damage',
  photoMeta: 'photoMeta',
  photoBlob: 'photoBlob',
} as const;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE.halls)) db.createObjectStore(STORE.halls, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(STORE.archives)) {
        const s = db.createObjectStore(STORE.archives, { keyPath: 'code' });
        s.createIndex('hallId', 'hallId', { unique: false });
        s.createIndex('placementId', 'placementId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE.damage)) {
        const s = db.createObjectStore(STORE.damage, { keyPath: 'id' });
        s.createIndex('hallId', 'hallId', { unique: false });
        s.createIndex('componentCode', 'componentCode', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE.photoMeta)) {
        const s = db.createObjectStore(STORE.photoMeta, { keyPath: 'key' });
        s.createIndex('componentCode', 'componentCode', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE.photoBlob)) db.createObjectStore(STORE.photoBlob);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx<T>(storeName: string, mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(storeName, mode);
        const req = fn(t.objectStore(storeName));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

function txMaybe<T>(storeName: string, fn: (store: IDBObjectStore) => IDBRequest<T | undefined>): Promise<T | undefined> {
  return openDb().then(
    (db) =>
      new Promise<T | undefined>((resolve, reject) => {
        const t = db.transaction(storeName, 'readonly');
        const req = fn(t.objectStore(storeName));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

function bulkPut<T>(storeName: string, items: T[]): Promise<void> {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const t = db.transaction(storeName, 'readwrite');
        const store = t.objectStore(storeName);
        for (const item of items) store.put(item);
        t.oncomplete = () => resolve();
        t.onerror = () => reject(t.error);
      }),
  );
}

function getAll<T>(storeName: string): Promise<T[]> {
  return tx(storeName, 'readonly', (s) => s.getAll() as IDBRequest<T[]>);
}

/* ---------- 殿宇 ---------- */
export const hallRepo = {
  list: () => getAll<Hall>(STORE.halls),
  get: (id: string) => txMaybe<Hall>(STORE.halls, (s) => s.get(id) as IDBRequest<Hall | undefined>),
  put: (hall: Hall) => tx(STORE.halls, 'readwrite', (s) => s.put(hall)),
  remove: (id: string) => tx(STORE.halls, 'readwrite', (s) => s.delete(id)),
};

/* ---------- 构件档案 ---------- */
export const archiveRepo = {
  list: () => getAll<ComponentArchive>(STORE.archives),
  byHall: async (hallId: string): Promise<ComponentArchive[]> => {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const t = db.transaction(STORE.archives, 'readonly');
      const req = t.objectStore(STORE.archives).index('hallId').getAll(hallId) as IDBRequest<ComponentArchive[]>;
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  },
  bulkPut: (rows: ComponentArchive[]) => bulkPut(STORE.archives, rows),
  put: (row: ComponentArchive) => tx(STORE.archives, 'readwrite', (s) => s.put(row)),
};

/* ---------- 残损 ---------- */
export const damageRepo = {
  list: () => getAll<DamageRecord>(STORE.damage),
  byComponent: async (code: string): Promise<DamageRecord[]> => {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const t = db.transaction(STORE.damage, 'readonly');
      const req = t.objectStore(STORE.damage).index('componentCode').getAll(code) as IDBRequest<DamageRecord[]>;
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  },
  put: (rec: DamageRecord) => tx(STORE.damage, 'readwrite', (s) => s.put(rec)),
  remove: (id: string) => tx(STORE.damage, 'readwrite', (s) => s.delete(id)),
};

/* ---------- 照片：元数据 + Blob 分存 ---------- */
export const photoRepo = {
  async add(meta: PhotoMeta, blob: Blob): Promise<void> {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const t = db.transaction([STORE.photoMeta, STORE.photoBlob], 'readwrite');
      t.objectStore(STORE.photoMeta).put(meta);
      t.objectStore(STORE.photoBlob).put(blob, meta.key);
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    });
  },
  async getBlob(key: string): Promise<Blob | undefined> {
    return txMaybe<Blob>(STORE.photoBlob, (s) => s.get(key) as IDBRequest<Blob | undefined>);
  },
  metaByComponent: async (code: string): Promise<PhotoMeta[]> => {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const t = db.transaction(STORE.photoMeta, 'readonly');
      const req = t.objectStore(STORE.photoMeta).index('componentCode').getAll(code) as IDBRequest<PhotoMeta[]>;
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  },
  async remove(key: string): Promise<void> {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const t = db.transaction([STORE.photoMeta, STORE.photoBlob], 'readwrite');
      t.objectStore(STORE.photoMeta).delete(key);
      t.objectStore(STORE.photoBlob).delete(key);
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    });
  },
};

export async function exportAll() {
  const [halls, archives, damage, photos] = await Promise.all([
    hallRepo.list(),
    archiveRepo.list(),
    damageRepo.list(),
    getAll<PhotoMeta>(STORE.photoMeta),
  ]);
  return { exportedAt: new Date().toISOString(), halls, archives, damage, photos };
}
