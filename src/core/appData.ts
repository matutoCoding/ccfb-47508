/**
 * 应用数据中心: 启动时初始化 IndexedDB 种子(七开间测试殿宇 + 全殿构件),
 * 内存中保留当前殿宇的构件分组与规划缓存; 殿宇参数修改后可重建。
 */
import { archive } from './db';
import { buildPlan, createDefaultHall, generateHallDataset } from './generator';
import type { AssemblyPlan, BracketInstance, ComponentSpec, HallConfig } from './types';

export interface AppData {
  hall: HallConfig;
  brackets: BracketInstance[];
  components: ComponentSpec[];
  byBracket: Map<string, ComponentSpec[]>;
  bracketById: Map<string, BracketInstance>;
  plans: Map<string, AssemblyPlan>;
}

let data: AppData | null = null;

function buildData(hall: HallConfig, brackets: BracketInstance[], components: ComponentSpec[]): AppData {
  const byBracket = new Map<string, ComponentSpec[]>();
  for (const c of components) {
    const arr = byBracket.get(c.bracketId) ?? [];
    arr.push(c);
    byBracket.set(c.bracketId, arr);
  }
  for (const arr of byBracket.values()) arr.sort((a, b) => a.seq - b.seq);
  const bracketById = new Map(brackets.map((b) => [b.id, b]));
  const plans = new Map<string, AssemblyPlan>();
  for (const b of brackets) {
    const cs = byBracket.get(b.id) ?? [];
    plans.set(b.id, buildPlan(b, cs));
  }
  return { hall, brackets, components, byBracket, bracketById, plans };
}

export async function initAppData(): Promise<AppData> {
  const seedHall = createDefaultHall();
  const dataset = generateHallDataset(seedHall);
  await archive.ensureSeed(seedHall, dataset.brackets, dataset.components);

  const storedHall = await archive.getHall(seedHall.id);
  if (storedHall) {
    const [brackets, components] = await Promise.all([archive.listBrackets(), archive.listComponents()]);
    data = buildData(storedHall, brackets, components);
  } else {
    data = buildData(seedHall, dataset.brackets, dataset.components);
  }
  return data;
}

export function getData(): AppData {
  if (!data) throw new Error('AppData 尚未初始化');
  return data;
}

export async function rebuildHall(hall: HallConfig): Promise<AppData> {
  const dataset = generateHallDataset(hall);
  await archive.replaceDataset(hall, dataset.brackets, dataset.components);
  data = buildData(hall, dataset.brackets, dataset.components);
  return data;
}

/** 按类型取代表性斗拱(类型页用) */
export function representativeBracket(type: BracketInstance['type']): BracketInstance {
  const d = getData();
  return d.brackets.find((b) => b.type === type) ?? d.brackets[0];
}
