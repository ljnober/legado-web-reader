// ============ 配置类型：书源 / 代理 / 阅读设置（冻结） ============
import type { AppError } from './common';

// ---------------- 书源（兼容 legado 书源 JSON 结构） ----------------

/** 搜索规则（兼容 legado ruleSearch 全字段） */
export interface RuleSearch {
  bookList?: string;
  name?: string;
  author?: string;
  kind?: string;
  wordCount?: string;
  lastChapter?: string;
  intro?: string;
  introTime?: string;
  coverUrl?: string;
  bookUrl?: string;
}

/** 详情规则（兼容 legado ruleBookInfo 全字段） */
export interface RuleBookInfo {
  name?: string;
  author?: string;
  kind?: string;
  wordCount?: string;
  lastChapter?: string;
  intro?: string;
  coverUrl?: string;
  tocUrl?: string;
}

/** 目录规则（兼容 legado ruleToc 全字段） */
export interface RuleToc {
  chapterList?: string;
  chapterName?: string;
  chapterUrl?: string;
  isVip?: string;
  isVolume?: string;
  updateTime?: string;
  nextTocUrl?: string;
}

/** 正文规则（兼容 legado ruleContent 全字段） */
export interface RuleContent {
  content?: string;
  nextContentUrl?: string;
  webJs?: string;
  sourceRegex?: string;
}

export interface BookSourceRule {
  search?: RuleSearch;
  bookInfo?: RuleBookInfo;
  toc?: RuleToc;
  content?: RuleContent;
}

export interface ExploreKinds {
  name?: string;
  url?: string;
}

/** 书源完整结构（兼容 legado；仅保留本系统消费的字段，多余字段原样保留在 extra） */
export interface BookSource {
  /** 主键：源站点主页 URL */
  bookSourceUrl: string;
  bookSourceName: string;
  bookSourceGroup?: string;
  bookSourceComment?: string;
  /** 排序权重，越小越靠前 */
  customOrder: number;
  enabled: boolean;
  enabledExplore?: boolean;
  headerMap?: Record<string, string>;
  loginUrl?: string;
  searchUrl?: string;
  exploreUrl?: string;
  rule?: BookSourceRule;
  /** legado 书源里本系统未使用的字段，原样保存，不丢失 */
  extra?: Record<string, unknown>;
}

export interface SourceImportResult {
  ok: boolean;
  source?: BookSource;
  error?: AppError;
}

// ---------------- 网络代理 ----------------

export type ProxyKind = 'public' | 'custom';

export interface ProxyConfig {
  /** 稳定 id（uuid） */
  id: string;
  kind: ProxyKind;
  /** 模板 URL，必须含 {{url}}（encodeURIComponent）或 {{raw}}（原样）占位符 */
  urlTemplate: string;
  /** 代理访问目标站时附带的请求头 */
  headers?: Record<string, string>;
  enabled: boolean;
  /** 展示名 */
  name: string;
}

/** fetchViaProxy 的尝试过程记录（写回 store，用于 UI 展示“当前使用的代理”） */
export interface ProxyAttempt {
  proxyId: string;
  ok: boolean;
  ms: number;
  error?: string;
}

// ---------------- 阅读设置 ----------------

export type PageMode = 'slide' | 'click' | 'scroll';
export type ThemeMode = 'light' | 'dark' | 'system';

/** 六档阅读主题（阅读页背景与文字色，与 App 主题无关） */
export interface ReaderPalette {
  id: string;
  name: string;
  bg: string;
  text: string;
  dark: boolean;
}

export interface ReadConfig {
  fontSize: number;
  lineHeight: number;
  fontFamily: string;
  pageMode: PageMode;
  /** 阅读页主题色索引，指向 READ_PALETTES */
  palette: number;
  theme: ThemeMode;
  brightness: number;
  /** 阅读菜单自动隐藏毫秒数 */
  menuTimeoutMs: number;
  /** 章节预下载下一章 */
  predownload: boolean;
}

export const DEFAULT_READ_CONFIG: ReadConfig = {
  fontSize: 18,
  lineHeight: 1.8,
  fontFamily: 'system',
  pageMode: 'slide',
  palette: 0,
  theme: 'system',
  brightness: 1,
  menuTimeoutMs: 6000,
  predownload: true,
};

export const READ_PALETTES: ReaderPalette[] = [
  { id: 'white', name: '白', bg: '#FFFFFF', text: '#262626', dark: false },
  { id: 'paper', name: '仿纸', bg: '#F5EFDD', text: '#3B3A36', dark: false },
  { id: 'green', name: '护眼', bg: '#CDE6C7', text: '#2D3A2C', dark: false },
  { id: 'blue', name: '海蓝', bg: '#D6E8F5', text: '#24384A', dark: false },
  { id: 'night', name: '夜间', bg: '#121212', text: '#A6A6A6', dark: true },
  { id: 'black', name: '纯黑', bg: '#000000', text: '#7D7D7D', dark: true },
];

/** 设置表里除阅读配置外的键集合 */
export type SettingKey = 'read' | 'proxy' | 'sources';
