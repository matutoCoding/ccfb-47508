// 应用状态：当前殿宇、斗拱展开缓存、档案同步、种子数据
import type {
  BracketPlacement,
  BracketType,
  ComponentArchive,
  ComponentPart,
  Hall,
} from '../types';
import {
  buildBracketSpec,
  buildAssemblySteps,
  detectCollisions,
  distributeLoad,
  expandParts,
  placeBrackets,
  summarizePlacements,
} from './bracket';
import { archiveRepo, hallRepo } from '../db/idb';

const MATERIAL = '东北红松';

export interface BracketCache {
  parts: ComponentPart[];
  steps: ReturnType<typeof buildAssemblySteps>;
  collisions: ReturnType<typeof detectCollisions>;
  loads: ReturnType<typeof distributeLoad>;
}

/** 七开间测试大殿：面阔 7 间、进深 4 间，斗口 90mm（清制十一等材常见取值） */
export function seedHall(): Hall {
  const now = Date.now();
  return {
    id: 'hall-01',
    name: '七椽测试殿（落架大修工程）',
    dynasty: '清',
    bays: 7,
    rafters: 4,
    doukouMm: 90,
    // 明间 13 斗口，次间 11，梢间 10，尽间 9（清式递减规律）
    bayWidths: [9, 10, 11, 13, 11, 10, 9],
    rafterWidths: [9, 11, 11, 9],
    columnHeight: 14,
    createdAt: now,
    updatedAt: now,
    notes: '测试用七开间单檐歇山大殿，五踩斗拱，斗口 90mm。',
  };
}

class AppState {
  hall: Hall | null = null;
  placements: BracketPlacement[] = [];
  private specCache = new Map<BracketType, BracketCache>();

  async ensureSeed(): Promise<Hall> {
    const existing = await hallRepo.list();
    if (existing.length) {
      this.hall = existing[0];
    } else {
      this.hall = seedHall();
      await hallRepo.put(this.hall);
    }
    this.placements = placeBrackets(this.hall);
    await this.syncArchives();
    return this.hall;
  }

  async saveHall(hall: Hall) {
    hall.updatedAt = Date.now();
    this.hall = hall;
    this.placements = placeBrackets(hall);
    this.specCache.clear();
    await hallRepo.put(hall);
    await this.syncArchives();
  }

  get summary() {
    return summarizePlacements(this.placements);
  }

  cache(type: BracketType): BracketCache {
    const hit = this.specCache.get(type);
    if (hit) return hit;
    const spec = buildBracketSpec(type);
    const parts = expandParts(spec);
    const steps = buildAssemblySteps(parts, type);
    const collisions = detectCollisions(parts, steps);
    // 屋面荷载：平身科 30kN/攒，柱头科 55kN（承梁），角科 45kN（双向）
    const loadKn = type === 'zhutou' ? 55 : type === 'jiao' ? 45 : 30;
    const loads = distributeLoad(parts, loadKn);
    const cache: BracketCache = { parts, steps, collisions, loads };
    this.specCache.set(type, cache);
    return cache;
  }

  /** 把全殿每攒构件同步为档案行（编号 = 殿宇-斗拱位-攒内编号） */
  async syncArchives() {
    if (!this.hall) return;
    const rows: ComponentArchive[] = [];
    const now = Date.now();
    for (const pl of this.placements) {
      const { parts } = this.cache(pl.type);
      for (const p of parts) {
        rows.push({
          code: `${pl.code}-${p.localId}`,
          hallId: this.hall.id,
          placementId: pl.id,
          localId: p.localId,
          kind: p.kind,
          label: p.label,
          bracketType: pl.type,
          level: p.level,
          sizeMm: [
            Math.round(p.size[0] * this.hall.doukouMm),
            Math.round(p.size[1] * this.hall.doukouMm),
            Math.round(p.size[2] * this.hall.doukouMm),
          ],
          material: MATERIAL,
          damageIds: [],
          disassemblyOrder: p.disassemblyOrder,
          loadShare: p.loadShare,
          updatedAt: now,
        });
      }
    }
    await archiveRepo.bulkPut(rows);
  }

  /** 每攒总荷载强度（用于总览场景配色归一） */
  placementIntensity(): Map<string, number> {
    const out = new Map<string, number>();
    for (const pl of this.placements) {
      const total = this.cache(pl.type).loads.reduce((s, l) => s + l.loadKn, 0);
      out.set(pl.id, total);
    }
    const max = Math.max(...out.values());
    for (const [k, v] of out) out.set(k, v / max);
    return out;
  }
}

export const appState = new AppState();
