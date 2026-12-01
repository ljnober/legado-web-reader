// ============ sourceStore：书源持久化 + 导入 + 启停（包 B） ============
// 存储分层（用户约定）：完整书源 JSON 是缓存性质 → 仅存内存（本 store state）；
// IndexedDB sources 表存瘦身后必要字段，是唯一持久层；localStorage 只存极小元数据。
// 启停/删除/排序立即写 IDB；导入做去抖（内容未变不重复落盘）。

import { create } from 'zustand';
import { logger } from '@/types';
import type { BookSource, SourceImportResult } from '@/types';
import type { SourceState } from '@/store/types';
import {
  loadSources,
  mergeSources,
  slimSource,
  sourcesEqual,
  syncSources,
  removeSourcePersisted,
  readSourcesMeta,
} from '@/db/sourcesRepo';
import { decodeSourceList } from '@/store/persistedSourceList';
import type { DecodeStats } from '@/store/persistedSourceList';

/** 按 customOrder 升序排序副本 */
function sorted(sources: BookSource[]): BookSource[] {
  return [...sources].sort((a, b) => a.customOrder - b.customOrder);
}

/** 从 JSON 文本导入（importFromText/importFromFile 共用；同步返回，不触网络） */
function importFromTextInternal(
  text: string,
  existing: BookSource[],
): { results: SourceImportResult[]; sources: BookSource[]; stats: DecodeStats; added: number; updated: number } {
  const { sources: incoming, errors, stats } = decodeSourceList(text);
  if (incoming.length === 0) {
    const err = errors[0];
    return {
      results: [{ ok: false, error: err ?? { kind: 'parse', message: '未识别到任何书源' } }],
      sources: existing,
      stats,
      added: 0,
      updated: 0,
    };
  }
  const { next, added, updated } = mergeSources(existing, incoming);
  const clean = sorted(next);
  const results: SourceImportResult[] = incoming.map((s) => ({
    ok: true,
    source: s,
  }));
  for (const e of errors) {
    results.push({ ok: false, error: e });
  }
  logger.info(
    `importFromTextInternal: 原始 ${stats.raw} → 有效 ${stats.valid}（去重 ${stats.duplicates} / 去空 ${stats.invalid}），` +
      `新增 ${added} 更新 ${updated}`,
  );
  return { results, sources: clean, stats, added, updated };
}

/** fetchViaProxies 动态加载（包 A；失败返回 null，调用方报错） */
interface FetchViaProxiesLike {
  (url: string, options?: { noCache?: boolean; timeoutMs?: number }): Promise<{
    ok: boolean;
    status: number;
    text: string;
    attempts?: { ok: boolean; error?: string }[];
    error?: { message?: string };
  }>;
}

async function loadFetchViaProxies(): Promise<FetchViaProxiesLike | null> {
  try {
    const mod = (await import('@/net/http')) as { fetchViaProxies?: FetchViaProxiesLike };
    return mod.fetchViaProxies ?? null;
  } catch (e) {
    logger.warn('loadFetchViaProxies failed:', e);
    return null;
  }
}

/** hydrate 完成信号：hydrate() 是异步的，导入/删除需等它完成再操作内存 state */
let hydrateDone: Promise<void> = Promise.resolve();

/** 取当前全部书源：内存 state 为最新（UI 变更），并补上 IDB 中内存尚未 hydrate 到的条目。
 * 修复场景：hydrate 是异步的，用户启动后立刻导入新源时内存 state 为空，
 * 直接用内存做 merge 会把 IDB 里的旧书源整体丢弃。 */
async function currentAllSources(): Promise<BookSource[]> {
  await hydrateDone;
  const mem = useSourceStore.getState().sources;
  try {
    const { sources } = await loadSources();
    const byUrl = new Map<string, BookSource>();
    for (const s of sources) byUrl.set(s.bookSourceUrl, s);
    for (const s of mem) byUrl.set(s.bookSourceUrl, s); // 内存覆盖 IDB（内存含最新 UI 变更）
    return [...byUrl.values()];
  } catch {
    return mem;
  }
}

export const useSourceStore = create<SourceState>()((set, get) => ({
  sources: [],
  importing: false,
  lastImportResult: null,

  /** 启动时恢复：从 IndexedDB 读瘦身后书源到内存 */
  hydrate: () => {
    hydrateDone = (async () => {
      try {
        const { sources, error } = await loadSources();
        if (error) logger.warn('hydrate: IndexedDB 读取失败:', error);
        set({ sources: sorted(sources) });
        const meta = readSourcesMeta();
        logger.info(
          `hydrate: 已恢复 ${sources.length} 个书源（IDB）${meta ? `，元数据 count=${meta.count}` : ''}`,
        );
      } catch (e) {
        logger.error('hydrate failed:', e);
      }
    })();
  },

  /** 立即持久化到 IndexedDB（瘦身后必要字段）并同步 state */
  persist: () => {
    const clean = sorted(get().sources);
    set({ sources: clean });
    void syncSources(clean);
  },

  /** URL 导入：fetchViaProxies(noCache) 拉书源 JSON，单对象或数组；失败列表返回 */
  importFromUrl: async (url: string) => {
    set({ importing: true });
    try {
      const fetchViaProxies = await loadFetchViaProxies();
      if (!fetchViaProxies) {
        return [{ ok: false, error: { kind: 'proxy', message: '网络层（包A）未就绪', url } }];
      }
      // 书源合集常见 5~20MB+，给足下载时间；直连成功通常几秒内完成
      const res = await fetchViaProxies(url, { noCache: true, timeoutMs: 120_000 });
      if (!res.ok) {
        const detail = res.error?.message ?? String(res.status);
        const hint = /超时|abort|Abort|timeout/i.test(detail)
          ? '（网络较慢或文件过大超时，建议改用「本地文件」导入：先下载 JSON 到手机再选文件导入）'
          : res.attempts && res.attempts.length > 1
            ? '（已尝试直连与代理均失败，建议下载后用「本地文件」导入）'
            : '';
        return [
          {
            ok: false,
            error: { kind: 'proxy', message: `拉取失败: ${detail}${hint}`, url },
          },
        ];
      }
      const parsed = importFromTextInternal(res.text, await currentAllSources());
      // 修复：URL 导入过去只回传结果、不写 store，弹窗显示成功但书源列表仍为空。
      // 与文本/文件导入走同一条落库路径。
      set({
        sources: parsed.sources,
        lastImportResult: summarize(parsed),
        importing: false,
      });
      if (parsed.results.some((r) => r.ok)) void syncSources(parsed.sources);
      return parsed.results;
    } catch (e) {
      set({ importing: false });
      return [{ ok: false, error: { kind: 'proxy', message: String(e), url } }];
    }
  },

  /** 文本导入：单对象 / 数组 / 多对象裸拼接 JSON fix */
  importFromText: async (text: string) => {
    set({ importing: true });
    try {
      const parsed = importFromTextInternal(text, await currentAllSources());
      set({ sources: parsed.sources, lastImportResult: summarize(parsed), importing: false });
      if (parsed.results.some((r) => r.ok)) void syncSources(parsed.sources);
      return parsed.results;
    } catch (e) {
      set({ importing: false });
      return [{ ok: false, error: { kind: 'parse', message: String(e) } }];
    }
  },

  /** 文件导入：File.text() 后复用文本导入 */
  importFromFile: async (file: File) => {
    set({ importing: true });
    try {
      const text = await file.text();
      const parsed = importFromTextInternal(text, await currentAllSources());
      set({ sources: parsed.sources, lastImportResult: summarize(parsed), importing: false });
      if (parsed.results.some((r) => r.ok)) void syncSources(parsed.sources);
      return parsed.results;
    } catch (e) {
      set({ importing: false });
      return [{ ok: false, error: { kind: 'parse', message: String(e), url: file.name } }];
    }
  },

  /** 启用/禁用：立即持久化（IDB 单字段 update + 元数据刷新） */
  toggleEnabled: (bookSourceUrl, enabled) => {
    const next = get().sources.map((s) =>
      s.bookSourceUrl === bookSourceUrl ? { ...s, enabled } : s,
    );
    const clean = sorted(next);
    set({ sources: clean });
    void syncSources(clean);
  },

  /** 删除：立即持久化（等 hydrate 完成，避免内存未就绪时全量写抹掉其他源） */
  removeSource: async (bookSourceUrl) => {
    const all = await currentAllSources();
    const clean = sorted(all.filter((s) => s.bookSourceUrl !== bookSourceUrl));
    set({ sources: clean });
    await removeSourcePersisted(bookSourceUrl);
    void syncSources(clean);
  },

  /** 拖拽重排：from/to 为 state.sources 数组下标，重排后 customOrder 重编为 0..n-1 */
  reorder: (from, to) => {
    const arr = [...get().sources];
    if (from < 0 || from >= arr.length || to < 0 || to >= arr.length || from === to) return;
    const [moved] = arr.splice(from, 1);
    arr.splice(to, 0, moved);
    const renumbered = arr.map((s, i) => ({ ...s, customOrder: i }));
    set({ sources: renumbered });
    void syncSources(renumbered);
  },

  /** 供包 A searchBooks 默认源列表 */
  getEnabledSources: () => get().sources.filter((s) => s.enabled),

  getSource: (bookSourceUrl) => get().sources.find((s) => s.bookSourceUrl === bookSourceUrl),
}));

/** 汇总导入统计（lastImportResult 用）：真实新增/更新来自 mergeSources，去重/去空来自解码层 */
function summarize(parsed: {
  results: SourceImportResult[];
  added: number;
  updated: number;
  stats: DecodeStats;
}): NonNullable<SourceState['lastImportResult']> {
  let failed = 0;
  for (const r of parsed.results) if (!r.ok) failed += 1;
  return {
    added: parsed.added,
    updated: parsed.updated,
    failed,
    raw: parsed.stats.raw,
    valid: parsed.stats.valid,
    duplicates: parsed.stats.duplicates,
    invalid: parsed.stats.invalid,
  };
}
