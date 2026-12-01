// ============ 网络层冻结接口 ============
import type { ProxyAttempt, ProxyConfig, AppError } from '@/types';

export interface ProxyFetchOptions extends Omit<RequestInit, 'headers' | 'signal'> {
  headers?: Record<string, string>;
  /** 默认 30000ms */
  timeoutMs?: number;
  /** 请求体（POST 搜索用） */
  body?: string;
  /** 传入则跳过缓存并直连（如书源 JSON 本身）；默认 false */
  noCache?: boolean;
  /** 外部取消信号：搜索中止时立即中断进行中的 fetch */
  signal?: AbortSignal;
}

/** 缓存条目（模块内 Map，仅进程内缓存） */
export interface ResponseCacheEntry {
  /** HTTP 状态码 */
  status: number;
  body: string;
  cachedAt: number;
}

export interface FetchViaProxyResult {
  ok: boolean;
  status: number;
  /** 响应体文本（网络层不做编码转换，上游自己处理） */
  text: string;
  /** 实际使用的代理（ok=false 时为 null） */
  via: ProxyConfig | null;
  /** 逐个代理的尝试记录（fetchViaProxies 用） */
  attempts: ProxyAttempt[];
  error?: AppError;
}

export interface FetchViaProxiesOptions {
  /** 覆盖默认代理链（默认来自 settingsStore.proxyList） */
  proxies?: ProxyConfig[];
  /** 默认 30000ms */
  timeoutMs?: number;
  headers?: Record<string, string>;
  body?: string;
  method?: string;
  /** 整源总截止时间（epoch ms）：多次代理尝试共享这一预算，而非每次重试独立超时 */
  deadlineAt?: number;
  /** 外部取消信号：搜索中止时立即中断进行中的 fetch */
  signal?: AbortSignal;
}

export interface TestProxyResult {
  proxyId: string;
  ok: boolean;
  /** 成功 = HTTP 状态；失败 = 错误描述 */
  detail: string;
  ms: number;
}
