// ============ 持久化书源 JSON 数组编解码与迁移（包 B） ============
// 兼容 legado 书源仓库的三种文本形态：单对象 / 对象数组 / 多对象裸拼接。

import { mkError, logger, APP_VERSION } from '@/types';
import type { AppError, BookSource } from '@/types';

/** 迁移结果 */
export interface MigrateResult {
  sources: BookSource[];
  skipped: number;
  errors: AppError[];
}

/** 解码统计：让 UI 如实展示「去重/去空」发生了什么，而不是笼统的「成功 N 个」 */
export interface DecodeStats {
  /** 原始条目数（解析出的对象总数，含重复/无效） */
  raw: number;
  /** 去重后有效条目数 */
  valid: number;
  /** 按 bookSourceUrl 去重丢弃的重复条目数 */
  duplicates: number;
  /** 空对象/缺 bookSourceUrl 被剔除的条目数 */
  invalid: number;
}

/** 带统计的解码结果 */
export interface DecodeResult {
  sources: BookSource[];
  errors: AppError[];
  stats: DecodeStats;
}

/**
 * 书源 JSON 数组解码：JSON.parse 单对象 / 数组 / 多对象裸拼接（`}{` 边界切分 + JSON fix）。
 * JSON fix：裸拼接对象间无逗号 → 正则插补逗号后重试整体解析。
 */
export function decodeSourceList(text: string): DecodeResult {
  const errors: AppError[] = [];
  const trimmed = text.trim();
  if (!trimmed) return { sources: [], errors, stats: { raw: 0, valid: 0, duplicates: 0, invalid: 0 } };

  let raw = 0;
  let invalid = 0;
  let sources: BookSource[] = [];

  // 1) 直接整体解析
  const direct = tryParseCandidates(trimmed);
  if (direct.ok) {
    const r = normalizeSourceList(direct.value, errors);
    sources = r.sources; raw = r.raw; invalid = r.invalid;
  } else {
    // 2) 多对象裸拼接：对象间边界（} 后跟空白 + {）插补逗号，外层补 [ ]
    const fixed = `[${trimmed.replace(/\}\s*\{/g, '},{')}]`;
    const fixedResult = tryParseCandidates(fixed);
    if (fixedResult.ok) {
      const r = normalizeSourceList(fixedResult.value, errors);
      sources = r.sources; raw = r.raw; invalid = r.invalid;
    } else {
      // 3) 整体解析失败 → 按平衡大括号逐段截取（容错截断/夹杂文本）
      const chunks = splitBalancedObjects(trimmed);
      let recovered = 0;
      for (const chunk of chunks) {
        const r = tryParseCandidates(chunk);
        if (r.ok) {
          const n = normalizeSourceList(r.value, errors);
          sources.push(...n.sources); raw += n.raw; invalid += n.invalid;
          recovered += 1;
        }
      }
      if (recovered === 0) {
        errors.push(mkError('parse', `书源 JSON 解析失败（已尝试整体/拼接修复/分段截取）: ${direct.error}`));
      } else {
        logger.info(`decodeSourceList: 分段截取恢复 ${recovered} 段`);
      }
    }
  }

  // 规则内置：按 bookSourceUrl 去重（保留先出现者），统计丢弃的重复数。
  // 这样大合集（如 3907 条的 aoaostar）进来即收敛成唯一源，UI 数字与实际库一致。
  const seen = new Set<string>();
  const deduped: BookSource[] = [];
  let duplicates = 0;
  for (const s of sources) {
    if (seen.has(s.bookSourceUrl)) { duplicates += 1; continue; }
    seen.add(s.bookSourceUrl);
    deduped.push(s);
  }
  const stats: DecodeStats = { raw, valid: deduped.length, duplicates, invalid };
  logger.info(`decodeSourceList: 原始 ${raw} → 有效 ${stats.valid}（去重 ${duplicates} / 去空 ${invalid}）`);
  return { sources: deduped, errors, stats };
}

/** 依次尝试原始 / 逗号修复形态的 JSON.parse */
function tryParseCandidates(text: string): { ok: boolean; value?: unknown; error?: string } {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    try {
      return { ok: true, value: JSON.parse(text.replace(/\}\s*,\s*\{/g, '},{').replace(/,\s*\]/g, ']')) };
    } catch (e2) {
      return { ok: false, error: e2 instanceof Error ? e2.message : String(e2) };
    }
  }
}

/** 按大括号平衡（跳过字符串字面量）切出顶层对象片段 */
function splitBalancedObjects(text: string): string[] {
  const chunks: string[] = [];
  let depth = 0;
  let start = -1;
  let inStr = false;
  let esc = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') {
      if (depth > 0) inStr = true;
      continue;
    }
    if (c === '{') {
      if (depth === 0) start = i;
      depth += 1;
    } else if (c === '}') {
      depth -= 1;
      if (depth === 0 && start >= 0) {
        chunks.push(text.slice(start, i + 1));
        start = -1;
      }
    }
  }
  return chunks;
}

/** 解析结果规整为 BookSource[]：数组装单对象，剔除非书源对象并计数。
 *  空条目属正常噪声（书源合集常见），只计入 stats.invalid，不再塞进 errors 误报为"导入失败"。 */
function normalizeSourceList(value: unknown, _errors: AppError[]): { sources: BookSource[]; raw: number; invalid: number } {
  const arr: unknown[] = Array.isArray(value) ? value : [value];
  const out: BookSource[] = [];
  let invalid = 0;
  for (const item of arr) {
    const s = normalizeSource(item);
    if (s) out.push(s);
    else invalid += 1;
  }
  return { sources: out, raw: arr.length, invalid };
}

/** 单对象 → BookSource：已知字段显式拷贝 + extra 原样保留（P2 预留点） */
function normalizeSource(item: unknown): BookSource | null {
  if (!item || typeof item !== 'object') return null;
  const o = item as Record<string, unknown>;
  const url = o['bookSourceUrl'];
  if (typeof url !== 'string' || !url) return null;
  const KNOWN = new Set([
    'bookSourceUrl', 'bookSourceName', 'bookSourceGroup', 'bookSourceComment',
    'customOrder', 'enabled', 'enabledExplore', 'headerMap', 'header', 'loginUrl',
    'searchUrl', 'exploreUrl', 'rule',
    // 旧版 legado（3.0 早期）扁平规则字段：归一化进 rule.*，不进 extra
    'ruleSearch', 'ruleBookInfo', 'ruleToc', 'ruleContent',
  ]);
  const extra: Record<string, unknown> = {};
  for (const k of Object.keys(o)) {
    if (!KNOWN.has(k)) extra[k] = o[k];
  }
  // rule 兼容：新版嵌套 {rule:{search,...}} 与旧版扁平 {ruleSearch,...} 双形态
  const rawRule = o['rule'] && typeof o['rule'] === 'object' ? (o['rule'] as Record<string, unknown>) : undefined;
  const rule: BookSource['rule'] = {
    search: (rawRule?.['search'] ?? o['ruleSearch']) as BookSource['rule'] extends { search?: infer R } ? R : never,
    bookInfo: (rawRule?.['bookInfo'] ?? o['ruleBookInfo']) as BookSource['rule'] extends { bookInfo?: infer R } ? R : never,
    toc: (rawRule?.['toc'] ?? o['ruleToc']) as BookSource['rule'] extends { toc?: infer R } ? R : never,
    content: (rawRule?.['content'] ?? o['ruleContent']) as BookSource['rule'] extends { content?: infer R } ? R : never,
  };
  // header 兼容：legado 常见字符串 "UA|Referer: xxx" / JSON 对象字符串 → headerMap
  const headerMap = pickHeaderMap(o['headerMap']) ?? parseHeaderString(o['header']);
  return {
    bookSourceUrl: url,
    bookSourceName: typeof o['bookSourceName'] === 'string' ? o['bookSourceName'] : url,
    bookSourceGroup: typeof o['bookSourceGroup'] === 'string' ? o['bookSourceGroup'] : undefined,
    bookSourceComment: typeof o['bookSourceComment'] === 'string' ? o['bookSourceComment'] : undefined,
    customOrder: typeof o['customOrder'] === 'number' ? o['customOrder'] : Number.NaN, // 无效值由调用方重排
    enabled: o['enabled'] !== false,
    enabledExplore: o['enabledExplore'] === true,
    headerMap,
    loginUrl: typeof o['loginUrl'] === 'string' ? o['loginUrl'] : undefined,
    searchUrl: typeof o['searchUrl'] === 'string' ? o['searchUrl'] : undefined,
    exploreUrl: typeof o['exploreUrl'] === 'string' ? o['exploreUrl'] : undefined,
    rule: rule.search || rule.bookInfo || rule.toc || rule.content ? rule : undefined,
    extra: Object.keys(extra).length > 0 ? extra : undefined,
  };
}

/** HTTP 头名字必须是合法 token；解析时丢弃脏键，避免 fetch 抛 Invalid name */
const HTTP_HEADER_TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

/** 只保留字符串值 + 合法 header 名 */
function pickHeaderMap(v: unknown): Record<string, string> | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    if (typeof val === 'string' && HTTP_HEADER_TOKEN.test(k)) out[k] = val;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * legado header 字符串 → headerMap。
 * 形态1：JSON 对象字符串 '{"User-Agent":"..."}'；
 * 形态1b：legado 常见单引号对象 "{'User-Agent': '...'}"（JSON.parse 失败 → JS 对象字面量求值）；
 * 形态2：legado 特有的 "KEY1: value1\nKEY2: value2" / "KEY1|value1" 简易格式。
 * <js> 脚本形态无法同步求值，直接跳过，避免把脚本文本切成无效 header 名。
 */
function parseHeaderString(v: unknown): Record<string, string> | undefined {
  if (typeof v !== 'string' || !v.trim()) return undefined;
  const t = v.trim();
  if (/^<js>/i.test(t)) return undefined;
  if (t.startsWith('{')) {
    try {
      const parsed = pickHeaderMap(JSON.parse(t) as unknown);
      if (parsed) return parsed;
    } catch {
      /* 单引号对象等非 JSON 形态，继续尝试 JS 对象字面量 */
    }
    try {
      const parsed = pickHeaderMap(new Function(`return (${t});`)() as unknown);
      if (parsed) return parsed;
    } catch {
      /* 落到行解析 */
    }
  }
  const map: Record<string, string> = {};
  for (const line of t.split(/\r?\n|(?<!\\)\|/)) {
    const idx = line.indexOf(':') >= 0 ? line.indexOf(':') : line.indexOf('：');
    if (idx <= 0) continue;
    const k = line.slice(0, idx).trim();
    const val = line.slice(idx + 1).trim();
    if (k && HTTP_HEADER_TOKEN.test(k)) map[k] = val;
  }
  return Object.keys(map).length > 0 ? map : undefined;
}

/** NaN customOrder 就地重排（追加在尾部，保证持久化数组不含 NaN） */
export function sanitizeCustomOrder(sources: BookSource[]): BookSource[] {
  let maxOrder = -1;
  for (const s of sources) {
    if (Number.isFinite(s.customOrder) && s.customOrder > maxOrder) maxOrder = s.customOrder;
  }
  let nextOrder = maxOrder + 1;
  return sources.map((s) =>
    Number.isFinite(s.customOrder) ? s : { ...s, customOrder: nextOrder++ },
  );
}

/** 持久化数组 schema 版本（未来字段迁移用） */
export const PERSISTED_SCHEMA_VERSION = 1;

/** 写入 localStorage 的信封：带 schema 版本与写入时间，未来迁移可识别 */
export interface PersistedSourceEnvelope {
  schemaVersion: number;
  appVersion: string;
  savedAt: string;
  sources: BookSource[];
}

export function encodeSourceList(sources: BookSource[]): string {
  const envelope: PersistedSourceEnvelope = {
    schemaVersion: PERSISTED_SCHEMA_VERSION,
    appVersion: APP_VERSION,
    savedAt: new Date().toISOString(),
    sources: sanitizeCustomOrder(sources),
  };
  return JSON.stringify(envelope);
}

/** 信封解码：兼容 v0（裸数组）与 v1（信封）两种历史形态 */
export function parsePersistedSourceList(text: string): { sources: BookSource[]; error?: AppError } {
  try {
    const v: unknown = JSON.parse(text);
    if (Array.isArray(v)) {
      return { sources: sanitizeCustomOrder(v.filter(isBookSourceLike)) };
    }
    if (v && typeof v === 'object') {
      const env = v as Partial<PersistedSourceEnvelope>;
      if (Array.isArray(env.sources)) {
        return { sources: sanitizeCustomOrder(env.sources.filter(isBookSourceLike)) };
      }
    }
    return { sources: [], error: mkError('storage', 'lw:sources 数据结构无法识别') };
  } catch (e) {
    return { sources: [], error: mkError('storage', `lw:sources JSON 解析失败: ${String(e)}`) };
  }
}

function isBookSourceLike(v: unknown): v is BookSource {
  return !!v && typeof v === 'object' && typeof (v as BookSource).bookSourceUrl === 'string';
}
