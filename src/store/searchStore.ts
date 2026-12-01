// ============ searchStore：多源并发搜索流式聚合（包 B） ============
// 冻结签名见 src/store/types.ts SearchState。
// 内部动态 import 包 A searchManager.searchBooks —— onSourceResult/onSourceError 流式填充，
// AbortController.signal 透传给包 A 实现外部取消；结果按源到达顺序聚合去重（bookKey）。

import { create } from 'zustand';
import { filterAndRankSources } from '@/net/corsRank';
import { logger } from '@/types';
import type { SearchBook } from '@/types';
import type { SearchState } from '@/store/types';
import { useSourceStore } from '@/store/sourceStore';

/** 包 A searchManager 冻结签名（动态 import 后的形状） */
interface SearchManagerModule {
  searchBooks: (
    keyword: string,
    opts?: {
      sources?: import('@/types').BookSource[];
      timeoutMs?: number;
      onSourceResult?: (source: import('@/types').BookSource, books: SearchBook[]) => void;
      onSourceError?: (source: import('@/types').BookSource, error: string) => void;
      signal?: AbortSignal;
    },
    onDone?: (summary: import('@/source/types').SearchSummary) => void,
  ) => void;
}

/** 动态加载包 A searchManager（校验形状，包 A 未交付时静默降级为空结果） */
async function loadSearchManager(): Promise<SearchManagerModule | null> {
  try {
    const mod = (await import('@/source/searchManager')) as Partial<SearchManagerModule>;
    if (typeof mod.searchBooks !== 'function') {
      logger.warn('loadSearchManager: @/source/searchManager 缺少 searchBooks 导出');
      return null;
    }
    return mod as SearchManagerModule;
  } catch (e) {
    logger.warn('loadSearchManager(@/source/searchManager) failed:', e);
    return null;
  }
}

export const useSearchStore = create<SearchState>()((set, get) => {
  // 增量聚合：数千源的回调下，不再每次全量 map + Set 去重 + 数组复制
  let seenKeys = new Set<string>();
  let collected: SearchBook[] = [];
  let remainingNames = new Set<string>();
  let doneCount = 0;
  let flushTimer: ReturnType<typeof setTimeout> | null = null;

  const applyFlush = (): void => {
    set({ results: [...collected], searching: [...remainingNames], done: doneCount });
  };
  /** 流式回调节流：80ms 合并一次 UI 更新（首条仍会尽快上屏） */
  const scheduleFlush = (): void => {
    if (flushTimer) return;
    flushTimer = setTimeout(() => {
      flushTimer = null;
      applyFlush();
    }, 80);
  };
  const flushNow = (): void => {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    applyFlush();
  };

  return {
    keyword: '',
    results: [],
    searching: [],
    done: 0,
    total: 0,
    abort: null,

    /** 开始搜索：聚合启用源 → searchBooks 流式回调填充 results */
    startSearch: async (keyword) => {
      const kw = keyword.trim();
      if (!kw) return;
      // 已有搜索进行中 → 先中止
      get().stopSearch();
      seenKeys = new Set();
      collected = [];
      doneCount = 0;

      const enabled = useSourceStore.getState().getEnabledSources();
      // 只搜已知 CORS 可访问的源：避免几千个必失败源拖垮整轮搜索
      const sources = filterAndRankSources(enabled);
      if (sources.length === 0) {
        set({ keyword: kw, results: [], searching: [], done: 0, total: 0, abort: null });
        return;
      }

      const controller = new AbortController();
      remainingNames = new Set(sources.map((s) => s.bookSourceName));
      set({
        keyword: kw,
        results: [],
        searching: [...remainingNames],
        done: 0,
        total: sources.length,
        abort: () => controller.abort(),
      });

      const module_ = await loadSearchManager();
      if (!module_) {
        set({ searching: [], abort: null });
        return;
      }
      if (controller.signal.aborted) return;

      module_.searchBooks(
        kw,
        {
          sources,
          signal: controller.signal,
          onSourceResult: (source, books) => {
            // 同 bookKey 保留先到者；Set 常驻，避免随结果量增长反复重建
            for (const b of books) {
              if (!seenKeys.has(b.bookKey)) {
                seenKeys.add(b.bookKey);
                collected.push(b);
              }
            }
            doneCount += 1;
            remainingNames.delete(source.bookSourceName);
            scheduleFlush();
          },
          onSourceError: (source, _error) => {
            doneCount += 1;
            remainingNames.delete(source.bookSourceName);
            scheduleFlush();
          },
        },
        () => {
          flushNow();
          set({ abort: null });
        },
      );
    },

    /** 中止：调包 A 透传的 AbortSignal，并立即清空进度状态 */
    stopSearch: () => {
      const { abort } = get();
      if (abort) abort();
      if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = null;
        set({ results: [...collected] });
      }
      set({ searching: [], abort: null });
    },

    clearResults: () => {
      get().stopSearch();
      seenKeys = new Set();
      collected = [];
      remainingNames = new Set();
      doneCount = 0;
      set({ keyword: '', results: [], done: 0, total: 0 });
    },
  };
});
