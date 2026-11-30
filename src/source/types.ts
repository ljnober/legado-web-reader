// ============ 书源流程冻结接口（包 A 实现范围；本文件是纯类型声明，无运行时代码） ============
// 实现放在 src/source/search.ts / searchManager.ts / detail.ts / toc.ts / content.ts / testSource.ts
import type { BookSource, Chapter, SearchBook, BookInfo } from '@/types';
import type { BookInfoInput } from '@/engine/types';

export interface SearchOptions {
  /** 覆盖启用源列表（默认 sourceStore.getEnabledSources()） */
  sources?: BookSource[];
  /** 单源超时（默认 20000ms） */
  timeoutMs?: number;
  /** 每有单源完成就回调（流式上屏） */
  onSourceResult?: (source: BookSource, bookList: SearchBook[]) => void;
  /** 每有单源失败就回调（静默失败收集） */
  onSourceError?: (source: BookSource, error: string) => void;
  /** 外部取消信号 */
  signal?: AbortSignal;
}

export interface SearchSummary {
  keyword: string;
  books: SearchBook[];
  okSources: number;
  failedSources: number;
  elapsedMs: number;
}

/** 多源并发搜索主入口（不返回 Promise；结果经回调流式上屏，汇总经 onDone） */
export declare function searchBooks(
  keyword: string,
  opts?: SearchOptions,
  onDone?: (summary: SearchSummary) => void,
): void;

/** 一个源的搜索 URL 构建（含 {{key}}/{{page}} 替换与 POST 语法判定） */
export declare function buildSearchUrl(source: BookSource, key: string, page?: number): string;

/** 发现页调用：解析 exploreUrl（'分类名::url\n...' 多行格式） */
export declare function parseExploreUrl(source: BookSource): { name: string; url: string }[];

/** 发现页分类内容列表（复用 ruleSearch.bookList 规则） */
export declare function exploreBooks(source: BookSource, exploreUrl: string): Promise<SearchBook[]>;

/** 详情页：拉取并合并 BookInfo（失败时回退 input 字段） */
export declare function getBookInfo(input: BookInfoInput): Promise<BookInfo>;

/** 目录：解析章节列表（支持 nextTocUrl 翻页，最多 50 页保护） */
export declare function getChapterList(bookInfo: BookInfo): Promise<Chapter[]>;

/** 正文：解析正文（支持 nextContentUrl 翻页拼接，最多 5 页保护） */
export declare function getContent(bookInfo: BookInfo, chapterUrl: string): Promise<string>;

/** 源连通性测试（源管理页「测速」按钮） */
export declare function testSource(
  source: BookSource,
): Promise<{ ok: boolean; ms: number; detail: string }>;
