// ============ 代理轮换网络层：fetchViaProxy / fetchViaProxies / testProxy ============
// 纯前端 CORS 对抗核心：默认直连（manywall 书源公开 API 均带 CORS 头），
// 失败后按代理链轮换；进程内 Map 缓存 5 分钟 TTL；noCache 直连不缓存。
import { DEBUG_NET } from '@/net/debugFlag';
import {
  expandProxyUrl,
  loadPublicProxies,
  mkProxyError,
  isCircuitOpen,
  markProxySuccess,
  markProxyFailure,
} from '@/net/proxy';
import type {
  ExtensionProbeResult,
  FetchViaProxyResult,
  FetchViaProxiesOptions,
  ProxyFetchOptions,
  TestProxyResult,
} from '@/net/types';
import { logger, mkError, toAppError } from '@/types';
import type { AppError, ProxyAttempt, ProxyConfig } from '@/types';

/** 动态引用 settingsStore 的最小类型形状（与 loadProxyChain 内同款，避免静态依赖包 B） */
type SettingsStoreLike = {
  useSettingsStore?: {
    getState?: () => { fetchMode?: 'auto' | 'direct' | 'proxy' };
  };
};

/** 进程内响应缓存 TTL（毫秒）：5 分钟 */
const CACHE_TTL_MS = 5 * 60 * 1000;
/** 单次尝试默认超时（毫秒） */
const DEFAULT_TIMEOUT_MS = 30000;
/** 直连尝试固定 id（记录进 attempts，便于 UI 区分） */
const DIRECT_PROXY_ID = 'direct';
/** 直连尝试展示名 */
const DIRECT_PROXY_NAME = '直连';
/** 扩展豁免探测：请求 URL（baidu.com 不带 ACAO 头，cors 模式能成功即说明豁免生效） */
const PROBE_URL = 'https://www.baidu.com/';
/** 扩展豁免探测：超时（毫秒） */
const PROBE_TIMEOUT_MS = 5000;

/** 进程内响应缓存：url+method+body 摘要 → 条目 */
const responseCache = new Map<string, { status: number; body: string; cachedAt: number }>();

/** 最近一次成功请求实际使用的代理（UI 展示「当前使用的代理」） */
export let lastProxyId = DIRECT_PROXY_ID;

/** 代理链拉取状态：一次进程只拉一次（后续命中 settingsStore 状态） */
let proxyChainLoaded = false;
/** 进程内代理链缓存（loadProxyChain 失败时为 null → 回退 loadPublicProxies） */
let cachedChain: ProxyConfig[] | null = null;
/** 扩展豁免探测缓存：成功结果缓存整个会话；失败缓存 60s 后允许重探 */
const PROBE_FAIL_RETRY_MS = 60 * 1000;
let probeCache: ExtensionProbeResult | null = null;
let probeInFlight: Promise<ExtensionProbeResult> | null = null;

/** 读取当前 fetchMode（store 不可用时按 'auto'；沿用动态 import 模式避免静态依赖包 B） */
async function readFetchMode(): Promise<'auto' | 'direct' | 'proxy'> {
  try {
    const mod = (await import('@/store/settingsStore')) as SettingsStoreLike;
    const mode = mod.useSettingsStore?.getState?.().fetchMode;
    return mode === 'direct' || mode === 'proxy' || mode === 'auto' ? mode : 'auto';
  } catch {
    return 'auto';
  }
}

/**
 * 探测浏览器扩展 CORS 豁免（如 Allow CORS）是否生效。
 * 原理：baidu.com 不返回 ACAO 头，cors 模式下若能成功取回响应，说明请求未被 CORS 拦截 → 豁免已生效。
 * 结果缓存：成功整个会话复用；失败 60s 后允许重探；并发调用共享同一 in-flight Promise。
 */
export async function probeExtensionSupport(force = false): Promise<ExtensionProbeResult> {
  if (!force) {
    const cached = probeCache;
    if (cached) {
      const valid =
        cached.supported || Date.now() - cached.checkedAt < PROBE_FAIL_RETRY_MS;
      if (valid) return cached;
    }
    if (probeInFlight) return probeInFlight;
  } else {
    probeCache = null;
  }

  const run = async (): Promise<ExtensionProbeResult> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
    try {
      const res = await fetch(PROBE_URL, {
        method: 'HEAD',
        mode: 'cors',
        cache: 'no-store',
        signal: controller.signal,
      });
      // 拿到 HTTP 状态即说明响应已过 CORS 检查（无论状态码是多少）
      const ok = typeof res.status === 'number' && res.status > 0;
      const result: ExtensionProbeResult = ok
        ? {
            supported: true,
            checkedAt: Date.now(),
            detail: '检测到 CORS 豁免（直连可用）',
          }
        : {
            supported: false,
            checkedAt: Date.now(),
            detail: '直连被 CORS 拦截，需安装 Allow CORS 类扩展',
          };
      probeCache = result;
      return result;
    } catch (e) {
      // TypeError=被 CORS 拦截；AbortError=5s 超时；其余=网络异常 —— 均视为未豁免
      const reason = e instanceof Error ? e.name : String(e);
      const result: ExtensionProbeResult = {
        supported: false,
        checkedAt: Date.now(),
        detail: `直连被 CORS 拦截，需安装 Allow CORS 类扩展（原因：${reason || '未知'}）`,
      };
      probeCache = result;
      return result;
    } finally {
      clearTimeout(timer);
      probeInFlight = null;
    }
  };

  probeInFlight = run();
  return probeInFlight;
}

/** 网络层调试日志：DEBUG_NET 常量开启或 Vite dev 模式输出 */
function netDebug(...args: unknown[]): void {
  if (DEBUG_NET || import.meta.env?.DEV) logger.debug(...args);
}

/** 缓存键：method + url + body */
function cacheKeyOf(url: string, method: string, body?: string): string {
  return `${method} ${url} ${body || ''}`;
}

/** 带超时的原生 fetch（AbortController）；返回文本响应 */
async function rawFetchText(
  url: string,
  method: string,
  headers: Record<string, string> | undefined,
  body: string | undefined,
  timeoutMs: number,
): Promise<{ status: number; text: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const init: RequestInit = { method, headers, signal: controller.signal, redirect: 'follow' };
    if (body !== undefined && method.toUpperCase() !== 'GET') init.body = body;
    const res = await fetch(url, init);
    const text = await res.text();
    return { status: res.status, text };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 单代理（或直连）请求；任何失败都转成结构化 Attempt，不抛异常。
 * ok:true 表示 2xx（3xx 已被 fetch follow 消化）。
 */
async function attemptOnce(
  targetUrl: string,
  proxy: ProxyConfig | null,
  method: string,
  headers: Record<string, string> | undefined,
  body: string | undefined,
  timeoutMs: number,
): Promise<{ attempt: ProxyAttempt; status: number; text: string }> {
  const url = proxy ? expandProxyUrl(proxy, targetUrl) : targetUrl;
  const startedAt = Date.now();
  try {
    const { status, text } = await rawFetchText(url, method, headers, body, timeoutMs);
    const ms = Date.now() - startedAt;
    if (status >= 200 && status < 300) {
      markProxySuccess(proxy?.id || DIRECT_PROXY_ID);
      return { attempt: { proxyId: proxy?.id || DIRECT_PROXY_ID, ok: true, ms }, status, text };
    }
    markProxyFailure(proxy?.id || DIRECT_PROXY_ID);
    return {
      attempt: { proxyId: proxy?.id || DIRECT_PROXY_ID, ok: false, ms, error: `HTTP ${status}` },
      status,
      text: '',
    };
  } catch (e) {
    const ms = Date.now() - startedAt;
    markProxyFailure(proxy?.id || DIRECT_PROXY_ID);
    const err = toAppError(e, 'proxy');
    return {
      attempt: {
        proxyId: proxy?.id || DIRECT_PROXY_ID,
        ok: false,
        ms,
        error: err.message || '网络错误',
      },
      status: 0,
      text: '',
    };
  }
}

/** 失败（非 2xx 或异常）判定 */
function isBadStatus(status: number): boolean {
  return !(status >= 200 && status < 300);
}

/**
 * 单 URL 直连请求（不走代理链；noCache 语义使用）。
 * 仍带进程内缓存跳过逻辑：直接发请求，结果不写缓存。
 */
export async function fetchViaProxy(
  url: string,
  options?: ProxyFetchOptions,
): Promise<FetchViaProxyResult> {
  const method = (options?.method as string) || (options?.body ? 'POST' : 'GET');
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const startedAt = Date.now();
  const { attempt, status, text } = await attemptOnce(
    url,
    null,
    method,
    options?.headers,
    options?.body,
    timeoutMs,
  );
  netDebug(`[fetchViaProxy] ${method} ${url} → ${status} (${attempt.ms}ms)`);
  if (attempt.ok) {
    lastProxyId = DIRECT_PROXY_ID;
    return { ok: true, status, text, via: null, attempts: [attempt] };
  }
  const appErr = mkProxyError(
    `直连失败（${attempt.error || '未知'}，耗时 ${Date.now() - startedAt}ms）`,
    url,
  );
  return { ok: false, status, text: '', via: null, attempts: [attempt], error: appErr };
}

/**
 * 组装代理链：显式传入 options.proxies → 用之；
 * 否则动态 import settingsStore.getProxyChain()（仅一次；失败回退 loadPublicProxies）；
 * 链为空 → 直连兜底（null 代理排最前）。
 */
async function loadProxyChain(explicit: ProxyConfig[] | undefined): Promise<ProxyConfig[]> {
  if (explicit && explicit.length) return explicit;
  if (!proxyChainLoaded) {
    try {
      const mod = (await import('@/store/settingsStore')) as {
        useSettingsStore?: { getState?: () => { getProxyChain: () => ProxyConfig[] } };
      };
      const store = mod.useSettingsStore;
      if (store?.getState) {
        cachedChain = store.getState().getProxyChain();
        if (cachedChain && cachedChain.length) {
          proxyChainLoaded = true;
          return cachedChain;
        }
      }
    } catch {
      // Node 测试环境 / 包 B 未就绪：静默回退公共代理
    }
  } else if (cachedChain && cachedChain.length) {
    return cachedChain;
  }
  const publicProxies = await loadPublicProxies();
  return publicProxies;
}

/**
 * 多代理轮换请求主入口。
 * 顺序：缓存命中（noCache=false 时）→ 直连 → 代理链逐个尝试；
 * 每次尝试记录 ProxyAttempt；全部失败返回 ok:false + mkError('proxy')。
 * noCache 为本实现对冻结类型的可选扩展（跳过缓存直连，冻结调用方不受影响）。
 */
export async function fetchViaProxies(
  url: string,
  options?: FetchViaProxiesOptions & { noCache?: boolean },
): Promise<FetchViaProxyResult> {
  const method = options?.method || (options?.body ? 'POST' : 'GET');
  let timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const noCache = options?.noCache ?? false;
  const key = cacheKeyOf(url, method, options?.body);

  // 1. 进程内缓存（noCache 跳过）
  if (!noCache) {
    const hit = responseCache.get(key);
    if (hit && Date.now() - hit.cachedAt < CACHE_TTL_MS) {
      netDebug(`[fetchViaProxies] 缓存命中 ${method} ${url}`);
      return { ok: true, status: hit.status, text: hit.body, via: null, attempts: [] };
    }
  }

  // 2. 直连 → 3. 代理链轮换（熔断冷却中的代理被跳过，避免每个源重复等待死代理）
  const chain = (await loadProxyChain(options?.proxies)).filter((p) => {
    if (isCircuitOpen(p.id)) {
      netDebug(`[fetchViaProxies] 跳过熔断中的代理 ${p.name}`);
      return false;
    }
    return true;
  });

  // 2.5 直连优先判定：fetchMode=direct 信任扩展只直连；auto 且探测到豁免也只直连；
  // proxy 或 auto 未豁免 → 维持原 [直连, ...代理链] 行为不变
  const fetchMode = await readFetchMode();
  let candidates: (ProxyConfig | null)[] = [null, ...chain]; // null = 直连
  if (fetchMode === 'direct') {
    candidates = [null];
    netDebug('[fetchViaProxies] fetchMode=direct：仅直连（跳过代理链）');
  } else if (fetchMode === 'auto' && (await probeExtensionSupport()).supported) {
    candidates = [null];
    netDebug('[fetchViaProxies] fetchMode=auto 且探测到扩展豁免：仅直连');
  }

  const attempts: ProxyAttempt[] = [];
  const startedAt = Date.now();
  let lastStatus = 0;
  let lastErrText = '';

  for (const proxy of candidates) {
    const { attempt, status, text } = await attemptOnce(
      url,
      proxy,
      method,
      options?.headers,
      options?.body,
      timeoutMs,
    );
    attempts.push(attempt);
    netDebug(
      `[fetchViaProxies] ${method} ${url} via ${proxy?.name || DIRECT_PROXY_NAME} → ` +
        `${attempt.ok ? status : attempt.error} (${attempt.ms}ms)`,
    );
    if (attempt.ok) {
      lastProxyId = proxy?.id || DIRECT_PROXY_ID;
      if (!noCache) {
        responseCache.set(key, { status, body: text, cachedAt: Date.now() });
      }
      return { ok: true, status, text, via: proxy, attempts };
    }
    lastStatus = status;
    lastErrText = attempt.error || '未知错误';
    // 直连失败：目标站大概率 CORS 受限，无需再等代理逐个超时——但保持轮换让代理有机会兜底。
    // 非超时类明确 4xx（目标站直接拒绝）：不浪费代理轮换，提前失败
    if (status >= 400 && status < 500 && status !== 429) {
      netDebug(`[fetchViaProxies] ${status} 明确拒绝，停止轮换`);
      break;
    }
    // 超时类失败（目标站直连超时）：代理大概率也慢，缩短后续代理的超时预算
    if (status === 0 && /超时|abort|Abort|timeout/i.test(attempt.error || '')) {
      netDebug(`[fetchViaProxies] 直连超时，后续代理预算减半`);
      timeoutMs = Math.max(5000, Math.floor(timeoutMs / 2));
    }
  }

  const appErr = mkProxyError(
    `全部 ${attempts.length} 次尝试失败（最后：${lastErrText}，总耗时 ${Date.now() - startedAt}ms）`,
    url,
  );
  return { ok: false, status: lastStatus, text: '', via: null, attempts, error: appErr };
}

/**
 * 单代理连通性测试（代理设置页「测试」按钮）。
 * 对固定测试 URL 发 GET；成功 detail=「HTTP <status>」，失败 detail=错误描述。
 */
export async function testProxy(proxy: ProxyConfig): Promise<TestProxyResult> {
  const TEST_URL = 'https://httpbin.org/get';
  const startedAt = Date.now();
  const { attempt, status } = await attemptOnce(TEST_URL, proxy, 'GET', undefined, undefined, 8000);
  const ms = Date.now() - startedAt;
  return {
    proxyId: proxy.id,
    ok: attempt.ok,
    detail: attempt.ok ? `HTTP ${status}` : attempt.error || '未知错误',
    ms,
  };
}

/** 供调用方构造统一 proxy 错误（含 cause 透传） */
export function wrapProxyError(e: unknown, url: string): AppError {
  const base = toAppError(e, 'proxy');
  return mkError('proxy', base.message, { url, cause: base.cause });
}
