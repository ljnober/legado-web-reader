# legado-web-reader 架构设计文档

> 本文档是三工程师并行开发唯一的信息源。所有跨包调用的类型与函数签名均已**冻结**，改动需主理人批准。
> 配套的冻结代码已逐字节落盘到仓库 `src/` 下；本文 §3 引用路径并给出关键签名，§4 给出三工程师任务包。

## 1. 项目概述

- **目标**：legado（阅读 3.0）Android 阅读器的纯前端网页复刻，托管 GitHub Pages，**无任何后端**。
- **形态**：Vite + TypeScript + React 18 + MUI v5 + Tailwind CSS + zustand + Dexie(IndexedDB) + HashRouter。
- **部署**：`npm run build:gh-pages` 产出 `dist/`（base=/legado-web-reader/），GitHub Actions 自动发布。

### 核心难点

1. **CORS**：纯前端 fetch 第三方书站必受 CORS 限制。所有网络请求必须走可配置代理链（内置公共代理 + 用户自定义模板），失败自动切换下一代理并明确报错。
2. **书源规则引擎**：legado 书源规则混合 JSONPath / CSS / XPath / JSOUP 默认选择器 / JS 子集五种语法，需按上下文自动判别与求值。
3. **阅读排版**：双翻页模式（滑动/点击）+ 滚动模式，需性能良好的分页方案。

## 2. 实现方案

### 2.1 架构模式：四层

```
UI 层（React 组件 + 阅读器）          包 C
    │ 调用
store 层（zustand）                  包 B
    │ 调用
service 层（书源搜索/详情/目录/正文）  包 A
    │ 调用
infra 层（规则引擎 + 代理网络）        包 A
    │ 读写
数据层（Dexie/IndexedDB + localStorage）包 B
```

- **包 A**（engine + net + source）：不 import React / Dexie / zustand 的**静态**引用。唯一例外：`net/http.ts` 需要代理链时用**动态 import()** `@/store/settingsStore`（避免 UI→A→B→A 的静态 import 环），只取数组，不做 UI。
- **包 B**（db + store + import）：不 import 包 A 任何模块。
- **包 C**（UI）：按冻结接口调用 A 与 B。

### 2.2 关键设计决策

| # | 决策 | 理由 |
|---|------|------|
| 1 | 无后端，数据全存浏览器（书架/章节/正文 → IndexedDB；设置/书源 → localStorage） | PRD 纯前端要求 |
| 2 | 书源主存储用 localStorage（`lw:sources` 单 key JSON 数组）；Dexie sources 表做互备（写路径双写，读路径 localStorage 失败回退 IndexedDB） | JSON 大数组在 localStorage 可靠且实现简单；IndexedDB 兜底抗损坏 |
| 3 | 公共代理列表托管在 GitHub 仓库静态 JSON（jsDelivr CDN 拉取），24h 缓存刷新；失败回退内置兜底表 | 无需后端，可持续维护 |
| 4 | 代理/搜索 URL 模板：`{{url}}`=encodeURIComponent、`{{raw}}`=原样、`{{key}}`=搜索词、`{{page}}`=页码 | 与 legado 模板习惯一致 |
| 5 | 阅读排版：scroll 模式 = 普通文档流整章渲染；slide/click 模式 = CSS `columns` 把整章切成横向页 + scroll-snap，JS 只做 scrollTo 页宽整数倍，不做逐字符排版计算 | 性能好，跨浏览器稳定 |
| 6 | TXT 编码探测启发式：BOM → UTF-8 严格解码（fatal，失败即 GBK）→ GBK；字节长度为奇数时优先 GBK | 比 chardet 全量检测轻，覆盖中文场景足够 |
| 7 | JS 规则子集只放行白名单语法（`@js:` 单表达式为主），沙箱内只提供 baseUrl/result/fetch 三个绑定 | 安全：无任意代码、无任意网络 |

### 2.3 核心数据流

```
搜索词 → searchStore.startSearch(keyword)
  → searchBooks(keyword, { sources, onSourceResult, onSourceError, onDone })   [包A]
     并发 p-limit(6)，每源独立 try/catch：
       buildSearchUrl(source, keyword)
       → fetchViaProxies(searchUrl)                                            [包A net]
       → analyzeRule(ruleSearch, { data, baseUrl })                             [包A engine]
       → onSourceResult(source, books) → results 流式上屏
点条目 → getBookInfo(input) → 详情页
       → 加入书架 addToShelf(info, chapters)
阅读页 → openChapter(bookKey, index)
       ├─ loadContent(bookKey, index) 命中缓存 → 直接渲染
       └─ 未命中 → getChapterList(若无) → getContent(bookInfo, chapterUrl)
                 → saveContent → 渲染 → prefetchNext()（predownload 开启时）
滚动/翻页 → 节流 saveProgress(bookKey, {chapterIndex, pos, percent, ...})
```

### 2.4 目录结构（含文件所有权）

```
legado-web-reader/
├─ package.json                     [架构师✅已写]
├─ vite.config.ts                   [架构师✅已写]
├─ tsconfig.json                    [架构师✅已写]
├─ index.html                       [架构师✅已写]
├─ .gitignore                       [架构师✅已写]
├─ .github/workflows/deploy.yml     [架构师✅已写]
├─ docs/architecture.md             [架构师✅本文档]
└─ src/
   ├─ main.tsx                      [架构师✅已写]
   ├─ App.tsx                       [架构师✅骨架已写，包 C 勿改]
   ├─ vite-env.d.ts                 [架构师✅已写]
   ├─ types/                        [架构师✅冻结，全员只读]
   │  ├─ common.ts  book.ts  config.ts  index.ts
   ├─ theme/global.css              [架构师✅已写]
   │
   │  ──────── 包 A（工程师 A 专属）────────
   ├─ net/
   │  ├─ types.ts                   [架构师✅冻结]
   │  ├─ debugFlag.ts               [架构师✅已写]
   │  ├─ http.ts                    ← 实现 fetchViaProxy/fetchViaProxies/testProxy
   │  └─ proxy.ts                   ← 公共代理拉取/模板展开/内置兜底表
   ├─ engine/
   │  ├─ types.ts                   [架构师✅冻结]
   │  ├─ index.ts                   ← analyzeRule 入口/规则探测/URL 绝对化/文本处理
   │  ├─ json.ts                    ← JSONPath（jsonpath-plus）
   │  ├─ dom.ts                     ← parseHTML/parseXml（linkedom）
   │  ├─ css.ts                     ← CSS 选择器 + legado JSOUP 默认选择器简写
   │  ├─ xpath.ts                   ← XPath（linkedom evaluate）
   │  └─ js.ts                      ← JS 规则子集沙箱
   ├─ source/
   │  ├─ types.ts                   [架构师✅冻结]
   │  ├─ search.ts                  ← buildSearchUrl/parseExploreUrl/exploreBooks
   │  ├─ searchManager.ts           ← searchBooks 并发调度
   │  ├─ detail.ts                  ← getBookInfo
   │  ├─ toc.ts                     ← getChapterList（nextTocUrl 翻页）
   │  ├─ content.ts                 ← getContent（nextContentUrl 拼接）
   │  └─ testSource.ts              ← testSource
   │
   │  ──────── 包 B（工程师 B 专属）────────
   ├─ db/
   │  ├─ db.ts                      [架构师✅冻结 schema]
   │  ├─ index.ts                   [架构师✅冻结 DAO 签名]
   │  ├─ dao.ts                     ← DAO 具体实现
   │  └─ sourcesRepo.ts             ← 书源 localStorage 主存储 + IndexedDB 互备
   ├─ store/
   │  ├─ types.ts                   [架构师✅冻结]
   │  ├─ sourceStore.ts   bookshelfStore.ts
   │  ├─ settingsStore.ts readerStore.ts
   │  ├─ searchStore.ts   index.ts
   │  └─ persistedSourceList.ts     ← 持久化书源 JSON 数组编解码与迁移
   ├─ import/
   │  ├─ types.ts                   [架构师✅冻结]
   │  ├─ txt.ts                     ← 编码探测 + 章节正则识别
   │  └─ epub.ts                    ← jszip spine 解析
   │
   │  ──────── 包 C（工程师 C 专属）────────
   ├─ router/index.tsx
   ├─ pages/
   │  ├─ BookshelfPage.tsx  ExplorePage.tsx  ProfilePage.tsx
   │  ├─ SearchPage.tsx     BookDetailPage.tsx
   │  ├─ SourceManagePage.tsx  ProxySettingsPage.tsx
   ├─ reader/
   │  ├─ ReaderPage.tsx  paginate.tsx  ReaderMenu.tsx
   │  ├─ ReaderSettings.tsx  TocDrawer.tsx
   ├─ components/
   │  ├─ MainLayout.tsx  BottomTabBar.tsx  BookCard.tsx
   │  ├─ SearchBar.tsx  EmptyState.tsx  ErrorState.tsx
   │  └─ ImportSourceDialog.tsx
   └─ theme/ThemeRegistry.tsx       ← MUI ThemeProvider + createTheme（深浅跟随系统可手动切换）
```

### 2.5 依赖包列表（package.json 已配置）

| 依赖 | 版本 | 用途 | 所属包 |
|---|---|---|---|
| react / react-dom | ^18.2.0 | UI | C |
| @mui/material + @emotion | ^5.15.x | 组件库 | C |
| react-router-dom | ^6.22.x | HashRouter 路由 | C |
| zustand | ^4.5.x | 全局状态 | B |
| dexie + dexie-react-hooks | ^4.0.x | IndexedDB ORM | B |
| jsonpath-plus | ^9.0.0 | JSONPath 求值 | A |
| linkedom | ^0.18.x | 轻量 DOM/XPath 解析 | A |
| htmlparser2 + css-select + css-what | ^9.1.x | CSS 选择器引擎 | A |
| jszip | ^3.10.x | EPUB 解压 | B |
| vite / typescript / @vitejs/plugin-react / @types/react(-dom) | 5.x / 5.4.x / 4.3.x / 18.x | 工具链 | 骨架 |

---

## 3. 冻结接口契约

> 以下类型与函数签名是**唯一权威版本**，已落盘为实际文件。工程师 import 路径：
> `@/types`（领域模型）、`@/net/types`、`@/engine/types`、`@/db`、`@/db/db`、`@/store/types`、`@/source/types`、`@/import/types`。
> 下文代码块与落盘文件保持一致，便于审阅。

### 3.1 领域模型 `@/types`（src/types/，已落盘）

```typescript
// src/types/common.ts —— 关键导出：
export const APP_NAME: string;            // '阅读 · Web'
export const APP_VERSION: string;         // '0.1.0'
export const LS_PREFIX: string;           // 'lw:'

export interface AppError {
  kind: 'proxy' | 'rule' | 'parse' | 'storage';
  message: string;
  url?: string;
  sourceUrl?: string;
  cause?: unknown;
}
export function mkError(kind: AppError['kind'], message: string, extra?): AppError;
export function toAppError(e: unknown, kind?: AppError['kind']): AppError;
// localStorage 安全读写：lsGet / lsSet / lsGetJSON / lsSetJSON（带 lw: 前缀，隐私模式静默）
// 统一日志：logger.debug/info/warn/error（debug 仅 window.__LW_DEBUG=true 输出）

// src/types/book.ts —— 关键导出：
export interface SearchBook {
  bookKey: string;      // = makeBookKey(sourceUrl, bookUrl) 即 `${sourceUrl}::${bookUrl}`
  sourceUrl: string;
  bookUrl: string;      // 详情页 URL，ruleBookInfo 的相对基准
  name: string; author: string; kind: string; latestChapter: string;
  intro: string; coverUrl: string;
}

export interface BookInfo {
  bookKey: string; sourceUrl: string; bookUrl: string; tocUrl: string;
  name: string; author: string; kind: string; coverUrl: string;
  intro: string; latestChapter: string;
  chapters?: Chapter[];   // 目录缓存（BookshelfItem 里不含此字段）
}

export interface Chapter { index: number; title: string; url: string; isVip?: boolean; }

export interface BookshelfItem {
  bookKey: string;                                   // 主键
  info: Omit<BookInfo, 'chapters'>;
  progress: ReadingProgress | null;
  group: string;                                     // 默认 '__default'
  addedAt: string;                                   // ISO 8601 UTC
  pinned: boolean;
}

export interface ReadingProgress {
  chapterIndex: number; chapterTitle: string;
  pos: number;          // 滚动=像素偏移；分页=0..1 页内比例
  percent: number;      // 0..100 全书百分比
  updatedAt: string;    // ISO 8601 UTC
  status: 'unread' | 'reading' | 'finished';
}

export interface CachedContent {
  cacheKey: string;     // = makeCacheKey(bookKey, chapterIndex)
  bookKey: string; chapterIndex: number; title: string;
  content: string; cachedAt: string;
}

/** TXT/EPUB 导入统一产物，可直接转 BookshelfItem */
export interface ParsedLocalBook {
  name: string; author: string; chapters: Chapter[]; contents: string[];
  coverUrl: string; intro: string; kind: string;
}
export const LOCAL_SOURCE_URL = 'local://file';
export function makeBookKey(sourceUrl: string, bookUrl: string): string;   // `${sourceUrl}::${bookUrl}`
export function splitBookKey(bookKey: string): { sourceUrl: string; bookUrl: string };
export function makeCacheKey(bookKey: string, chapterIndex: number): string;
export function localBookToShelfItem(p: ParsedLocalBook): BookshelfItem;

// src/types/config.ts —— 关键导出：
export interface RuleSearch { bookList?, name?, author?, kind?, wordCount?, lastChapter?, intro?, introTime?, coverUrl?, bookUrl? }
export interface RuleBookInfo { name?, author?, kind?, wordCount?, lastChapter?, intro?, coverUrl?, tocUrl? }
export interface RuleToc { chapterList?, chapterName?, chapterUrl?, isVip?, isVolume?, updateTime?, nextTocUrl? }
export interface RuleContent { content?, nextContentUrl?, webJs?, sourceRegex? }

export interface BookSource {
  bookSourceUrl: string;        // 主键
  bookSourceName: string;
  bookSourceGroup?: string;
  bookSourceComment?: string;
  customOrder: number;          // 越小越靠前
  enabled: boolean;
  enabledExplore?: boolean;
  headerMap?: Record<string, string>;
  loginUrl?: string;
  searchUrl?: string;           // {{key}} / {{page}}；POST 语法："POST <url> <body含{{key}}>"
  exploreUrl?: string;          // 多行 "分类名::url"
  rule?: BookSourceRule;
  extra?: Record<string, unknown>;   // legado 未消费字段原样保存
}

export type ProxyKind = 'public' | 'custom';
export interface ProxyConfig {
  id: string;                   // uuid
  kind: 'public' | 'custom';
  urlTemplate: string;          // 必含 {{url}} 或 {{raw}}
  headers?: Record<string, string>;
  enabled: boolean;
  name: string;
}
export interface ProxyAttempt { proxyId: string; ok: boolean; ms: number; error?: string; }

export type PageMode = 'slide' | 'click' | 'scroll';
export type ThemeMode = 'light' | 'dark' | 'system';
export interface ReadConfig {
  fontSize: number; lineHeight: number; fontFamily: string;
  pageMode: PageMode; palette: number; theme: ThemeMode;
  brightness: number; menuTimeoutMs: number; predownload: boolean;
}
export const DEFAULT_READ_CONFIG: ReadConfig;   // {18, 1.8, 'system', 'slide', 0, 'system', 1, 6000, true}
export interface ReaderPalette { id: string; name: string; bg: string; text: string; dark: boolean; }
export const READ_PALETTES: ReaderPalette[];    // 白/仿纸/护眼/海蓝/夜间/纯黑 六档
```

### 3.2 网络层 `@/net`（包 A 实现范围）

```typescript
// src/net/types.ts（已落盘，冻结）：
export interface ProxyFetchOptions {
  headers?: Record<string, string>;
  timeoutMs?: number;          // 默认 30000
  body?: string;
  noCache?: boolean;           // true 跳过缓存并直连
}
export interface FetchViaProxyResult {
  ok: boolean; status: number; text: string;
  via: ProxyConfig | null;     // 实际使用的代理（失败为 null）
  attempts: ProxyAttempt[];
  error?: AppError;
}
export interface TestProxyResult { proxyId: string; ok: boolean; detail: string; ms: number; }

// src/net/http.ts（包 A 实现）：
export async function fetchViaProxy(
  url: string,
  options?: ProxyFetchOptions,
): Promise<FetchViaProxyResult>;
/** 失败自动按代理链轮换重试；带进程内 Map 缓存（默认 5 分钟 TTL）；noCache=true 直连且不缓存 */
export async function fetchViaProxies(
  url: string,
  options?: FetchViaProxiesOptions,   // { proxies?, timeoutMs?, headers?, body?, method? }
): Promise<FetchViaProxyResult>;
export async function testProxy(proxy: ProxyConfig): Promise<TestProxyResult>;
// + export let lastProxyId: string 供展示“当前使用的代理”（每次成功后更新）

// src/net/proxy.ts（包 A 实现）：
export const DEFAULT_CUSTOM_PROXY_TEMPLATE = 'https://corsproxy.io/?{{url}}';
export const FALLBACK_PUBLIC_PROXIES: { template: string; name: string }[];
export async function loadPublicProxies(): Promise<ProxyConfig[]>;
//   24h 缓存（lsGetJSON('proxiesPublicList')）；失败回退 FALLBACK_PUBLIC_PROXIES
export function expandProxyUrl(proxy: ProxyConfig, targetUrl: string): string;
//   {{url}} → encodeURIComponent(target)；{{raw}} → target 原样；都无 → 拼接 target
```

**失败轮换策略**：按 settingsStore.getProxyChain() 顺序逐个尝试；单个代理超时（AbortController）/非 2xx 即切换下一个；每次尝试写 ProxyAttempt；全部失败返回 `ok:false, error: mkError('proxy', ...)`；`noCache` 时先尝试直连再走代理。

### 3.3 规则引擎 `@/engine`（包 A 实现范围）

```typescript
// src/engine/types.ts（已落盘，冻结，纯类型）：
export type RuleKind = 'json' | 'jsonpath' | 'css' | 'xpath' | 'js' | 'default' | '@css' | 'unknown';
export interface AnalyzeContext {
  data: unknown;                  // JSON 对象/数组 或 HTML 字符串
  baseUrl: string;
  textProcessing?: 'text' | 'all' | 'html';
  forceKind?: RuleKind;
}
export interface AnalyzeResult { value: string; list: string[]; }
export interface BookInfoInput {
  bookUrl: string; sourceUrl: string;
  name?: string; author?: string; coverUrl?: string; intro?: string;
}
export interface JsSandboxContext {
  baseUrl: string;                // legado 语义中的 java.* baseUrl
  result: string;                 // 上一步规则结果（legado 语义中的 result）
  fetch: (url: string) => Promise<string>;   // 白名单网络方法，内部走 fetchViaProxies
}
```

```typescript
// src/engine/index.ts（包 A 实现，入口）：
export async function analyzeRule(rule: string, ctx: AnalyzeContext): Promise<AnalyzeResult>;
// 调度：按前缀 @json:/@css:/@XPath:/@js: 分派；无前缀走 detectRuleKind：
//   data 是对象/数组或 JSON 字符串 → jsonpath；data 是含 '<' 字符串 → css（JSOUP 简写兼容）；否则 jsonpath
// 通用后处理：`字段.属性`（@text/@html/@href/@src）、`##正则##替换`、`#正则#`（纯过滤），在 engine/index.ts 统一处理
export function detectRuleKind(rule: string): RuleKind;
export function jsonPathQuery(obj: unknown, path: string): unknown[];   // jsonpath-plus 包装
export function resolveRelativeUrl(maybe: string, baseUrl: string): string;
// 绝对 URL 原样返回；'//' 开头补 https:；相对路径基于 baseUrl 目录解析
```

**五种规则求值要求**（各子模块导出 `parse(json/css/xpath/js)(rule, ctx)`）：

1. **JSONPath**：jsonpath-plus 包装，`$..name`、`$.data.list[*].title`；数组自动扁平。
2. **CSS 选择器**：css-select 对 linkedom 文档求值；支持 `@text/@html/@htmlOwn/@href/@src/@value` 取值与 `##pattern##replacement` 正则后处理。
3. **XPath**：linkedom 的 XML 文档 + DOMParser 兼容实现求值；支持 `/book/title/text()`。
4. **JSOUP 默认选择器**（legado 无前缀 HTML 规则）：`tag.class#id[attr]`、`:contains(文本)`、`children@`（递归子级）→ 翻译为 css-select 语法再求值；仅覆盖简写子集，不支持 JSOUP 完整 API。
5. **JS 子集**：`@js:` 前缀 + 表达式求值（`new Function('baseUrl','result','java', body)` 白名单绑定 baseUrl/result/fetch）；返回 string 或 string[]。

### 3.4 书源流程 `@/source`（包 A 实现范围）

```typescript
// src/source/types.ts（已落盘，冻结）：
export interface SearchOptions {
  sources?: BookSource[];
  timeoutMs?: number;            // 单源超时，默认 20000
  onSourceResult?: (source: BookSource, books: SearchBook[]) => void;
  onSourceError?: (source: BookSource, error: string) => void;
  signal?: AbortSignal;
}
export interface SearchSummary { keyword: string; books: SearchBook[]; okSources: number; failedSources: number; elapsedMs: number; }

export function searchBooks(keyword: string, opts?: SearchOptions, onDone?: (s: SearchSummary) => void): void;

export function buildSearchUrl(source: BookSource, key: string, page?: number): string;
// "{{key}},{{page}}" 页码段 / "POST <url> <body>" POST 语法 / exploreUrl 多行 "分类名::url" 解析

export function parseExploreUrl(source: BookSource): { name: string; url: string }[];
export function exploreBooks(source: BookSource, exploreUrl: string): Promise<SearchBook[]>;

export async function getBookInfo(input: BookInfoInput): Promise<BookInfo>;
export async function getChapterList(bookInfo: BookInfo): Promise<Chapter[]>;
export async function getContent(bookInfo: BookInfo, chapterUrl: string): Promise<string>;
export async function testSource(source: BookSource): Promise<{ ok: boolean; ms: number; detail: string }>;
```

### 3.5 数据层 `@/db`（包 B 实现范围）

```typescript
// src/db/db.ts（已落盘，冻结 schema）：
export interface ChapterRow {
  rowKey: string;                 // `${bookKey}::${chunk}`，主键
  bookKey: string;
  chunk: number;                  // = Math.floor(startIndex / 100)
  start: number;                  // 该片起始 chapterIndex
  chapters: Chapter[];            // 片内章节，按 index 升序
  updatedAt: string;
}
export interface SettingsRow { key: string; value: unknown; }

export class LegadoDB extends Dexie {
  books!: Table<BookshelfItem, string>;
  sources!: Table<BookSource, string>;
  chapters!: Table<ChapterRow, string>;
  cache!: Table<CachedContent, string>;
  settings!: Table<SettingsRow, string>;
}
db.version(1).stores({
  books:    'bookKey, group, pinned, addedAt',   // Dexie 仅一级属性索引；书名过滤在 UI 层内存做
  sources:  'bookSourceUrl, enabled, customOrder',
  chapters: 'rowKey, bookKey, chunk',
  cache:    'cacheKey, bookKey, chapterIndex',
  settings: 'key',
});
export const CHAPTERS_PER_CHUNK = 100;
export function chapterRowKey(bookKey: string, chunk: number): string;

// src/db/index.ts（已落盘，冻结 DAO 签名，实现写在 dao.ts）：
getAllBooks(): Promise<BookshelfItem[]>
getBook(bookKey): Promise<BookshelfItem | undefined>
putBook(item): Promise<PutResult>
deleteBook(bookKey): Promise<void>
updateProgress(bookKey, progress: ReadingProgress): Promise<void>
updateBookInfo(bookKey, patch: Partial<BookshelfItem['info']>): Promise<void>
setBookGroup(bookKey, group): Promise<void>
setBookPinned(bookKey, pinned): Promise<void>
getAllSources(): Promise<BookSource[]>
getSource(bookSourceUrl): Promise<BookSource | undefined>
putSource(s): Promise<PutResult>
putSources(list): Promise<{ added: number; updated: number; failed: AppError[] }>
deleteSource(bookSourceUrl): Promise<void>
setSourceEnabled(bookSourceUrl, enabled): Promise<void>
saveChapters(bookKey, chapters): Promise<void>
loadChapters(bookKey): Promise<Chapter[]>            // 跨分片合并按 index 排序
clearChapters(bookKey): Promise<void>
saveContent(entry: CachedContent): Promise<void>
loadContent(bookKey, chapterIndex): Promise<CachedContent | undefined>
loadContents(bookKey, indexes): Promise<CachedContent[]>
clearBookCache(bookKey): Promise<void>
clearAllCache(): Promise<void>
getSetting<T>(key, fallback: T): Promise<T>
setSetting(key, value): Promise<void>
```

### 3.6 状态层 `@/store`（包 B 实现范围）

```typescript
// src/store/types.ts（已落盘，冻结）：
export interface SourceState { ... }      // 完整签名见落盘文件
export interface ShelfState { ... }
export interface SettingsState { ... }
export interface ReaderState { ... }
export interface SearchState { ... }
// 实现文件：sourceStore.ts / bookshelfStore.ts / settingsStore.ts / readerStore.ts / searchStore.ts
// 每个 store = create<State & Actions>()(...)，实现文件里 import type 对应 XxxState
```

**Store 职责约束**：sourceStore 持久化书源到 localStorage（`lw:sources`），启动时 hydrate；settingsStore 持久化 read config / proxyList / customProxyTemplate（`lw:read`、`lw:proxyList`、`lw:customProxyTemplate`）；readerStore.openChapter 先查 `@/db` 缓存，未命中再调包 A `@/source.getContent`，成功后 saveContent + prefetchNext；searchStore.startSearch 直接调包 A `searchBooks`（用 onSourceResult 流式填充 results）。

### 3.7 本地导入 `@/import`（包 B 实现范围）

```typescript
// src/import/types.ts（已落盘，冻结）：
export interface ParseTxtResult { book?: ParsedLocalBook; error?: AppError; }
export interface ParseEpubResult { book?: ParsedLocalBook; error?: AppError; }
export function parseTxt(file: File): Promise<ParseTxtResult>;
export function parseEpub(file: File): Promise<ParseEpubResult>;
```

**实现要求**：

- **TXT**：chardet 启发式编码探测（BOM → UTF-8 严格解码 → GBK）；章节正则库（`第[一二三...]+[章卷节回]、Chapter N、(1)  空行前后夹标题`），命中最长连续片段作为目录；无命中则整体作为单章。
- **EPUB**：jszip 读 container.xml → OPF → spine 顺序提取 XHTML 文本，按 spine 项分章；title 从 TOC 或文件名提取。

### 3.8 UI 层 `@/pages`、`@/reader`、`@/components`（包 C 实现范围）

```typescript
// 路由表（src/App.tsx 已冻结）：
/ → /shelf; /shelf /explore /profile /search /detail/:bookKey /sources /proxies 走 MainLayout（含底部 TabBar）；
/read/:bookKey 独立全屏；未知路径重定向 /shelf。
// 页面组件均 default export 无 props 组件。
```

| 页面 | 关键冻结接口调用 |
|---|---|
| BookshelfPage | bookshelfStore.books / removeFromShelf / saveProgress 显示；MUI ImageList 网格+列表切换（viewMode 本地 state） |
| ExplorePage | sourceStore.sources(enabledExplore) / parseExploreUrl / exploreBooks |
| SearchPage | searchStore.startSearch / stopSearch / clearResults（实现走包 A searchBooks onSourceResult 流式上屏） |
| ProfilePage | settingsStore.read（主题手动切换）/ bookshelfStore.hydrate / 导入本地书入口（parseTxt/parseEpub） |
| BookDetailPage | getBookInfo / getChapterList / addToShelf / saveChapters |
| ReaderPage | readerStore.openChapter/nextChapter/prevChapter / saveProgress / READ_PALETTES |
| SourceManagePage | sourceStore.importFromUrl/Text/File/toggleEnabled/removeSource |
| ProxySettingsPage | settingsStore.proxyList / settingsStore.getProxyChain / net/http.testProxy |

**阅读器布局与交互**（MUI Drawer/Snackbar/Slider/Switch/SegmentedButtons 搭建，Tailwind 微调布局）：

- **排版**：scroll = 普通文档流整章渲染；slide/click = CSS `columns` + scroll-snap + JS scrollTo(pageWidth × n) 粘性分页。
- **菜单**：点阅读区中央区域（22%–78% 宽、25%–75% 高）toggle menu；左右边缘带 → prev/next；中间条 = 上一章/目录/下一章；底部 = 进度 Slider + 预下载开关 + 字号/行距/字体/palette/亮度；settingsVisible/tocVisible 由 readerStore 布尔驱动。
- **进度记忆**：onScroll 节流 1s saveProgress；退出阅读页 resetReader。
- **主题**：ThemeProvider + createTheme（深浅跟随系统可手动切换，prefers-color-scheme 监听）。

### 3.9 共享知识（跨文件约定）

- **导入别名**：`@` = `src/`（vite.config.ts `resolve.alias` + tsconfig `paths`）。
- **错误约定**：所有层抛/返回 `AppError{kind, message, url?, sourceUrl?, cause?}`；调用方用 `toAppError(e)` 规整 unknown。
- **日志**：`logger.*`；debug 级别仅 `window.__LW_DEBUG = true` 时输出；禁 alert/confirm。
- **localStorage**：键统一 `lw:` 前缀，全部经 `@/types/common` 的 lsGet/lsSet/lsGetJSON/lsSetJSON 读写（隐私模式静默失败）。
- **日期**：一律 ISO 8601 UTC（`new Date().toISOString()`）。
- **MUI+Tailwind 规则**：MUI 组件为主做外观，Tailwind 做布局微调（间距/居中/max-width）；禁止 Tailwind 类里重复定义 MUI 组件外观（圆角/阴影/配色）。
- **fetch 必须走 fetchViaProxies**，组件/store 禁止裸 fetch 第三方站。
- **共享骨架文件**（package.json/vite.config/tsconfig/index.html/main.tsx/App.tsx/types/部署 workflow）已由架构师写好，工程师**只读**。

---

## 4. 任务分解（三工程师并行包）

### 4.1 包 A · 核心引擎与网络（工程师 A）

**目标**：规则引擎五求值器 + 代理轮换网络层 + 书源完整流程（搜索/详情/目录/正文/发现/测速），零 UI、零 React。
**文件清单（工程师 A 只允许写这些文件）**：
`src/net/http.ts`、`src/net/proxy.ts`、`src/engine/index.ts`、`src/engine/json.ts`、`src/engine/dom.ts`、`src/engine/css.ts`、`src/engine/xpath.ts`、`src/engine/js.ts`、`src/source/search.ts`、`src/source/searchManager.ts`、`src/source/detail.ts`、`src/source/toc.ts`、`src/source/content.ts`、`src/source/testSource.ts`
**依赖**：无（仅依赖冻结类型 `@/types`、`@/net/types`、`@/engine/types`、`@/source/types`）。与包 B 并行，接口冻结后无冲突。
**实现要点**：
1. net：代理链组装（动态 import settingsStore）+ Map 缓存 + 轮换重试 + testProxy；
2. engine：`analyzeRule` 分派到 json/css/xpath/js 四子模块 + JSOUP 简写兼容层；URL 绝对化 + `##`/replace 后处理；
3. source：buildSearchUrl（{{key}}/{{page}}/POST 语法）、并发调度（p-limit 6，AbortController）；
4. detail/toc/content：目录/正文翻页（nextTocUrl 50 页、nextContentUrl 5 页上限）；
5. 全部错误包成 AppError 上抛。

**验收标准**：
- `tsc` 零错误；提供 2 个真实书源 JSON 样例（自备）下搜索→详情→目录→正文全链路连通（有代理连通性时）；
- `analyzeRule` 对 JSONPath/CSS/XPath/JSOUP 简写/JS 子集五种规则各 1 个用例通过；
- 无 React/Dexie 静态 import（grep 校验）；
- `searchBooks` 在 2 源失败时不影响其他源上屏（并发容错）。

### 4.2 包 B · 数据层与本地导入（工程师 B）

**目标**：Dexie DAO 实现 + 5 个 zustand store 实现 + TXT/EPUB 导入。
**文件清单（工程师 B 只允许写这些文件）**：
`src/db/dao.ts`、`src/db/sourcesRepo.ts`、`src/store/sourceStore.ts`、`src/store/bookshelfStore.ts`、`src/store/settingsStore.ts`、`src/store/readerStore.ts`、`src/store/searchStore.ts`、`src/store/index.ts`、`src/store/persistedSourceList.ts`、`src/import/txt.ts`、`src/import/epub.ts`
**依赖**：无（仅依赖冻结类型；store 实现里 import 包 A 的 `@/source/types` 冻结签名按接口调用）。与包 A 并行，无文件交叉。
**实现要点**：
1. dao.ts：五表 CRUD（chapters 分片 100 章/片，先删后写；cache 表用 makeCacheKey 主键）；
2. sourcesRepo.ts：书源 localStorage 主存储 + Dexie sources 表互备（写双写、读回退）；
3. sourceStore：importFromUrl（fetchViaProxies(noCache) 拉书源 JSON，单或数组；失败列表返回）、importFromText（JSON.parse 单对象/数组/多对象拼接 JSON fix）、importFromFile、toggleEnabled、removeSource、reorder、persist/hydrate；
4. bookshelfStore.hydrate 挂载时 getAllBooks；addToShelf 需同步 saveChapters；saveProgress 同时更新 Dexie 与 state.books 中对应条目；当前书 currentBook+chapters 缓存详情页目录；
5. settingsStore：proxyList 组装内置 + custom；getProxyChain() 返回 enabled 项数组（按 customOrder？按内置在前自定义在后）；read config 全字段 Setter；
6. readerStore.openChapter：db.loadContent 命中 → 直接 set；未命中 → source.getContent（bookInfo 来自 bookshelfStore.currentBook）→ saveContent → prefetchNext（read.predownload）；
7. import/txt.ts：编码探测（BOM/UTF-8/GBK 启发式）+ 章节正则识别；import/epub.ts：jszip container.xml→OPF→spine 顺序；
8. 所有 db 操作失败返回 PutResult.ok=false 或抛 AppError('storage')。

**验收标准**：
- `tsc` 零错误；Dexie 五表 schema 与冻结文件一致；
- store 五个 hook 名称/签名与 `src/store/types.ts` 完全一致；
- putBook→getBook→deleteBook 数据（书架）往返一致；
- parseTxt 对 UTF-8/GBK 文件章节识别正确（测试文件自备）；parseEpub 对标准 EPUB3（自备样例）章节顺序正确；
- 不 import 包 A 任何模块（grep 校验）。

### 4.3 包 C · UI 层（工程师 C）

**目标**：底部 Tab 三栏应用壳（书架/发现/我的）+ 9 个页面 + 阅读器（双模式排版 + 菜单 + 设置 + 目录抽屉）+ 主题。
**文件清单（工程师 C 只允许写这些文件）**：
`src/router/index.tsx`、`src/pages/BookshelfPage.tsx`、`src/pages/ExplorePage.tsx`、`src/pages/ProfilePage.tsx`、`src/pages/SearchPage.tsx`、`src/pages/BookDetailPage.tsx`、`src/pages/SourceManagePage.tsx`、`src/pages/ProxySettingsPage.tsx`、`src/reader/ReaderPage.tsx`、`src/reader/paginate.tsx`、`src/reader/ReaderMenu.tsx`、`src/reader/ReaderSettings.tsx`、`src/reader/TocDrawer.tsx`、`src/components/MainLayout.tsx`、`src/components/BottomTabBar.tsx`、`src/components/BookCard.tsx`、`src/components/SearchBar.tsx`、`src/components/EmptyState.tsx`、`src/components/ErrorState.tsx`、`src/components/ImportSourceDialog.tsx`、`src/theme/ThemeRegistry.tsx`
**依赖**：A/B 的冻结接口签名（**现在即可同步开发**，联调要等 A/B 提交）。A/B 接口冻结后 C 可按签名写调用代码，开发期用轻量 mock 或直接联调。
**实现要点**：
1. ThemeRegistry：MUI createTheme（深浅跟随系统 + 手动切换，Tailwind v4 `@theme` 变量对接）；
2. MainLayout + BottomTabBar（书架/发现/我的三个 NavLink，active 高亮色）+ Outlet；
3. 书架页：网格/列表双视图 + 分组过滤 + 关键词过滤 + 置顶/删除/分组（MUI Menu 长按/右键菜单）；
4. 发现页：启探索用的源（enabledExplore）分类列表 → 点分类 exploreBooks 列表页；启用的源为空时显示引导去 /sources 导入书源；5. 搜索页：搜索框 + 多源并发进度（searching 列表 + done/total）+ 结果列表（SearchBook 卡片 → /detail/:bookKey）；stopSearch 中止；
6. 详情页：getBookInfo（路由参数 bookKey）→ 封面/作者/简介/最新章节 + 加书架按钮 + 目录预览 + 阅读按钮（跳 /read/:bookKey）；本地书（sourceUrl='local://file'）直接显示 chapters；
7. 我的页：阅读设置入口 / 源管理 / 代理设置 / 版本号（APP_VERSION）+ 导入本地书入口（file input → parseTxt/parseEpub → addToShelf + saveChapters + saveContent 逐章写入 cache 表）；
8. 阅读器：scroll/slide/click 三模式（slide/click 用 CSS columns + scroll-snap，排版方案已冻结），菜单/设置/目录抽屉、亮度 overlay、进度保存与恢复、字号/行距/字体/palette 设置即时生效；点阅读区中央 toggle 菜单；
9. 源管理页：导入对话框（URL/文本/文件三 Tab）+ 列表（启停 Switch、删除、分组显示、测速按钮→testSource）；
10. 代理页：proxyList 列表 + testProxy 逐行测试按钮 + 自定义模板输入 + 恢复默认。

**验收标准**：
- `tsc` 零错误；`npm run dev` 可运行，无运行时报错（A/B 未交付前 UI 需容错：store 默认值安全、optional chaining）；
- 底部 Tab 三栏导航顺畅，阅读页独立全屏路由、点中央呼出菜单、菜单 6s 无操作自动隐藏；
- 阅读器三模式切换无布局异常；字号/行距/字体/palette/亮度即时生效；
- 载入书架/搜索页在无数据/无源/无代理失败时均有正确空态/错误态（ErrorState/EmptyState 组件）。


---

## 5. 类图与调用序列

- 类图：`docs/class-diagram.mermaid`
- 调用序列（多源并发搜索 / 详情→加书架→阅读进度记忆 / 本地导入）：`docs/sequence-diagram.mermaid`

## 6. 共享骨架文件清单（架构师已落盘，全员只读）

`package.json`、`vite.config.ts`、`tsconfig.json`、`index.html`、`.gitignore`、`.github/workflows/deploy.yml`、`src/main.tsx`、`src/App.tsx`、`src/vite-env.d.ts`、`src/types/*`、`src/net/types.ts`、`src/engine/types.ts`、`src/source/types.ts`、`src/net/debugFlag.ts`、`src/db/db.ts`、`src/db/index.ts`、`src/store/types.ts`、`src/import/types.ts`、`src/theme/global.css`。

> **类型检查约定**：当前 `npx tsc --noEmit` 恰好有 9 个 TS2307 错误（App.tsx 引用的 MainLayout + 7 个页面 + ReaderPage，均属包 C 待实现文件）。包 A/B 验收时使用 `npx tsc --noEmit 2>&1 | grep -v TS2307` 应为空输出；包 C 交付后 `npx tsc --noEmit` 应完全为零错误。

## 7. P2 接口预留说明

本期不实现：替换净化（BookRule.replaceRegex）、WebDAV、朗读（TTS）、换源、PWA。预留点：`BookSource.extra` 原样保留未消费字段；`ReadConfig` 可扩展；`AppError.kind` 枚举稳定。
