// ============ 数据层 DAO 冻结接口 ============
import type { BookshelfItem, BookSource, CachedContent, Chapter, PutResult, AppError } from '@/types';
import type { ChapterRow, SettingsRow } from './db';

export type ChapterChunk = { chunk: number; start: number; chapters: Chapter[] };

// ---- 书架 ----
export function getAllBooks(): Promise<BookshelfItem[]> {
  throw new Error('implemented by package B');
}
export function getBook(bookKey: string): Promise<BookshelfItem | undefined> {
  throw new Error('implemented by package B');
}
export function putBook(item: BookshelfItem): Promise<PutResult> {
  throw new Error('implemented by package B');
}
export function deleteBook(bookKey: string): Promise<void> {
  throw new Error('implemented by package B');
}
export function updateProgress(
  bookKey: string,
  progress: import('@/types').ReadingProgress,
): Promise<void> {
  throw new Error('implemented by package B');
}
export function updateBookInfo(bookKey: string, patch: Partial<BookshelfItem['info']>): Promise<void> {
  throw new Error('implemented by package B');
}
export function setBookGroup(bookKey: string, group: string): Promise<void> {
  throw new Error('implemented by package B');
}
export function setBookPinned(bookKey: string, pinned: boolean): Promise<void> {
  throw new Error('implemented by package B');
}

// ---- 书源 ----
export function getAllSources(): Promise<BookSource[]> {
  throw new Error('implemented by package B');
}
export function getSource(bookSourceUrl: string): Promise<BookSource | undefined> {
  throw new Error('implemented by package B');
}
export function putSource(s: BookSource): Promise<PutResult> {
  throw new Error('implemented by package B');
}
export function putSources(list: BookSource[]): Promise<{ added: number; updated: number; failed: AppError[] }> {
  throw new Error('implemented by package B');
}
export function deleteSource(bookSourceUrl: string): Promise<void> {
  throw new Error('implemented by package B');
}
export function setSourceEnabled(bookSourceUrl: string, enabled: boolean): Promise<void> {
  throw new Error('implemented by package B');
}

// ---- 目录 ----
export function saveChapters(bookKey: string, chapters: Chapter[]): Promise<void> {
  throw new Error('implemented by package B');
}
/** 返回该书全部章节（跨分片合并，按 index 排序） */
export function loadChapters(bookKey: string): Promise<Chapter[]> {
  throw new Error('implemented by package B');
}
export function clearChapters(bookKey: string): Promise<void> {
  throw new Error('implemented by package B');
}

// ---- 正文缓存 ----
export function saveContent(entry: CachedContent): Promise<void> {
  throw new Error('implemented by package B');
}
export function loadContent(bookKey: string, chapterIndex: number): Promise<CachedContent | undefined> {
  throw new Error('implemented by package B');
}
export function loadContents(bookKey: string, indexes: number[]): Promise<CachedContent[]> {
  throw new Error('implemented by package B');
}
export function clearBookCache(bookKey: string): Promise<void> {
  throw new Error('implemented by package B');
}
export function clearAllCache(): Promise<void> {
  throw new Error('implemented by package B');
}

// ---- 设置 ----
export function getSetting<T>(key: string, fallback: T): Promise<T> {
  throw new Error('implemented by package B');
}
export function setSetting(key: string, value: unknown): Promise<void> {
  throw new Error('implemented by package B');
}

export type { ChapterRow, SettingsRow };
