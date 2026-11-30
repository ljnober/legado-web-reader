// ============ 数据层 DAO 实现（包 B） ============
// 冻结签名见 src/db/index.ts —— 本文件逐个覆盖同名导出，不得改动签名。
// 约定：所有 Dexie 异常统一抛 AppError(kind='storage')；单条写入返回 PutResult。

import {
  db,
  CHAPTERS_PER_CHUNK,
  chapterRowKey,
  type ChapterRow,
  type SettingsRow,
} from '@/db/db';
import { makeCacheKey, mkError, toAppError, logger } from '@/types';
import type {
  AppError,
  BookshelfItem,
  BookSource,
  CachedContent,
  Chapter,
  PutResult,
  ReadingProgress,
} from '@/types';
import {
  getAllBooks as _getAllBooks,
  getBook as _getBook,
  putBook as _putBook,
  deleteBook as _deleteBook,
  updateProgress as _updateProgress,
  updateBookInfo as _updateBookInfo,
  setBookGroup as _setBookGroup,
  setBookPinned as _setBookPinned,
  getAllSources as _getAllSources,
  getSource as _getSource,
  putSource as _putSource,
  putSources as _putSources,
  deleteSource as _deleteSource,
  setSourceEnabled as _setSourceEnabled,
  saveChapters as _saveChapters,
  loadChapters as _loadChapters,
  clearChapters as _clearChapters,
  saveContent as _saveContent,
  loadContent as _loadContent,
  loadContents as _loadContents,
  clearBookCache as _clearBookCache,
  clearAllCache as _clearAllCache,
  getSetting as _getSetting,
  setSetting as _setSetting,
} from '@/db/index';

export type { ChapterRow, SettingsRow };
export type { ChapterChunk } from '@/db/index';

/** Dexie 异常 → AppError('storage') 的统一包装 */
function storageError(e: unknown, op: string): AppError {
  const base = toAppError(e, 'storage');
  return mkError('storage', `[storage] ${op}: ${base.message}`, { cause: e });
}

// ---------------- 书架（books 表） ----------------

export async function getAllBooks(): Promise<BookshelfItem[]> {
  try {
    // 按加入时间倒序（新的在前），排序在内存做（Dexie 只建了 addedAt 索引）
    const all = await db.books.toArray();
    return all.sort((a, b) => (a.addedAt < b.addedAt ? 1 : a.addedAt > b.addedAt ? -1 : 0));
  } catch (e) {
    throw storageError(e, 'getAllBooks');
  }
}

export async function getBook(bookKey: string): Promise<BookshelfItem | undefined> {
  try {
    return await db.books.get(bookKey);
  } catch (e) {
    throw storageError(e, 'getBook');
  }
}

export async function putBook(item: BookshelfItem): Promise<PutResult> {
  try {
    await db.books.put(item);
    return { ok: true, id: item.bookKey };
  } catch (e) {
    logger.warn('putBook failed:', e);
    return { ok: false, error: storageError(e, 'putBook') };
  }
}

export async function deleteBook(bookKey: string): Promise<void> {
  try {
    // 删书同时清掉它的目录分片与正文缓存，避免孤儿数据
    await db.transaction('rw', db.books, db.chapters, db.cache, async () => {
      await db.books.delete(bookKey);
      await db.chapters.where('bookKey').equals(bookKey).delete();
      await db.cache.where('bookKey').equals(bookKey).delete();
    });
  } catch (e) {
    throw storageError(e, 'deleteBook');
  }
}

export async function updateProgress(bookKey: string, progress: ReadingProgress): Promise<void> {
  try {
    await db.books.update(bookKey, { progress });
  } catch (e) {
    throw storageError(e, 'updateProgress');
  }
}

export async function updateBookInfo(
  bookKey: string,
  patch: Partial<BookshelfItem['info']>,
): Promise<void> {
  try {
    const item = await db.books.get(bookKey);
    if (!item) return; // 书不存在时静默返回（调用方自行决定是否报错）
    await db.books.put({ ...item, info: { ...item.info, ...patch } });
  } catch (e) {
    throw storageError(e, 'updateBookInfo');
  }
}

export async function setBookGroup(bookKey: string, group: string): Promise<void> {
  try {
    await db.books.update(bookKey, { group });
  } catch (e) {
    throw storageError(e, 'setBookGroup');
  }
}

export async function setBookPinned(bookKey: string, pinned: boolean): Promise<void> {
  try {
    await db.books.update(bookKey, { pinned });
  } catch (e) {
    throw storageError(e, 'setBookPinned');
  }
}

// ---------------- 书源（sources 表，IndexedDB 互备存储） ----------------

export async function getAllSources(): Promise<BookSource[]> {
  try {
    const all = await db.sources.toArray();
    return all.sort((a, b) => a.customOrder - b.customOrder);
  } catch (e) {
    throw storageError(e, 'getAllSources');
  }
}

export async function getSource(bookSourceUrl: string): Promise<BookSource | undefined> {
  try {
    return await db.sources.get(bookSourceUrl);
  } catch (e) {
    throw storageError(e, 'getSource');
  }
}

export async function putSource(s: BookSource): Promise<PutResult> {
  try {
    await db.sources.put(s);
    return { ok: true, id: s.bookSourceUrl };
  } catch (e) {
    logger.warn('putSource failed:', e);
    return { ok: false, error: storageError(e, 'putSource') };
  }
}

export async function putSources(
  list: BookSource[],
): Promise<{ added: number; updated: number; failed: AppError[] }> {
  const failed: AppError[] = [];
  let added = 0;
  let updated = 0;
  try {
    await db.transaction('rw', db.sources, async () => {
      for (const s of list) {
        try {
          const existing = await db.sources.get(s.bookSourceUrl);
          if (existing) {
            await db.sources.put(s);
            updated += 1;
          } else {
            await db.sources.put(s);
            added += 1;
          }
        } catch (e) {
          failed.push(storageError(e, `putSources(${s.bookSourceUrl})`));
        }
      }
    });
  } catch (e) {
    // 事务级失败（如打开库失败）：全部记为 failed
    failed.push(storageError(e, 'putSources(tx)'));
  }
  return { added, updated, failed };
}

/** 批量 upsert（bulkPut 单事务；大合集导入专用，避免逐条 get+put 的开销） */
export async function putSourcesBulk(list: BookSource[]): Promise<void> {
  try {
    await db.sources.bulkPut(list);
  } catch (e) {
    throw storageError(e, 'putSourcesBulk');
  }
}

export async function deleteSource(bookSourceUrl: string): Promise<void> {
  try {
    await db.sources.delete(bookSourceUrl);
  } catch (e) {
    throw storageError(e, 'deleteSource');
  }
}

export async function setSourceEnabled(bookSourceUrl: string, enabled: boolean): Promise<void> {
  try {
    await db.sources.update(bookSourceUrl, { enabled });
  } catch (e) {
    throw storageError(e, 'setSourceEnabled');
  }
}

// ---------------- 目录（chapters 表，100 章/片分片存储） ----------------

/** 把按 index 升序的章节切成 100 章/片的 ChapterRow 数组 */
export function buildChapterRows(bookKey: string, chapters: Chapter[]): ChapterRow[] {
  const sorted = [...chapters].sort((a, b) => a.index - b.index);
  const now = new Date().toISOString();
  const rows: ChapterRow[] = [];
  for (let i = 0; i < sorted.length; i += CHAPTERS_PER_CHUNK) {
    const slice = sorted.slice(i, i + CHAPTERS_PER_CHUNK);
    const start = slice[0].index;
    const chunk = Math.floor(start / CHAPTERS_PER_CHUNK);
    rows.push({
      rowKey: chapterRowKey(bookKey, chunk),
      bookKey,
      chunk,
      start,
      chapters: slice,
      updatedAt: now,
    });
  }
  return rows;
}

export async function saveChapters(bookKey: string, chapters: Chapter[]): Promise<void> {
  try {
    const rows = buildChapterRows(bookKey, chapters);
    await db.transaction('rw', db.chapters, async () => {
      // 先删后写：清掉旧分片（目录刷新后分片数可能变少）
      await db.chapters.where('bookKey').equals(bookKey).delete();
      if (rows.length) await db.chapters.bulkPut(rows);
    });
  } catch (e) {
    throw storageError(e, 'saveChapters');
  }
}

export async function loadChapters(bookKey: string): Promise<Chapter[]> {
  try {
    const rows = await db.chapters.where('bookKey').equals(bookKey).toArray();
    const merged: Chapter[] = [];
    for (const row of rows) merged.push(...row.chapters);
    merged.sort((a, b) => a.index - b.index);
    return merged;
  } catch (e) {
    throw storageError(e, 'loadChapters');
  }
}

export async function clearChapters(bookKey: string): Promise<void> {
  try {
    await db.chapters.where('bookKey').equals(bookKey).delete();
  } catch (e) {
    throw storageError(e, 'clearChapters');
  }
}

// ---------------- 正文缓存（cache 表，makeCacheKey 主键） ----------------

export async function saveContent(entry: CachedContent): Promise<void> {
  try {
    await db.cache.put(entry);
  } catch (e) {
    throw storageError(e, 'saveContent');
  }
}

export async function loadContent(
  bookKey: string,
  chapterIndex: number,
): Promise<CachedContent | undefined> {
  try {
    return await db.cache.get(makeCacheKey(bookKey, chapterIndex));
  } catch (e) {
    throw storageError(e, 'loadContent');
  }
}

export async function loadContents(bookKey: string, indexes: number[]): Promise<CachedContent[]> {
  try {
    if (!indexes.length) return [];
    const keys = indexes.map((i) => makeCacheKey(bookKey, i));
    const found = await db.cache.bulkGet(keys);
    return found.filter((c): c is CachedContent => c !== undefined);
  } catch (e) {
    throw storageError(e, 'loadContents');
  }
}

export async function clearBookCache(bookKey: string): Promise<void> {
  try {
    await db.cache.where('bookKey').equals(bookKey).delete();
  } catch (e) {
    throw storageError(e, 'clearBookCache');
  }
}

export async function clearAllCache(): Promise<void> {
  try {
    await db.cache.clear();
  } catch (e) {
    throw storageError(e, 'clearAllCache');
  }
}

// ---------------- 设置（settings 表） ----------------

export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  try {
    const row = await db.settings.get(key);
    return row === undefined ? fallback : (row.value as T);
  } catch (e) {
    logger.warn('getSetting failed, fallback used:', e);
    return fallback; // settings 读失败不阻塞启动，回退默认值
  }
}

export async function setSetting(key: string, value: unknown): Promise<void> {
  try {
    const row: SettingsRow = { key, value };
    await db.settings.put(row);
  } catch (e) {
    throw storageError(e, 'setSetting');
  }
}
