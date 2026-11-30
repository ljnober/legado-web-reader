// ============ bookshelfStore：书架状态 + 进度 + 当前书详情缓存（包 B） ============
// 冻结签名见 src/store/types.ts ShelfState。
// books 全量快照由 hydrate 从 Dexie books 表装载；写动作 = Dexie 先写 + state 就地替换。

import { create } from 'zustand';
import { logger, toAppError } from '@/types';
import type { BookInfo, BookshelfItem, Chapter, ReadingProgress } from '@/types';
import type { ShelfState } from '@/store/types';
import {
  deleteBook,
  getAllBooks,
  loadChapters,
  putBook,
  saveChapters,
  setBookGroup,
  setBookPinned,
  updateBookInfo,
  updateProgress,
} from '@/db/dao';

export const useBookshelfStore = create<ShelfState>()((set, get) => ({
  books: [],
  currentBook: null,
  chapters: [],

  /** App mount 时调一次：装载书架全量 + 排序（置顶优先，加入时间倒序） */
  hydrate: async () => {
    try {
      const all = await getAllBooks();
      set({ books: sortShelf(all) });
      logger.info(`bookshelfStore.hydrate: ${all.length} 本`);
    } catch (e) {
      const err = toAppError(e, 'storage');
      logger.error('bookshelfStore.hydrate failed:', err);
    }
  },

  /** 加书架：书 + 目录（若有）一起入库；已存在则更新 info（幂等） */
  addToShelf: async (info, chapters) => {
    try {
      const existing = get().books.find((b) => b.bookKey === info.bookKey);
      const item: BookshelfItem = existing
        ? { ...existing, info: { ...existing.info, ...info } }
        : {
            bookKey: info.bookKey,
            info,
            progress: null,
            group: '__default',
            addedAt: new Date().toISOString(),
            pinned: false,
          };
      const res = await putBook(item);
      if (!res.ok) {
        logger.error('addToShelf putBook failed:', res.error);
        return false;
      }
      if (chapters && chapters.length > 0) {
        await saveChapters(info.bookKey, chapters);
      }
      set({ books: sortShelf(replaceOrInsert(get().books, item)) });
      return true;
    } catch (e) {
      logger.error('addToShelf failed:', toAppError(e, 'storage'));
      return false;
    }
  },

  /** 移出书架（连同目录分片与正文缓存） */
  removeFromShelf: async (bookKey) => {
    try {
      await deleteBook(bookKey);
    } catch (e) {
      logger.error('removeFromShelf failed:', toAppError(e, 'storage'));
      return;
    }
    set({ books: get().books.filter((b) => b.bookKey !== bookKey) });
  },

  setCurrentBook: (book) => {
    set({ currentBook: book });
  },

  /** 目录缓存 setter（详情页目录预览 / 阅读页 TocDrawer 共享） */
  setChapters: (chapters) => {
    set({ chapters });
  },

  /** 详情页/阅读页挂载时调用：从 Dexie chapters 表跨分片装载目录 */
  loadChaptersForCurrentBook: async (bookKey: string) => {
    try {
      const list = await loadChapters(bookKey);
      set({ chapters: list });
      return list;
    } catch (e) {
      logger.error('loadChaptersForCurrentBook failed:', toAppError(e, 'storage'));
      return [];
    }
  },

  /** 保存进度：Dexie 先写，state 内联替换（冻结动作签名） */
  saveProgress: async (bookKey, progress) => {
    try {
      await updateProgress(bookKey, progress);
    } catch (e) {
      logger.error('saveProgress failed:', toAppError(e, 'storage'));
      return;
    }
    set({
      books: get().books.map((b) =>
        b.bookKey === bookKey ? { ...b, progress } : b,
      ),
    });
  },

  /** 更新书籍元信息（详情页刷新 lastChapter/intro 等后回写） */
  updateBook: async (bookKey, patch) => {
    try {
      await updateBookInfo(bookKey, patch);
    } catch (e) {
      logger.error('updateBook failed:', toAppError(e, 'storage'));
      return;
    }
    set({
      books: get().books.map((b) =>
        b.bookKey === bookKey ? { ...b, info: { ...b.info, ...patch } } : b,
      ),
    });
    const cur = get().currentBook;
    if (cur && cur.bookKey === bookKey) {
      const next: BookInfo = { ...cur, ...patch };
      set({ currentBook: next });
    }
  },

  setGroup: async (bookKey, group) => {
    try {
      await setBookGroup(bookKey, group);
    } catch (e) {
      logger.error('setGroup failed:', toAppError(e, 'storage'));
      return;
    }
    set({
      books: get().books.map((b) => (b.bookKey === bookKey ? { ...b, group } : b)),
    });
  },

  togglePinned: async (bookKey) => {
    const cur = get().books.find((b) => b.bookKey === bookKey);
    if (!cur) return;
    const pinned = !cur.pinned;
    try {
      await setBookPinned(bookKey, pinned);
    } catch (e) {
      logger.error('togglePinned failed:', toAppError(e, 'storage'));
      return;
    }
    set({ books: sortShelf(get().books.map((b) => (b.bookKey === bookKey ? { ...b, pinned } : b))) });
  },

  getBook: (bookKey: string) => get().books.find((b) => b.bookKey === bookKey),
}));

/** 书架排序：置顶优先 → 加入时间倒序 */
function sortShelf(books: BookshelfItem[]): BookshelfItem[] {
  return [...books].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return a.addedAt < b.addedAt ? 1 : a.addedAt > b.addedAt ? -1 : 0;
  });
}

/** 替换或插入（保持 set 内不可变更新风格） */
function replaceOrInsert(books: BookshelfItem[], item: BookshelfItem): BookshelfItem[] {
  const i = books.findIndex((b) => b.bookKey === item.bookKey);
  if (i < 0) return [...books, item];
  const next = [...books];
  next[i] = item;
  return next;
}

// 供 readerStore/searchStore 使用的辅助类型（Chapter/ReadingProgress 重导出，保持模块自洽）
export type { Chapter, ReadingProgress };
