// ============ settingsStore：阅读设置 + 代理链（包 B） ============
// 冻结签名见 src/store/types.ts SettingsState。LS 键约定：lw:read / lw:proxyList / lw:customProxyTemplate。
// 代理链组装顺序：内置公共代理（enabled，customOrder 升序）在前，自定义代理在后（architecture.md §4.2-5）。

import { create } from 'zustand';
import { lsGet, lsGetJSON, lsSet, lsSetJSON } from '@/types';
import {
  DEFAULT_READ_CONFIG,
  type ProxyConfig,
  type ProxyKind,
  type ReadConfig,
} from '@/types';
import type { SettingsState } from '@/store/types';

// LS 键（lw: 前缀由 lsGet/lsSet 统一添加）
export const LS_READ_KEY = 'read';
export const LS_PROXY_LIST_KEY = 'proxyList';
export const LS_CUSTOM_PROXY_TEMPLATE_KEY = 'customProxyTemplate';
/** 抓取模式（auto=探测到扩展豁免才直连 / direct=直连优先 / proxy=仅代理） */
export const LS_FETCH_MODE_KEY = 'fetchMode';
/** Cloudflare Worker 纯转发代理模板（留空则不加入代理链） */
export const LS_WORKER_PROXY_KEY = 'workerProxyTemplate';

/** 内置公共代理兜底表（与包 A net/proxy.ts FALLBACK_PUBLIC_PROXIES 同源；此处仅做展示默认值） */
export const BUILTIN_PROXY_TEMPLATES: { template: string; name: string }[] = [
  { template: 'https://corsproxy.io/?{{url}}', name: 'corsproxy.io' },
  { template: 'https://api.allorigins.win/raw?url={{url}}', name: 'allorigins' },
  { template: 'https://api.cors.lol/?url={{url}}', name: 'cors.lol' },
  { template: 'https://api.codetabs.com/v1/proxy?quest={{url}}', name: 'codetabs' },
  { template: 'https://thingproxy.freeboard.io/fetch/{{raw}}', name: 'thingproxy' },
];

/** 代理默认值（新装用户开箱即用：5 个内置代理 enabled + 1 个自定义模板） */
export const DEFAULT_PROXY_LIST: ProxyConfig[] = BUILTIN_PROXY_TEMPLATES.map((p, i) => ({
  id: `builtin-${i + 1}`,
  kind: 'public' as ProxyKind,
  urlTemplate: p.template,
  enabled: true,
  name: p.name,
}));

export const DEFAULT_CUSTOM_PROXY_TEMPLATE = 'https://corsproxy.io/?{{url}}';

/** fetchMode 合法值（fetchMode 取值仅限这三者） */
export type FetchModeValue = 'auto' | 'direct' | 'proxy';
export const DEFAULT_FETCH_MODE: FetchModeValue = 'auto';

/** fetchMode 兜底校验（历史 LS 脏数据 → auto） */
function sanitizeFetchMode(raw: unknown): FetchModeValue {
  return raw === 'direct' || raw === 'proxy' || raw === 'auto' ? raw : DEFAULT_FETCH_MODE;
}

/** 模块加载时从 localStorage 读初始 fetchMode */
function initialFetchMode(): FetchModeValue {
  return sanitizeFetchMode(lsGet(LS_FETCH_MODE_KEY, DEFAULT_FETCH_MODE));
}

/**
 * Worker 地址 → 代理模板。用户只填域名时自动补 ?url={{url}}；
 * 已含 {{url}}/{{raw}} 时原样保留。空值表示不启用。
 */
export function normalizeWorkerProxyTemplate(raw: string): string {
  const t = String(raw ?? '').trim();
  if (!t) return '';
  if (t.includes('{{url}}') || t.includes('{{raw}}')) return t;
  const sep = t.includes('?') ? (t.endsWith('?') || t.endsWith('&') ? '' : '&') : '?';
  return `${t}${sep}url={{url}}`;
}

function initialWorkerProxyTemplate(): string {
  return normalizeWorkerProxyTemplate(lsGet(LS_WORKER_PROXY_KEY, ''));
}

/** ReadConfig 深度合并兜底（历史 localStorage 可能缺新字段） */
function sanitizeReadConfig(raw: unknown): ReadConfig {
  const r = (raw ?? {}) as Partial<ReadConfig>;
  return {
    fontSize: typeof r.fontSize === 'number' ? r.fontSize : DEFAULT_READ_CONFIG.fontSize,
    lineHeight: typeof r.lineHeight === 'number' ? r.lineHeight : DEFAULT_READ_CONFIG.lineHeight,
    fontFamily: typeof r.fontFamily === 'string' ? r.fontFamily : DEFAULT_READ_CONFIG.fontFamily,
    pageMode:
      r.pageMode === 'slide' || r.pageMode === 'click' || r.pageMode === 'scroll'
        ? r.pageMode
        : DEFAULT_READ_CONFIG.pageMode,
    palette: typeof r.palette === 'number' ? r.palette : DEFAULT_READ_CONFIG.palette,
    theme:
      r.theme === 'light' || r.theme === 'dark' || r.theme === 'system'
        ? r.theme
        : DEFAULT_READ_CONFIG.theme,
    brightness: typeof r.brightness === 'number' ? r.brightness : DEFAULT_READ_CONFIG.brightness,
    menuTimeoutMs:
      typeof r.menuTimeoutMs === 'number' ? r.menuTimeoutMs : DEFAULT_READ_CONFIG.menuTimeoutMs,
    predownload: typeof r.predownload === 'boolean' ? r.predownload : DEFAULT_READ_CONFIG.predownload,
  };
}

function sanitizeProxyList(raw: unknown): ProxyConfig[] {
  if (!Array.isArray(raw)) return [];
  const out: ProxyConfig[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const p = item as Partial<ProxyConfig>;
    if (typeof p.id !== 'string' || typeof p.urlTemplate !== 'string') continue;
    out.push({
      id: p.id,
      kind: p.kind === 'custom' ? 'custom' : 'public',
      urlTemplate: p.urlTemplate,
      headers: p.headers && typeof p.headers === 'object' ? p.headers : undefined,
      enabled: p.enabled === true,
      name: typeof p.name === 'string' ? p.name : p.urlTemplate,
    });
  }
  return out;
}

/** 模块加载时从 localStorage 读初始值（冻结 SettingsState 无 hydrate 动作 —— 初始化即恢复） */
function initialReadConfig(): ReadConfig {
  return sanitizeReadConfig(lsGetJSON<unknown>(LS_READ_KEY, null));
}

function initialProxyList(): ProxyConfig[] {
  const parsed = sanitizeProxyList(lsGetJSON<unknown>(LS_PROXY_LIST_KEY, null));
  const base = parsed.length > 0 ? parsed : DEFAULT_PROXY_LIST.map((p) => ({ ...p }));
  // 保证 customProxyTemplate 展开的 custom 项恒在链尾（getProxyChain 契约：内置在前 + custom 在后）
  if (!base.some((p) => p.kind === 'custom')) {
    base.push({
      id: 'custom-1',
      kind: 'custom',
      urlTemplate: lsGet(LS_CUSTOM_PROXY_TEMPLATE_KEY, DEFAULT_CUSTOM_PROXY_TEMPLATE),
      enabled: true,
      name: '自定义代理',
    });
  }
  return base;
}

/**
 * settingsStore 实际状态类型：冻结 SettingsState + 本次新增 fetchMode / Worker 代理。
 * （store/types.ts 为冻结接口，新增字段在此局部扩展，保持原接口不动）
 */
export type SettingsStateWithExtras = SettingsState & {
  fetchMode: FetchModeValue;
  setFetchMode: (mode: FetchModeValue) => void;
  workerProxyTemplate: string;
  setWorkerProxyTemplate: (raw: string) => void;
};

export const useSettingsStore = create<SettingsStateWithExtras>()((set, get) => ({
  read: initialReadConfig(),
  proxyList: initialProxyList(),
  customProxyTemplate: lsGet(LS_CUSTOM_PROXY_TEMPLATE_KEY, DEFAULT_CUSTOM_PROXY_TEMPLATE),
  fetchMode: initialFetchMode(),
  workerProxyTemplate: initialWorkerProxyTemplate(),

  /** 阅读设置全字段 Setter（立即持久化） */
  setRead: (patch) => {
    const next = { ...get().read, ...patch };
    set({ read: next });
    lsSetJSON(LS_READ_KEY, next);
  },

  resetRead: () => {
    set({ read: { ...DEFAULT_READ_CONFIG } });
    lsSetJSON(LS_READ_KEY, { ...DEFAULT_READ_CONFIG });
  },

  setProxyList: (list) => {
    const clean = sanitizeProxyList(list);
    set({ proxyList: clean });
    lsSetJSON(LS_PROXY_LIST_KEY, clean);
  },

  setCustomProxyTemplate: (tpl) => {
    set({ customProxyTemplate: tpl });
    lsSet(LS_CUSTOM_PROXY_TEMPLATE_KEY, tpl);
    // 编辑自定义模板即生效：同步进 proxyList 里的 custom 项（无则新建）
    const list = [...get().proxyList];
    const customIdx = list.findIndex((p) => p.kind === 'custom');
    if (customIdx >= 0) {
      list[customIdx] = { ...list[customIdx], urlTemplate: tpl };
    } else {
      list.push({
        id: 'custom-1',
        kind: 'custom',
        urlTemplate: tpl,
        enabled: true,
        name: '自定义代理',
      });
    }
    set({ proxyList: list });
    lsSetJSON(LS_PROXY_LIST_KEY, list);
  },

  /** 抓取模式 Setter（立即持久化，风格与 setCustomProxyTemplate 一致） */
  setFetchMode: (mode: FetchModeValue) => {
    const next = sanitizeFetchMode(mode);
    set({ fetchMode: next });
    lsSet(LS_FETCH_MODE_KEY, next);
  },

  /** Worker 代理模板 Setter（归一化后立即持久化；空值=不加入链） */
  setWorkerProxyTemplate: (raw) => {
    const next = normalizeWorkerProxyTemplate(raw);
    set({ workerProxyTemplate: next });
    lsSet(LS_WORKER_PROXY_KEY, next);
  },

  /**
   * 组装当前代理链：内置公共代理在前（enabled，customOrder 即数组序），
   * 自定义代理在后，Worker 纯转发代理最后 —— 包 A fetchViaProxies 按此顺序轮换重试。
   */
  getProxyChain: () => {
    const { proxyList, workerProxyTemplate } = get();
    const enabled = proxyList.filter((p) => p.enabled);
    const pub = enabled.filter((p) => p.kind === 'public');
    const custom = enabled.filter((p) => p.kind === 'custom');
    const worker: ProxyConfig[] = workerProxyTemplate
      ? [{ id: 'worker-1', kind: 'custom', urlTemplate: workerProxyTemplate, enabled: true, name: 'Worker 代理' }]
      : [];
    return [...pub, ...custom, ...worker];
  },

  resetProxies: () => {
    const list = DEFAULT_PROXY_LIST.map((p) => ({ ...p }));
    set({ proxyList: list, customProxyTemplate: DEFAULT_CUSTOM_PROXY_TEMPLATE, workerProxyTemplate: '' });
    lsSetJSON(LS_PROXY_LIST_KEY, list);
    lsSet(LS_CUSTOM_PROXY_TEMPLATE_KEY, DEFAULT_CUSTOM_PROXY_TEMPLATE);
    lsSet(LS_WORKER_PROXY_KEY, '');
  },
}));
