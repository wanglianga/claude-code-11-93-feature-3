// IndexedDB 持久层（idb 封装）：全部业务状态落库，可一键重置重放
import { openDB, type IDBPDatabase } from 'idb';
import type {
  Appeal, Closure, DumpSite, EventLog, MakeupTask, NotificationDoc, Receipt,
  Road, RouteVersion, Station, Vehicle,
} from '../types';
import * as seed from './seed';
import { APPEALS, MAKEUP_TASKS } from './appealSeed';

const DB_NAME = 'sanitation-workbench';
const DB_VERSION = 2;

export interface Snapshot {
  nowMin: number;
  vehicles: Vehicle[];
  stations: Station[];
  roads: Road[];
  closures: Closure[];
  dumps: DumpSite[];
  notifications: NotificationDoc[];
  routeVersions: RouteVersion[];
  receipts: Receipt[];
  outbox: Receipt[];
  events: EventLog[];
  appeals: Appeal[];
  makeupTasks: MakeupTask[];
}

let dbPromise: Promise<IDBPDatabase> | null = null;

export function getDb(): Promise<IDBPDatabase> {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        // 条件创建：从 v1 升级时旧 store 已存在，不能重复 createObjectStore
        const create = (name: string, keyPath?: string, autoIncrement = false) => {
          if (!db.objectStoreNames.contains(name)) {
            db.createObjectStore(name, keyPath ? { keyPath, autoIncrement } : undefined);
          }
        };
        create('meta');
        create('vehicles', 'id');
        create('stations', 'id');
        create('roads', 'id');
        create('closures', 'id');
        create('dumps', 'id');
        create('notifications', 'id');
        create('routeVersions', 'id');
        create('receipts', 'id');
        create('outbox', 'id');
        create('events', 'id', true);
        // v2：居民申诉复核 + 补收执行任务
        create('appeals', 'id');
        create('makeupTasks', 'id');
      },
    });
  }
  return dbPromise;
}

export async function loadSnapshot(): Promise<Snapshot> {
  const db = await getDb();
  const [
    nowMin, vehicles, stations, roads, closures, dumps, notifications,
    routeVersions, receipts, outbox, events, appeals, makeupTasks,
  ] = await Promise.all([
    db.get('meta', 'nowMin'),
    db.getAll('vehicles'),
    db.getAll('stations'),
    db.getAll('roads'),
    db.getAll('closures'),
    db.getAll('dumps'),
    db.getAll('notifications'),
    db.getAll('routeVersions'),
    db.getAll('receipts'),
    db.getAll('outbox'),
    db.getAll('events'),
    db.getAll('appeals'),
    db.getAll('makeupTasks'),
  ]);
  return {
    nowMin: nowMin ?? seed.START_MIN,
    vehicles, stations, roads, closures, dumps, notifications, routeVersions, receipts, outbox,
    events: (events as EventLog[]).sort((a, b) => (a.id ?? 0) - (b.id ?? 0)),
    appeals: (appeals as Appeal[]) ?? [],
    makeupTasks: (makeupTasks as MakeupTask[]) ?? [],
  };
}

const STORES = [
  'meta', 'vehicles', 'stations', 'roads', 'closures', 'dumps',
  'notifications', 'routeVersions', 'receipts', 'outbox', 'events',
  'appeals', 'makeupTasks',
] as const;

/** 重置并重放：清空全部仓库，写入随题固定的虚构数据。 */
export async function resetAndSeed(): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(STORES as unknown as string[], 'readwrite');
  for (const s of STORES) await tx.objectStore(s).clear();
  await tx.objectStore('meta').put(seed.START_MIN, 'nowMin');
  for (const v of seed.VEHICLES) await tx.objectStore('vehicles').put(v);
  for (const s of seed.STATIONS) await tx.objectStore('stations').put(s);
  for (const r of seed.ROADS) await tx.objectStore('roads').put(r);
  for (const c of seed.CLOSURES) await tx.objectStore('closures').put(c);
  for (const d of seed.DUMPS) await tx.objectStore('dumps').put(d);
  for (const n of seed.NOTIFICATIONS) await tx.objectStore('notifications').put(n);
  for (const rv of seed.ROUTE_VERSIONS) await tx.objectStore('routeVersions').put(rv);
  for (const e of seed.SEED_EVENTS) await tx.objectStore('events').add(e);
  for (const a of APPEALS) await tx.objectStore('appeals').put(a);
  for (const t of MAKEUP_TASKS) await tx.objectStore('makeupTasks').put(t);
  await tx.done;
}

export async function isSeeded(): Promise<boolean> {
  const db = await getDb();
  const count = await db.count('vehicles');
  return count > 0;
}

/**
 * 兼容旧版（DB v1）已播种的浏览器：升级到 v2 后 appeals 为空，
 * 仅补入申诉卷宗，不清空/改动既有 S1–S4 演示数据。
 */
export async function ensureAppealData(): Promise<void> {
  const db = await getDb();
  const count = await db.count('appeals');
  if (count === 0) {
    for (const a of APPEALS) await db.put('appeals', a);
  }
}
