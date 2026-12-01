// ============ 多源并发搜索调度器（p-limit 6 + AbortController + 流式回调） ============
import { isCorsAllowedUrl } from '@/net/corsRank';
import { buildSearchUrlExAsync, parseSearchBooks } from '@/source/search';
import type { SearchOptions, SearchSummary } from '@/source/types';
import type { BookSource, SearchBook } from '@/types';
import { logger, toAppError } from '@/types';

/** 并发上限（架构 §3.4） */
const SEARCH_CONCURRENCY = 6;
/** 单源默认超时：收紧到 12s（含直连+代理轮换预算），避免死源拖住整轮搜索 */
const DEFAULT_SOURCE_TIMEOUT_MS = 12000;

/**
 * 一个源的搜索执行：buildSearchUrl → fetchViaProxies → 规则解析 → SearchBook[]。
 * 独立 try/catch：单源失败不影响其他源。
 */
async function searchOneSource(
  source: BookSource,
  keyword: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<SearchBook[]> {
  if (!source.enabled || signal?.aborted) return [];
  const parsedUrl = await buildSearchUrlExAsync(source, keyword, 1);
  // @js 规则求值失败或返回非 http(s) 地址时快速失败，不空转代理链
  if (!parsedUrl.url || !/^https?:\/\//i.test(parsedUrl.url)) return [];
  // @js 求出的地址也要过一遍 CORS 白名单（本地 mock 站豁免）
  if (!isCorsAllowedUrl(parsedUrl.url)) return [];
  // 每个源从开始执行起获得完整预算，多次代理重试共享该截止时间
  return parseSearchBooks(source, parsedUrl, parsedUrl.url, timeoutMs, signal, Date.now() + timeoutMs);
}

/**
 * 多源并发搜索主入口（冻结签名：不返回 Promise）。
 * - 每源完成 → onSourceResult 流式上屏；失败 → onSourceError（不影响其他源）；
 * - 全部结束 → onDone(SearchSummary)。
 * 并发：手写 p-limit(6) 语义（6 个 worker 消费同一队列）；支持 opts.signal 外部取消。
 */
export function searchBooks(
  keyword: string,
  opts?: SearchOptions,
  onDone?: (summary: SearchSummary) => void,
): void {
  const sources = opts?.sources ?? [];
  const timeoutMs = opts?.timeoutMs ?? DEFAULT_SOURCE_TIMEOUT_MS;
  const onSourceResult = opts?.onSourceResult;
  const onSourceError = opts?.onSourceError;
  const signal = opts?.signal;

  const startedAt = Date.now();
  const allBooks: SearchBook[] = [];
  let okCount = 0;
  let failedCount = 0;
  let finished = 0;

  if (!sources.length) {
    onDone?.({
      keyword,
      books: [],
      okSources: 0,
      failedSources: 0,
      elapsedMs: Date.now() - startedAt,
    });
    return;
  }

  /** 单源完成后的统一收尾（无论成败）；全部结束时回调 onDone */
  const settleOne = (ok: boolean): void => {
    if (ok) okCount += 1;
    else failedCount += 1;
    finished += 1;
    if (finished >= sources.length) {
      onDone?.({
        keyword,
        books: allBooks,
        okSources: okCount,
        failedSources: failedCount,
        elapsedMs: Date.now() - startedAt,
      });
    }
  };

  /** 工作队列游标（并发 6 个 worker 消费） */
  let cursor = 0;

  async function worker(): Promise<void> {
    while (cursor < sources.length) {
      if (signal?.aborted) return;
      const idx = cursor;
      cursor += 1;
      const source = sources[idx];
      try {
        const books = await searchOneSource(source, keyword, timeoutMs, signal);
        if (signal?.aborted) return;
        allBooks.push(...books);
        onSourceResult?.(source, books);
        settleOne(true);
      } catch (e) {
        if (signal?.aborted) return;
        const err = toAppError(e, 'rule');
        logger.warn(`[searchBooks] 源失败 ${source.bookSourceName}:`, err.message);
        onSourceError?.(source, err.message);
        settleOne(false);
      }
    }
  }

  const workerCount = Math.min(SEARCH_CONCURRENCY, sources.length);
  for (let i = 0; i < workerCount; i++) void worker();
}
