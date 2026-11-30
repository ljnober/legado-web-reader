// ============ 书源仓库：localStorage 主存储 + Dexie sources 表互备（包 B） ============
// 主存储：localStorage `lw:sources` 单 key JSON 数组（冻结决策 §2.2-2）。
// 写路径：双写（localStorage + IndexedDB）；读路径：localStorage 失败回退 IndexedDB。

import { LS_PREFIX, logger, lsGetJSON, lsSetJSON, mkError, toAppError } from '@/types';
import type { AppError, BookSource } from '@/types';
import { getAllSources, putSources } from '@/db/dao';

export const SOURCES_LS_KEY = 'sources';

/**
 * LS 写失败标记：一旦 localStorage 配额溢出（大书源合集常见，>5MB），
 * 后续读取跳过 LS（避免读到旧的小数据集覆盖新数据），以 IndexedDB 为主存储。
 * 会话级标记 + LS 哨兵持久化（跨会话生效）。
 */
let lsOverflow = false;

function markLsOverflow(): void {
  lsOverflow = true;
  try {
    localStorage.setItem(LS_PREFIX + 'sources_overflow', '1');
  } catch {
    /* 哨兵也写不进就算了，会话内标记仍有效 */
  }
}

function isLsOverflow(): boolean {
  if (lsOverflow) return true;
  try {
    return localStorage.getItem(LS_PREFIX + 'sources_overflow') === '1';
  } catch {
    return false;
  }
}

/** 测试/降级恢复用：清除溢出标记（调用方需确保 LS 已可写） */
export function clearLsOverflow(): void {
  lsOverflow = false;
  try {
    localStorage.removeItem(LS_PREFIX + 'sources_overflow');
  } catch {
    /* ignore */
  }
}

/** localStorage 读失败的 AppError（供上层判别回退路径） */
export function isLsError(e: unknown): boolean {
  return toAppError(e, 'storage').kind === 'storage';
}

/**
 * 从 localStorage 读全部书源（主存储）。
 * 返回 null 的情形：溢出标记生效（跳过 LS 防旧数据覆盖新数据）、不可用、JSON 损坏
 * ——调用方走 IndexedDB 回退。
 */
export function readSourcesFromLS(): BookSource[] | null {
  if (isLsOverflow()) return null;
  try {
    const arr = lsGetJSON<unknown[]>(SOURCES_LS_KEY, []);
    if (!Array.isArray(arr)) return null;
    // 粗校验：只保留像 BookSource 的对象（有主键），防损坏数据污染 state
    return arr.filter(
      (s): s is BookSource =>
        !!s && typeof s === 'object' && typeof (s as BookSource).bookSourceUrl === 'string',
    );
  } catch {
    return null;
  }
}

/** localStorage 写（返回是否成功；失败即配额满/隐私模式，标记溢出切 IDB 主存储） */
export function writeSourcesToLS(sources: BookSource[]): boolean {
  const ok = lsSetJSON(SOURCES_LS_KEY, sources);
  if (!ok) markLsOverflow();
  return ok;
}

/**
 * 全量同步：localStorage 主写 + IndexedDB 备写。
 * 仅当两边有差异时才写 IndexedDB，减少无关写放大。
 */
export async function syncSources(sources: BookSource[]): Promise<void> {
  writeSourcesToLS(sources); // 失败已标记溢出；IDB 互备写照常执行（此时为主存储）
  try {
    const idb = await getAllSources();
    if (!sourcesEqual(idb, sources)) {
      await putSources(sources);
    }
  } catch (e) {
    // 互备写失败不影响主存储，只记日志
    logger.warn('syncSources: IndexedDB mirror write failed:', e);
  }
}

/**
 * 读全部书源：localStorage 优先，失败/为空且 IndexedDB 有数据时回退 IndexedDB。
 * 两边都空 → 返回 []。
 */
export async function loadSources(): Promise<{ sources: BookSource[]; fromIdb: boolean; error?: AppError }> {
  try {
    const ls = readSourcesFromLS();
    if (ls !== null) {
      if (ls.length > 0) return { sources: ls, fromIdb: false };
      // LS 为空数组：可能是首启，也可能 LS 被清而 IDB 尚存 —— 回退查一次 IDB
      const idb = await getAllSources();
      if (idb.length > 0) {
        writeSourcesToLS(idb); // 修复主存储（失败则标记溢出，之后以 IDB 为主）
        return { sources: idb, fromIdb: true };
      }
      return { sources: [], fromIdb: false };
    }
    if (isLsOverflow()) {
      // LS 溢出模式：直接以 IndexedDB 为主存储
      const idb = await getAllSources().catch(() => [] as BookSource[]);
      return { sources: idb, fromIdb: true };
    }
    throw mkError('storage', 'localStorage sources 数据损坏');
  } catch (e) {
    // LS 读取失败 → 回退 IndexedDB
    const idb = await getAllSources().catch(() => [] as BookSource[]);
    if (idb.length > 0) return { sources: idb, fromIdb: true, error: toAppError(e, 'storage') };
    return { sources: [], fromIdb: false, error: toAppError(e, 'storage') };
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

/** 两边数据是否一致（互备写去抖用） */
export function sourcesEqual(a: BookSource[], b: BookSource[]): boolean {
  if (a.length !== b.length) return false;
  const byUrl = new Map(a.map((s) => [s.bookSourceUrl, s]));
  for (const s of b) {
    const other = byUrl.get(s.bookSourceUrl);
    if (!other) return false;
    if (JSON.stringify(other) !== JSON.stringify(s)) return false;
  }
  return true;
}
