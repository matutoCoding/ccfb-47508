/**
 * IndexedDB 档案层: 殿宇配置 / 斗拱攒 / 构件档案 / 残损记录 / 照片 Blob。
 * 构件档案在首次启动时由生成器种子写入(七开间测试殿宇 + 全殿 1420 件)。
 */
import type {
  BracketInstance,
  ComponentSpec,
  DamageRecord,
  HallConfig,
  PhotoRecord,
} from './types';

const DB_NAME = 'dougong-archive-db';
const DB_VERSION = 1;

export const STORE = {
  halls: 'halls',
  brackets: 'brackets',
  components: 'components',
  damages: 'damages',
  photos: 'photos',
} as const;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE.halls)) db.createObjectStore(STORE.halls, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(STORE.brackets)) db.createObjectStore(STORE.brackets, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(STORE.components)) db.createObjectStore(STORE.components, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(STORE.damages)) db.createObjectStore(STORE.damages, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(STORE.photos)) {
        const ps = db.createObjectStore(STORE.photos, { keyPath: 'id' });
        ps.createIndex('by-damage', 'damageId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx<T>(store: string, mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDB().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const req = run(t.objectStore(store));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
        t.onabort = () => reject(t.error);
      }),
  );
}

export async function idbGet<T>(store: string, key: string): Promise<T | undefined> {
  return tx<T | undefined>(store, 'readonly', (s) => s.get(key) as IDBRequest<T | undefined>);
}

export async function idbGetAll<T>(store: string): Promise<T[]> {
  return tx<T[]>(store, 'readonly', (s) => s.getAll() as IDBRequest<T[]>);
}

export async function idbPut<T>(store: string, value: T): Promise<void> {
  await tx(store, 'readwrite', (s) => s.put(value as unknown as object));
}

export async function idbBulkPut<T>(store: string, values: T[]): Promise<void> {
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const t = db.transaction(store, 'readwrite');
    const s = t.objectStore(store);
    for (const v of values) s.put(v as unknown as object);
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export async function idbDelete(store: string, key: string): Promise<void> {
  await tx(store, 'readwrite', (s) => s.delete(key));
}

export async function idbClear(store: string): Promise<void> {
  await tx(store, 'readwrite', (s) => s.clear());
}

export async function idbGetByIndex<T>(store: string, index: string, value: string): Promise<T[]> {
  const db = await openDB();
  return new Promise<T[]>((resolve, reject) => {
    const t = db.transaction(store, 'readonly');
    const req = t.objectStore(store).index(index).getAll(value);
    req.onsuccess = () => resolve(req.result as T[]);
    req.onerror = () => reject(req.error);
  });
}

/* ---------------- 业务档案 API ---------------- */

export interface SeedResult {
  seeded: boolean;
  hall: HallConfig;
  bracketCount: number;
  componentCount: number;
}

export const archive = {
  /** 首次启动写入七开间测试殿宇种子数据 */
  async ensureSeed(hall: HallConfig, brackets: BracketInstance[], components: ComponentSpec[]): Promise<SeedResult> {
    const existing = await idbGet<HallConfig>(STORE.halls, hall.id);
    if (existing) {
      return { seeded: false, hall: existing, bracketCount: (await idbGetAll<BracketInstance>(STORE.brackets)).length, componentCount: (await idbGetAll<ComponentSpec>(STORE.components)).length };
    }
    await idbPut(STORE.halls, hall);
    await idbBulkPut(STORE.brackets, brackets);
    await idbBulkPut(STORE.components, components);
    return { seeded: true, hall, bracketCount: brackets.length, componentCount: components.length };
  },

  async getHall(id: string): Promise<HallConfig | undefined> {
    return idbGet<HallConfig>(STORE.halls, id);
  },
  async saveHall(hall: HallConfig): Promise<void> {
    await idbPut(STORE.halls, hall);
  },

  listBrackets(): Promise<BracketInstance[]> {
    return idbGetAll<BracketInstance>(STORE.brackets);
  },
  getBracket(id: string): Promise<BracketInstance | undefined> {
    return idbGet<BracketInstance>(STORE.brackets, id);
  },
  async listComponents(): Promise<ComponentSpec[]> {
    const all = await idbGetAll<ComponentSpec>(STORE.components);
    return all.sort((a, b) => a.code.localeCompare(b.code, 'zh-CN'));
  },
  async componentsOfBracket(bracketId: string): Promise<ComponentSpec[]> {
    const all = await idbGetAll<ComponentSpec>(STORE.components);
    return all.filter((c) => c.bracketId === bracketId).sort((a, b) => a.seq - b.seq);
  },
  getComponent(id: string): Promise<ComponentSpec | undefined> {
    return idbGet<ComponentSpec>(STORE.components, id);
  },
  /** 重建殿宇数据(录入参数修改后): 替换斗拱/构件, 保留残损与照片 */
  async replaceDataset(hall: HallConfig, brackets: BracketInstance[], components: ComponentSpec[]): Promise<void> {
    await idbPut(STORE.halls, hall);
    await idbClear(STORE.brackets);
    await idbClear(STORE.components);
    await idbBulkPut(STORE.brackets, brackets);
    await idbBulkPut(STORE.components, components);
  },

  listDamages(): Promise<DamageRecord[]> {
    return idbGetAll<DamageRecord>(STORE.damages).then((ds) => ds.sort((a, b) => b.createdAt - a.createdAt));
  },
  putDamage(d: DamageRecord): Promise<void> {
    return idbPut(STORE.damages, d);
  },
  deleteDamage(id: string): Promise<void> {
    return idbDelete(STORE.damages, id);
  },

  putPhoto(p: PhotoRecord): Promise<void> {
    return idbPut(STORE.photos, p);
  },
  getPhoto(id: string): Promise<PhotoRecord | undefined> {
    return idbGet<PhotoRecord>(STORE.photos, id);
  },
  photosOfDamage(damageId: string): Promise<PhotoRecord[]> {
    return idbGetByIndex<PhotoRecord>(STORE.photos, 'by-damage', damageId);
  },
  deletePhoto(id: string): Promise<void> {
    return idbDelete(STORE.photos, id);
  },
  async deleteDamageCascade(d: DamageRecord): Promise<void> {
    for (const pid of d.photoIds) await idbDelete(STORE.photos, pid);
    await idbDelete(STORE.damages, d.id);
  },
};
