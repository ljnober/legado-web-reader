// ============ 书籍领域模型（冻结） ============
// SearchBook 是搜索/发现结果列表项；BookInfo 是详情页完整信息；
// getBookInfo 的实现负责按 bookUrl 补齐 intro/coverUrl/tocUrl 等字段。

/** 搜索/发现结果条目（列表卡片用，字段可缺省） */
export interface SearchBook {
  /** 稳定 bookKey = `${sourceUrl}::${bookUrl}`（localStorage 键与缓存键统一用它） */
  bookKey: string;
  /** 书源 bookSourceUrl */
  sourceUrl: string;
  /** 书籍详情页/真正的书籍页 URL（ruleBookInfo 相对上下文） */
  bookUrl: string;
  name: string;
  author: string;
  kind: string;
  latestChapter: string;
  intro: string;
  coverUrl: string;
}

/** 书籍详情（bookshelf 常驻副本） */
export interface BookInfo {
  bookKey: string;
  sourceUrl: string;
  bookUrl: string;
  tocUrl: string;
  name: string;
  author: string;
  kind: string;
  coverUrl: string;
  intro: string;
  latestChapter: string;
  /** 目录（章节列表）缓存 */
  chapters?: Chapter[];
}

/** 章节标题 */
export interface Chapter {
  index: number;
  title: string;
  url: string;
  /** 正文与章节标题完全一致时为 true（legado 约定，目录去重与整本下载判断用） */
  isVip?: boolean;
}

/** 书架条目 = 书信息 + 阅读进度 + 分组（this 对象直接持久化到 Dexie books 表） */
export interface BookshelfItem {
  /** 主键，见 makeBookKey */
  bookKey: string;
  /** 详情信息（BookInfo 的完整快照，去除了可选 chapters——目录存 chapters 表） */
  info: Omit<BookInfo, 'chapters'>;
  /** 阅读进度（无进度时为 null） */
  progress: ReadingProgress | null;
  /** 分组名（默认 '__default'） */
  group: string;
  /** 加入书架时间（ISO 8601 UTC） */
  addedAt: string;
  /** 手动置顶 */
  pinned: boolean;
}

export type ReadStatus = 'unread' | 'reading' | 'finished';

export interface ReadingProgress {
  chapterIndex: number;
  chapterTitle: string;
  /** 滚动模式 = 像素偏移；分页模式 = 0..1 页内比例 */
  pos: number;
  /** 0..100 全书百分比 */
  percent: number;
  /** ISO 8601 UTC */
  updatedAt: string;
  status: ReadStatus;
}

/** 章节正文缓存条目（Dexie cache 表） */
export interface CachedContent {
  /** `${bookKey}::${chapterIndex}` */
  cacheKey: string;
  bookKey: string;
  chapterIndex: number;
  title: string;
  content: string;
  /** ISO 8601 UTC */
  cachedAt: string;
}

/** 本地 TXT/EPUB 导入的统一产物：可直接转成 BookshelfItem */
export interface ParsedLocalBook {
  name: string;
  author: string;
  chapters: Chapter[];
  /** 纯文本正文数组，与 chapters 一一对应（本地书全部命中 contentCache） */
  contents: string[];
  coverUrl: string;
  intro: string;
  kind: string;
}

/** 本地书固定源 */
export const LOCAL_SOURCE_URL = 'local://file';

/** `${sourceUrl}::${bookUrl}`（bookUrl 保持原样） */
export function makeBookKey(sourceUrl: string, bookUrl: string): string {
  return `${sourceUrl}::${bookUrl}`;
}

/** 从 bookKey 解析出 sourceUrl / bookUrl */
export function splitBookKey(bookKey: string): { sourceUrl: string; bookUrl: string } {
  const i = bookKey.indexOf('::');
  if (i < 0) return { sourceUrl: '', bookUrl: bookKey };
  return { sourceUrl: bookKey.slice(0, i), bookUrl: bookKey.slice(i + 2) };
}

/** `${bookKey}::${chapterIndex}` */
export function makeCacheKey(bookKey: string, chapterIndex: number): string {
  return `${bookKey}::${chapterIndex}`;
}

/** ParsedLocalBook → BookshelfItem */
export function localBookToShelfItem(p: ParsedLocalBook): BookshelfItem {
  const info: Omit<BookInfo, 'chapters'> = {
    bookKey: makeBookKey(LOCAL_SOURCE_URL, p.name),
    sourceUrl: LOCAL_SOURCE_URL,
    bookUrl: p.name,
    tocUrl: p.name,
    name: p.name,
    author: p.author || '佚名',
    kind: p.kind || '本地',
    coverUrl: p.coverUrl,
    intro: p.intro || `本地书籍，共 ${p.chapters.length} 章`,
    latestChapter: p.chapters.length ? p.chapters[p.chapters.length - 1].title : '',
  };
  return {
    bookKey: info.bookKey,
    info,
    progress: null,
    group: '__default',
    addedAt: new Date().toISOString(),
    pinned: false,
  };
}
