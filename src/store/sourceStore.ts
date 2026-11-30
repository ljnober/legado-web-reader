// ============ sourceStore：书源持久化 + 导入 + 启停（包 B） ============
// 冻结签名见 src/store/types.ts SourceState。
// 主存储 localStorage lw:sources；Dexie sources 表互备（写双写、读回退，见 db/sourcesRepo.ts）。
// 网络拉取统一走包 A fetchViaProxies —— 动态 import，避免与包 A 静态耦合。

import { create } from 'zustand';
import { logger } from '@/types';
import type { BookSource, SourceImportResult } from '@/types';
import type { SourceState } from '@/store/types';
import {
  loadSources,
  mergeSources,
  readSourcesFromLS,
  syncSources,
  writeSourcesToLS,
} from '@/db/sourcesRepo';
import {
  decodeSourceList,
  encodeSourceList,
  parsePersistedSourceList,
} from '@/store/persistedSourceList';

/** 按 customOrder 升序排序副本 */
function sorted(sources: BookSource[]): BookSource[] {
  return [...sources].sort((a, b) => a.customOrder - b.customOrder);
}

/** 从 JSON 文本导入（importFromText/importFromFile 共用；同步返回，不触网络） */
function importFromTextInternal(text: string): { results: SourceImportResult[]; sources: BookSource[] } {
  const { sources: incoming, errors } = decodeSourceList(text);
  if (incoming.length === 0) {
    const err = errors[0];
    return {
      results: [{ ok: false, error: err ?? { kind: 'parse', message: '未识别到任何书源' } }],
      sources: [],
    };
  }
  const existing = readSourcesFromLS() ?? [];
  const { next, added, updated } = mergeSources(existing, incoming);
  const clean = sorted(next);
  writeSourcesToLS(clean); // 主存储同步写
  void syncSources(clean); // IDB 互备写（异步，失败只记日志）
  const results: SourceImportResult[] = incoming.map((s) => ({
    ok: true,
    source: s,
  }));
  for (const e of errors) {
    results.push({ ok: false, error: e });
  }
  logger.info(`importFromTextInternal: 新增 ${added} 更新 ${updated} 跳过 ${errors.length}`);
  return { results, sources: clean };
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

export const useSourceStore = create<SourceState>()((set, get) => ({
  sources: [],
  importing: false,
  lastImportResult: null,

  /** 启动时恢复：localStorage 主存储优先，损坏/为空回退 Dexie sources 表互备 */
  hydrate: () => {
    void (async () => {
      try {
        const { sources, fromIdb, error } = await loadSources();
        if (error) logger.warn('hydrate: LS 主存储读取失败，走 IDB 回退:', error);
        set({ sources: sorted(sources) });
        if (fromIdb) writeSourcesToLS(sorted(sources)); // LS 修复回写
        logger.info(`hydrate: 已恢复 ${sources.length} 个书源${fromIdb ? '（IDB 回退）' : ''}`);
      } catch (e) {
        logger.error('hydrate failed:', e);
      }
    })();
  },

  /** 持久化到 localStorage 并写入 state（冻结签名：同步） */
  persist: () => {
    const clean = sorted(get().sources);
    writeSourcesToLS(clean);
    void syncSources(clean);
    set({ sources: clean });
  },

  /** URL 导入：fetchViaProxies(noCache) 拉书源 JSON，单对象或数组；失败列表返回 */
  importFromUrl: async (url: string) => {
    set({ importing: true });
    try {
      const fetchViaProxies = await loadFetchViaProxies();
      if (!fetchViaProxies) {
        return [{ ok: false, error: { kind: 'proxy', message: '网络层（包A）未就绪', url } }];
      }
      // 书源合集常见 5~20MB+（如 legado 精品合集），给足下载时间；
      // 直连成功通常几秒内完成，超时仅在慢网络大文件场景兜底
      const res = await fetchViaProxies(url, { noCache: true, timeoutMs: 120_000 });
      if (!res.ok) {
        const detail = res.error?.message ?? String(res.status);
        const hint =
          /超时|abort|Abort|timeout/i.test(detail)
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
      const results = importFromTextInternal(res.text);
      set({ lastImportResult: summarize(results.results), importing: false });
      return results.results;
    } catch (e) {
      set({ importing: false });
      return [{ ok: false, error: { kind: 'proxy', message: String(e), url } }];
    }
  },

  /** 文本导入：单对象 / 数组 / 多对象裸拼接 JSON fix */
  importFromText: (text: string) => {
    set({ importing: true });
    try {
      const { results, sources } = importFromTextInternal(text);
      set({ lastImportResult: summarize(results), sources, importing: false });
      return results;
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
      const { results, sources } = importFromTextInternal(text);
      set({ lastImportResult: summarize(results), sources, importing: false });
      return results;
    } catch (e) {
      set({ importing: false });
      return [{ ok: false, error: { kind: 'parse', message: String(e), url: file.name } }];
    }
  },

  /** 启用/禁用：立即持久化（LS 双写 + IDB 互备） */
  toggleEnabled: (bookSourceUrl, enabled) => {
    const next = get().sources.map((s) =>
      s.bookSourceUrl === bookSourceUrl ? { ...s, enabled } : s,
    );
    const clean = sorted(next);
    writeSourcesToLS(clean);
    void syncSources(clean);
    set({ sources: clean });
  },

  /** 删除：立即持久化 */
  removeSource: (bookSourceUrl) => {
    const clean = sorted(get().sources.filter((s) => s.bookSourceUrl !== bookSourceUrl));
    writeSourcesToLS(clean);
    void syncSources(clean);
    set({ sources: clean });
  },

  /** 拖拽重排：from/to 为 state.sources 数组下标，重排后 customOrder 重编为 0..n-1 */
  reorder: (from, to) => {
    const arr = [...get().sources];
    if (from < 0 || from >= arr.length || to < 0 || to >= arr.length || from === to) return;
    const [moved] = arr.splice(from, 1);
    arr.splice(to, 0, moved);
    const renumbered = arr.map((s, i) => ({ ...s, customOrder: i }));
    writeSourcesToLS(renumbered);
    void syncSources(renumbered);
    set({ sources: renumbered });
  },

  /** 供包 A searchBooks 默认源列表 */
  getEnabledSources: () => get().sources.filter((s) => s.enabled),

  getSource: (bookSourceUrl) => get().sources.find((s) => s.bookSourceUrl === bookSourceUrl),
}));

/** 汇总导入统计（lastImportResult 用） */
function summarize(results: SourceImportResult[]): { added: number; updated: number; failed: number } {
  let okCount = 0;
  let failed = 0;
  for (const r of results) {
    if (r.ok) okCount += 1;
    else failed += 1;
  }
  return { added: okCount, updated: 0, failed };
}

// persistPersistedSourceList：给外部工具（调试）用的编解码出口（与冻结 store 接口无关）
export const persistedSourceListCodec = { encode: encodeSourceList, parse: parsePersistedSourceList };
