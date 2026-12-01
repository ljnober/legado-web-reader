// ============ zustand store 状态/动作完整签名（冻结） ============
import type {
  BookshelfItem,
  BookSource,
  BookInfo,
  Chapter,
  ProxyConfig,
  ReadConfig,
  SearchBook,
  ReadingProgress,
  SourceImportResult,
  ParsedLocalBook,
} from '@/types';

// ---------------- sourceStore ----------------

export interface SourceState {
  sources: BookSource[];
  /** 导入进行中 */
  importing: boolean;
  lastImportResult: {
    added: number;
    updated: number;
    failed: number;
    /** 解码层统计：原始/有效/去重/去空，供 UI 如实展示 */
    raw?: number;
    valid?: number;
    duplicates?: number;
    invalid?: number;
  } | null;
  /** 从 localStorage 恢复（App 启动时调一次） */
  hydrate: () => void;
  /** 持久化到 localStorage 并写入 state */
  persist: () => void;
  importFromUrl: (url: string) => Promise<SourceImportResult[]>;
  /** 文本导入：等待 hydrate 完成（避免内存未就绪时丢弃 IDB 旧源）→ Promise */
  importFromText: (text: string) => Promise<SourceImportResult[]>;
  importFromFile: (file: File) => Promise<SourceImportResult[]>;
  toggleEnabled: (bookSourceUrl: string, enabled: boolean) => void;
  /** 删除：等待 hydrate 完成 → Promise */
  removeSource: (bookSourceUrl: string) => Promise<void>;
  reorder: (from: number, to: number) => void;
  getEnabledSources: () => BookSource[];
  getSource: (bookSourceUrl: string) => BookSource | undefined;
}

// ---------------- bookshelfStore ----------------

export interface ShelfState {
  books: BookshelfItem[];
  /** 当前打开书籍的详情（详情页/阅读页共享） */
  currentBook: BookInfo | null;
  /** 当前书的章节目录（从 db 加载后填充） */
  chapters: Chapter[];
  hydrate: () => Promise<void>;
  addToShelf: (info: Omit<BookInfo, 'chapters'>, chapters?: Chapter[]) => Promise<boolean>;
  removeFromShelf: (bookKey: string) => Promise<void>;
  setCurrentBook: (book: BookInfo | null) => void;
  setChapters: (chapters: Chapter[]) => void;
  /** 保存阅读进度（阅读页每次章节切换/滚动停止时调用） */
  saveProgress: (bookKey: string, progress: ReadingProgress) => Promise<void>;
  updateBook: (bookKey: string, patch: Partial<Omit<BookInfo, 'chapters'>>) => Promise<void>;
  setGroup: (bookKey: string, group: string) => Promise<void>;
  togglePinned: (bookKey: string) => Promise<void>;
}

// ---------------- settingsStore ----------------

export interface SettingsState {
  /** 阅读设置 */
  read: ReadConfig;
  /** 代理链（含内置公共 + 用户自定义，enabled 标记启用） */
  proxyList: ProxyConfig[];
  /** 正在编辑的自定义代理模板（默认 DEFAULT_CUSTOM_PROXY_TEMPLATE） */
  customProxyTemplate: string;
  setRead: (patch: Partial<ReadConfig>) => void;
  resetRead: () => void;
  setProxyList: (list: ProxyConfig[]) => void;
  setCustomProxyTemplate: (tpl: string) => void;
  /** 组装当前代理链（内置 enabled + 由 template 展开的 custom） */
  getProxyChain: () => ProxyConfig[];
  resetProxies: () => void;
}

// ---------------- readerStore ----------------

export interface ReaderState {
  /** 阅读页当前章的正文 */
  content: string;
  /** 加载中 / 出错 */
  loading: boolean;
  error: string | null;
  /** 当前章索引（相对全书） */
  chapterIndex: number;
  /** 章节总数 */
  totalChapters: number;
  /** 阅读菜单显隐 */
  menuVisible: boolean;
  /** 设置面板显隐 */
  settingsVisible: boolean;
  /** 目录抽屉显隐 */
  tocVisible: boolean;
  /** 亮度覆盖层透明度（0~1，值越大越暗） */
  dimOpacity: number;
  /** 阅读页最近一次 fetch 使用的代理（连通性展示） */
  currentProxyName: string;
  /** 打开指定章节：先查缓存，未命中则 getContent + saveContent */
  openChapter: (bookKey: string, index: number) => Promise<void>;
  /** 下一章 / 上一章 */
  nextChapter: () => Promise<void>;
  prevChapter: () => Promise<void>;
  /** 预下载下一章（silent，失败不影响 UI） */
  prefetchNext: () => Promise<void>;
  setMenuVisible: (v: boolean) => void;
  setSettingsVisible: (v: boolean) => void;
  setTocVisible: (v: boolean) => void;
  /** 滚动模式回调：记录位置 + 保存进度（节流后） */
  onScroll: (pos: number) => void;
  /** 退出阅读页时清空临时状态 */
  resetReader: () => void;
}

// ---------------- searchStore（P0 多源并发搜索页状态） ----------------

export interface SearchState {
  keyword: string;
  results: SearchBook[];
  /** 正在搜索的源名列表（进度条用） */
  searching: string[];
  /** 已完成的源数 / 总源数 */
  done: number;
  total: number;
  abort: (() => void) | null;
  startSearch: (keyword: string) => Promise<void>;
  stopSearch: () => void;
  clearResults: () => void;
}
