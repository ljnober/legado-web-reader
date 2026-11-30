// ============ 书源仓库：IndexedDB 主存储（瘦身后必要字段）+ localStorage 元数据 ============
// 分层原则（用户约定）：
//   1. 书源完整 JSON 是「缓存」性质：仅存内存（zustand state），不落 localStorage；
//   2. IndexedDB sources 表是唯一持久层，只存功能必需字段（瘦身后 ~16MB/3900源，IDB 配额充足）；
//   3. localStorage 只存极小的元数据（count/savedAt），供「我的」页展示与诊断，
//      写失败不告警（元数据丢失无功能影响，下次写 sources 时刷新）。

import { logger, lsGetJSON, lsSetJSON, toAppError } from '@/types';
import type { AppError, BookSource } from '@/types';
import { getAllSources, putSourcesBulk, deleteSource as daoDeleteSource } from '@/db/dao';

/** localStorage 元数据键 */
export const SOURCES_LS_KEY = 'sources_meta';

/** localStorage 元数据（极小，永不溢出） */
export interface SourcesMeta {
  count: number;
  savedAt: string;
}

/** 读 LS 元数据 */
export function readSourcesMeta(): SourcesMeta | null {
  return lsGetJSON<SourcesMeta | null>(SOURCES_LS_KEY, null);
}

/** 写 LS 元数据（静默失败，无功能影响） */
function writeSourcesMeta(sources: BookSource[]): void {
  lsSetJSON(SOURCES_LS_KEY, {
    count: sources.length,
    savedAt: new Date().toISOString(),
  } satisfies SourcesMeta);
}

/** 测试用：读元数据落盘与否 */
export function isSourcesMetaPersisted(): boolean {
  return readSourcesMeta() !== null;
}

/**
 * 瘦身归一化：只保留功能必需字段，其余丢弃（书源 JSON 本身可随时重新导入，属缓存性质）。
 * - comment 截断 200 字符（仅展示用途）
 * - 旧版扁平结构（ruleSearch 等）已由 persistedSourceList.normalizeSource 归一到 rule.*；
 *   这里对持久化前的对象再兜底一次（防直接 put 未经解码器的对象）。
 * 实测：3906 源 17.4MB → 瘦身后 16.1MB（字段大头是规则本身，功能必需不可删）。
 */
export function slimSource(s: BookSource): BookSource {
  const raw = s as BookSource & { ruleSearch?: unknown; ruleBookInfo?: unknown; ruleToc?: unknown; ruleContent?: unknown };
  const rule = s.rule ?? {
    search: raw.ruleSearch as BookSource['rule'] extends { search?: infer R } ? R : never,
    bookInfo: raw.ruleBookInfo as BookSource['rule'] extends { bookInfo?: infer R } ? R : never,
    toc: raw.ruleToc as BookSource['rule'] extends { toc?: infer R } ? R : never,
    content: raw.ruleContent as BookSource['rule'] extends { content?: infer R } ? R : never,
  };
  return {
    bookSourceUrl: s.bookSourceUrl,
    bookSourceName: s.bookSourceName.slice(0, 100),
    bookSourceGroup: s.bookSourceGroup,
    bookSourceComment: s.bookSourceComment?.slice(0, 200),
    customOrder: s.customOrder,
    enabled: s.enabled,
    enabledExplore: s.enabledExplore,
    headerMap: s.headerMap,
    loginUrl: s.loginUrl,
    searchUrl: s.searchUrl,
    exploreUrl: s.exploreUrl,
    rule,
    // extra 不持久化：缓存性质，丢弃（volume/type/concurrentRate 等本系统未消费）
  };
}

/**
 * 写入队列：书源全量写必须串行，否则并发写乱序会让旧快照覆盖新数据
 * （典型症状：删除后立即导入，删除的全量写后到，导入的数据被抹掉）。
 * 所有写操作（含删除）都走同一队列，保证"最后发起者最后写入"。
 */
let writeQueue: Promise<void> = Promise.resolve();

/** 把一次写操作排入队列（返回其完成 Promise） */
function enqueueWrite(task: () => Promise<void>): Promise<void> {
  const next = writeQueue.then(task, task);
  // 队列本身不因单次失败而中断
  writeQueue = next.catch(() => undefined);
  return next;
}

/** 导入/全量同步：瘦身后批量写 IDB（bulkPut 单事务，比逐条 get+put 快一个量级） */
export async function syncSources(sources: BookSource[]): Promise<void> {
  const snapshot = sources.map(slimSource);
  return enqueueWrite(async () => {
    try {
      await putSourcesBulk(snapshot);
    } catch (e) {
      logger.warn('syncSources: IndexedDB bulk write failed:', e);
    }
    writeSourcesMeta(sources);
  });
}

/**
 * 读全部书源：IndexedDB 唯一来源。
 * 空库返回 []（首启）。
 */
export async function loadSources(): Promise<{ sources: BookSource[]; error?: AppError }> {
  try {
    const all = await getAllSources();
    return { sources: all };
  } catch (e) {
    return { sources: [], error: toAppError(e, 'storage') };
  }
}

/** 追加/更新书源（去重按 bookSourceUrl），返回全量新数组 */
export function mergeSources(existing: BookSource[], incoming: BookSource[]): {
  next: BookSource[];
  added: number;
  updated: number;
} {
  const byUrl = new Map<string, BookSource>();
  for (const s of existing) byUrl.set(s.bookSourceUrl, s);
  let added = 0;
  let updated = 0;
  for (const s of incoming) {
    if (byUrl.has(s.bookSourceUrl)) updated += 1;
    else added += 1;
    byUrl.set(s.bookSourceUrl, s);
  }
  const next = [...byUrl.values()];
  // customOrder 稳定重排：新导入的源追加在尾部
  const order = new Map(next.map((s, i) => [s.bookSourceUrl, i]));
  return {
    next: next.map((s) => ({ ...s, customOrder: order.get(s.bookSourceUrl) ?? s.customOrder })),
    added,
    updated,
  };
}

/** 两边数据是否一致（导入去抖用） */
export function sourcesEqual(a: BookSource[], b: BookSource[]): boolean {
  if (a.length !== b.length) return false;
  const byUrl = new Map(a.map((s) => [s.bookSourceUrl, s]));
  for (const s of b) {
    const other = byUrl.get(s.bookSourceUrl);
    if (!other) return false;
    if (JSON.stringify(slimSource(other)) !== JSON.stringify(slimSource(s))) return false;
  }
  return true;
}

/** 删除单个书源（与全量写同一队列，保证顺序一致） */
export async function removeSourcePersisted(bookSourceUrl: string): Promise<void> {
  return enqueueWrite(async () => {
    try {
      await daoDeleteSource(bookSourceUrl);
    } catch (e) {
      logger.warn('removeSourcePersisted failed:', e);
    }
  });
}

/** 全部清空（诊断/重置用） */
export async function clearAllSourcesPersisted(): Promise<void> {
  try {
    const { db } = await import('@/db/db');
    await db.sources.clear();
  } catch (e) {
    logger.warn('clearAllSourcesPersisted failed:', e);
  }
  lsSetJSON(SOURCES_LS_KEY, { count: 0, savedAt: new Date().toISOString() } satisfies SourcesMeta);
}

// ---- 兼容旧导出（sourceStore 外部无引用，逐步迁移后可删） ----
/** @deprecated 书源不再写 localStorage，仅保留编译兼容 */
export function readSourcesFromLS(): BookSource[] | null {
  return null;
}
/** @deprecated 书源不再写 localStorage，仅保留编译兼容 */
export function writeSourcesToLS(_sources: BookSource[]): boolean {
  return true;
}
