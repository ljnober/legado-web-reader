// ============ CORS 可用性过滤与排序 ============
// 依据工作区 cors-report.csv 的实测结果（Origin: https://example.com）筛出可直连地址。
// 只用于搜索调度：不删除书源数据，未知/不可访问源仍保留在书源管理页。
import allowKeys from '@/data/cors-allowed.json';
import type { BookSource } from '@/types';

/** host+pathname（忽略协议，兼容报告里 http / 书源里 https 的跳转差异） */
const ALLOWED = new Set<string>(allowKeys as string[]);

/** 本地/mock 站点永远视为可访问（E2E 与本地开发） */
function isLocalUrl(url: URL): boolean {
  const h = url.hostname.toLowerCase();
  return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h.endsWith('.local');
}

/** 从搜索规则中抽出真实请求地址（兼容 POST 语法与尾部 ,{...} 选项） */
export function extractSearchTarget(raw: string): string {
  let s = String(raw ?? '').trim();
  if (/^@js:/i.test(s) || /^<js>/i.test(s)) return ''; // 脚本地址由运行期求值后再判断
  s = s.replace(/^POST\s+/i, '').split(/\s+/)[0] || '';
  s = s.replace(/,\s*\{[\s\S]*\}\s*$/, '').trim();
  return s;
}

/** URL → 白名单 key */
function keyOf(url: string): string {
  try {
    const u = new URL(url.replace(/\{\{[^}]+\}\}/g, 'test'));
    if (isLocalUrl(u)) return '';
    return u.host.toLowerCase() + u.pathname.replace(/\/$/, '');
  } catch {
    return '';
  }
}

/** 最终搜索地址是否实测可访问（本地站点豁免） */
export function isCorsAllowedUrl(url: string): boolean {
  if (!url || !/^https?:\/\//i.test(url)) return false;
  try {
    if (isLocalUrl(new URL(url))) return true;
  } catch {
    return false;
  }
  const key = keyOf(url);
  return !!key && ALLOWED.has(key);
}

/**
 * 书源是否已确认可访问。
 * @js 规则静态阶段无法判定 → 返回 true 放行，由 searchManager 求值后再过滤。
 */
export function isSourceCorsAllowed(source: BookSource): boolean {
  if (!source.enabled) return false;
  const raw = String(source.searchUrl ?? '').trim();
  if (!raw) return false;
  if (/^(@js:|<js>)/i.test(raw)) return true;
  return isCorsAllowedUrl(extractSearchTarget(raw));
}

/** 只保留已知可访问源，并按「可访问优先 → 原顺序」稳定排序 */
export function filterAndRankSources(sources: BookSource[]): BookSource[] {
  const allowed: BookSource[] = [];
  for (const s of sources) {
    if (isSourceCorsAllowed(s)) allowed.push(s);
  }
  return allowed;
}

/** UI 展示用：启用源中已知可访问的数量 */
export function countCorsAllowedSources(sources: BookSource[]): number {
  return sources.reduce((n, s) => n + (isSourceCorsAllowed(s) ? 1 : 0), 0);
}
