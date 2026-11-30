// ============ searchStore：多源并发搜索流式聚合（包 B） ============
// 冻结签名见 src/store/types.ts SearchState。
// 内部动态 import 包 A searchManager.searchBooks —— onSourceResult/onSourceError 流式填充，
// AbortController.signal 透传给包 A 实现外部取消；结果按源到达顺序聚合去重（bookKey）。

import { create } from 'zustand';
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

export const useSearchStore = create<SearchState>()((set, get) => ({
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

    const sources = useSourceStore.getState().getEnabledSources();
    if (sources.length === 0) {
      set({ keyword: kw, results: [], searching: [], done: 0, total: 0, abort: null });
      return;
    }

    const controller = new AbortController();
    // 进度基线：total = 启用源数；searching 初始 = 全部源名
    set({
      keyword: kw,
      results: [],
      searching: sources.map((s) => s.bookSourceName),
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
          // 流式去重合并（同 bookKey 保留先到者）
          const cur = get();
          const seen = new Set(cur.results.map((b) => b.bookKey));
          const merged = [...cur.results];
          for (const b of books) {
            if (!seen.has(b.bookKey)) {
              seen.add(b.bookKey);
              merged.push(b);
            }
          }
          set({
            results: merged,
            searching: cur.searching.filter((n) => n !== source.bookSourceName),
            done: cur.done + 1,
          });
        },
        onSourceError: (source, _error) => {
          const cur = get();
          set({
            searching: cur.searching.filter((n) => n !== source.bookSourceName),
            done: cur.done + 1,
          });
        },
      },
    );
  },

  /** 中止：调包 A 透传的 AbortSignal，并立即清空进度状态 */
  stopSearch: () => {
    const { abort } = get();
    if (abort) {
      abort();
    }
    set({ searching: [], abort: null });
  },

  clearResults: () => {
    get().stopSearch();
    set({ keyword: '', results: [], done: 0, total: 0 });
  },
}));
