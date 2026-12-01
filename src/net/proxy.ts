// ============ 公共代理列表：jsDelivr 托管 JSON 拉取 + 24h 缓存 + 内置兜底表 ============
// 允许在离线/无网环境导入本模块（loadPublicProxies 才会真正发起请求，失败静默回退兜底表）。
import { lsGetJSON, lsSetJSON, logger, mkError, toAppError } from '@/types';
import type { ProxyConfig } from '@/types';

/** 用户自定义代理默认模板（corsproxy.io，{{url}} = encodeURIComponent 目标站） */
export const DEFAULT_CUSTOM_PROXY_TEMPLATE = 'https://corsproxy.io/?{{url}}';

/** 公共代理列表远程地址（走 jsDelivr CDN，绕过 GitHub raw 的 CORS 限制） */
const PUBLIC_PROXY_REMOTE_URL =
  'https://cdn.jsdelivr.net/gh/legado-web/proxy-list@main/proxies.json';

/** 远程列表缓存有效期（毫秒）：24h */
const PUBLIC_PROXY_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

/** localStorage 缓存键（经 lsGetJSON 会自动加 lw: 前缀） */
const PUBLIC_PROXY_CACHE_KEY = 'proxiesPublicList';

/** 远程代理列表 JSON 结构 */
interface PublicProxyFile {
  /** ISO 时间，用于过期判断 */
  updatedAt?: string;
  /** 代理模板列表：必须含 {{url}} 或 {{raw}} 占位符 */
  proxies?: { template: string; name?: string }[];
}

/**
 * 内置兜底代理表（远程列表拉取失败时使用）。
 * 2026-12-01 复测（带 Origin 的浏览器式 GET）：
 *   - cors.lol 首次 200 + ACAO:*，但连续请求很快 429（限流严格，仅适合兜底）；
 *   - allorigins 522、corsproxy.io 401（要 key）、thingproxy/cors.sh/Jina 在本网络不可达；
 *   - 结论：公共代理仍只能兜底；保留全部条目，由熔断器自动跳过失效项。
 * 顺序即轮换顺序。真正的可用性以用户实测为准（代理设置页逐个 testProxy）。
 */
export const FALLBACK_PUBLIC_PROXIES: { template: string; name: string }[] = [
  { template: 'https://api.allorigins.win/raw?url={{url}}', name: 'AllOrigins(raw)' },
  { template: 'https://api.codetabs.com/v1/proxy?quest={{url}}', name: 'codetabs' },
  { template: 'https://api.cors.lol/?url={{url}}', name: 'cors.lol' },
  { template: 'https://corsproxy.io/?url={{url}}', name: 'corsproxy.io(key)' },
];

/** 组件 id 自增器（进程内唯一即可） */
let proxyIdSeed = 0;

/** 生成稳定组件 id：public-<n> / custom-<n> */
function nextProxyId(kind: ProxyConfig['kind']): string {
  proxyIdSeed += 1;
  return `${kind}-${proxyIdSeed}`;
}

/** 远程/兜底条目 → ProxyConfig（kind 全部视为 public） */
function toProxyConfig(entry: { template: string; name?: string }): ProxyConfig {
  return {
    id: nextProxyId('public'),
    kind: 'public',
    urlTemplate: entry.template,
    enabled: true,
    name: entry.name || entry.template.slice(0, 48),
  };
}

/** 缓存条目结构（存 localStorage） */
interface PublicProxyCache {
  updatedAt: string;
  proxies: { template: string; name: string }[];
}

/**
 * 拉取公共代理列表（24h 缓存）。
 * - 缓存未过期 → 直接返回缓存；
 * - 缓存过期/不存在 → fetchViaProxies(noCache) 拉远程 JSON（失败静默）；
 * - 全部失败 → 回退 FALLBACK_PUBLIC_PROXIES。
 * 任何情况下都不会 throw（保证离线可用）。
 */
export async function loadPublicProxies(): Promise<ProxyConfig[]> {
  const cached = lsGetJSON<PublicProxyCache | null>(PUBLIC_PROXY_CACHE_KEY, null);
  const cachedAt = cached?.updatedAt ? Date.parse(cached.updatedAt) : NaN;
  if (cached?.proxies?.length && Number.isFinite(cachedAt)) {
    if (Date.now() - cachedAt < PUBLIC_PROXY_CACHE_TTL_MS) {
      return cached.proxies.map(toProxyConfig);
    }
  }

  // 动态导入避免模块加载期依赖网络层（proxy.ts ←→ http.ts 环）
  const { fetchViaProxies } = await import('@/net/http');
  let remote: { template: string; name?: string }[] | null = null;
  try {
    const res = await fetchViaProxies(PUBLIC_PROXY_REMOTE_URL, { noCache: true, timeoutMs: 8000 });
    if (res.ok && res.text.trim()) {
      const file = JSON.parse(res.text) as PublicProxyFile;
      const list = Array.isArray(file?.proxies) ? file.proxies : [];
      remote = list.filter((p) => typeof p?.template === 'string' && p.template.includes('{{'));
    }
  } catch (e) {
    // 网络受限/代理全挂：静默回退兜底表
    const err = toAppError(e, 'proxy');
    logger.warn('loadPublicProxies 远程列表拉取失败，回退内置代理表：', err.message);
  }

  if (remote && remote.length) {
    const normalized = remote.map((p) => ({
      template: p.template,
      name: p.name || p.template.slice(0, 48),
    }));
    lsSetJSON<PublicProxyCache>(PUBLIC_PROXY_CACHE_KEY, {
      updatedAt: new Date().toISOString(),
      proxies: normalized,
    });
    return normalized.map(toProxyConfig);
  }
  return FALLBACK_PUBLIC_PROXIES.map(toProxyConfig);
}

/**
 * 模板展开：{{url}} → encodeURIComponent(targetUrl)、{{raw}} → 原样。
 * 模板两者都无占位符时按 `模板 + targetUrl` 拼接（兼容 query 直拼模板）。
 */
export function expandProxyUrl(proxy: ProxyConfig, targetUrl: string): string {
  const tpl = proxy.urlTemplate;
  if (!tpl || typeof tpl !== 'string') return targetUrl;
  let out = tpl.replace(/\{\{url\}\}/g, encodeURIComponent(targetUrl));
  out = out.replace(/\{\{raw\}\}/g, targetUrl);
  if (out === tpl) out = tpl + targetUrl;
  return out;
}

/** mkError 的 proxy 语义薄封装（kind='proxy'） */
export function mkProxyError(message: string, url?: string, cause?: unknown) {
  return mkError('proxy', message, { url, cause });
}

// ---------------- 代理熔断器：失败代理进冷却黑名单，避免每源重复踩坑 ----------------

/** 熔断冷却期（毫秒）：熔断后 3 分钟内不再尝试该代理 */
const CIRCUIT_COOLDOWN_MS = 3 * 60 * 1000;
/** 连续失败次数阈值：达到即熔断 */
const CIRCUIT_FAIL_THRESHOLD = 2;

/** 熔断状态表：proxyId → { fails, openUntil } */
const circuitState = new Map<string, { fails: number; openUntil: number }>();

/** 判断代理当前是否处于熔断冷却期 */
export function isCircuitOpen(proxyId: string): boolean {
  const st = circuitState.get(proxyId);
  if (!st) return false;
  if (st.openUntil > 0 && Date.now() >= st.openUntil) {
    // 冷却期结束：半开（清零重新计数）
    circuitState.delete(proxyId);
    return false;
  }
  return st.openUntil > 0;
}

/** 记录代理成功：清空失败计数并关闭熔断 */
export function markProxySuccess(proxyId: string): void {
  circuitState.delete(proxyId);
}

/** 记录代理失败：连续失败达到阈值即熔断（进冷却期） */
export function markProxyFailure(proxyId: string): void {
  if (!proxyId || proxyId === 'direct') return; // 直连不熔断
  const st = circuitState.get(proxyId) ?? { fails: 0, openUntil: 0 };
  st.fails += 1;
  if (st.fails >= CIRCUIT_FAIL_THRESHOLD) {
    st.openUntil = Date.now() + CIRCUIT_COOLDOWN_MS;
    st.fails = 0;
    logger.warn(`[熔断] 代理 ${proxyId} 连续失败，冷却 ${CIRCUIT_COOLDOWN_MS / 1000}s`);
  }
  circuitState.set(proxyId, st);
}

/** 测试/诊断用：当前熔断中的代理 id 列表 */
export function openCircuits(): string[] {
  return [...circuitState.entries()].filter(([, st]) => st.openUntil > Date.now()).map(([id]) => id);
}
