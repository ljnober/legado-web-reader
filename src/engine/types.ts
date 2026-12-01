// ============ 规则引擎冻结接口（纯类型，无实现桩） ============
// 实现入口在 src/engine/index.ts（包 A）：analyzeRule / detectRuleKind /
// jsonPathQuery / resolveRelativeUrl 均由包 A 按本文档 §3.3 实现并导出。
import type { AppError } from '@/types';

export type RuleKind =
  | 'json'
  | 'jsonpath'
  | 'css'
  | 'xpath'
  | 'js'
  | 'default'
  | '@css'
  | 'unknown';

/** 规则解析上下文 */
export interface AnalyzeContext {
  /** 待解析数据：JSON 对象/数组 或 HTML/字符串 */
  data: unknown;
  /** 结果相对 URL 的基准地址 */
  baseUrl: string;
  /** 结果字符串后处理：'text' 去标签取正文 | 'all' 保留全部 | 'html' 保留 innerHTML */
  textProcessing?: 'text' | 'all' | 'html';
  /** 上下文类型提示；不传则按 data 自动探测 */
  forceKind?: RuleKind;
}

/** analyzeRule 结果：value 供单值字段（书名/封面等），list 供列表字段（搜索/目录） */
export interface AnalyzeResult {
  value: string;
  list: string[];
}

/** getBookInfo 输入：搜索结果条目或目录页已知信息 */
export interface BookInfoInput {
  bookUrl: string;
  sourceUrl: string;
  name?: string;
  author?: string;
  coverUrl?: string;
  intro?: string;
}

/** JS 规则子集沙箱上下文（engine/js.ts 提供的绑定） */
export interface JsSandboxContext {
  baseUrl: string;
  /** 上一步规则结果（legado 语义中的 result） */
  result: string;
  /** 搜索关键字（@js: searchUrl 里的 key 变量） */
  key?: string;
  /** 搜索页码（@js: searchUrl 里的 page 变量） */
  page?: number;
  /** 白名单网络方法：内部走 fetchViaProxies */
  fetch: (url: string) => Promise<string>;
}

/** 规则求值失败时的统一错误（供 source 流程包成 AppError(kind='rule')） */
export type RuleError = AppError;
