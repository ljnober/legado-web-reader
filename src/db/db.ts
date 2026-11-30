// ============ Dexie 数据库 schema（冻结） ============
import Dexie, { type Table } from 'dexie';
import { DB_NAME } from '@/types';
import type { BookshelfItem, BookSource, CachedContent, Chapter } from '@/types';

/** 目录分片行：每 100 章一片 */
export interface ChapterRow {
  /** 主键：`${bookKey}::${chunk}` */
  rowKey: string;
  bookKey: string;
  /** 分片号 = Math.floor(startIndex / 100) */
  chunk: number;
  /** 该片起始 chapterIndex */
  start: number;
  /** 片内章节（按 index 升序） */
  chapters: Chapter[];
  updatedAt: string;
}

export interface SettingsRow {
  key: string;
  value: unknown;
}

export class LegadoDB extends Dexie {
  books!: Table<BookshelfItem, string>;
  sources!: Table<BookSource, string>;
  chapters!: Table<ChapterRow, string>;
  cache!: Table<CachedContent, string>;
  settings!: Table<SettingsRow, string>;

  constructor() {
    super(DB_NAME);
    this.version(1).stores({
      // Dexie 只支持一级属性索引；书名检索在 UI 层过滤 books 全量内存数组即可
      books: 'bookKey, group, pinned, addedAt',
      sources: 'bookSourceUrl, enabled, customOrder',
      chapters: 'rowKey, bookKey, chunk',
      cache: 'cacheKey, bookKey, chapterIndex',
      settings: 'key',
    });
  }
}

export const db = new LegadoDB();

export const CHAPTERS_PER_CHUNK = 100;

/** 目录分片 rowKey */
export function chapterRowKey(bookKey: string, chunk: number): string {
  return `${bookKey}::${chunk}`;
}
