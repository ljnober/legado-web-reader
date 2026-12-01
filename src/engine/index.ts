// ============ 规则引擎入口：analyzeRule / detectRuleKind / URL 绝对化 ============
// 调度逻辑（架构 §3.3）：
//   1. 前缀显式分派：@json: → JSONPath；@css: → CSS/JSOUP 简写；@XPath: → XPath；@js: → JS 沙箱；
//   2. 无前缀 → detectRuleKind：
//      - forceKind 优先；
//      - data 是对象/数组或 JSON 字符串 → JSONPath；
//      - data 是含 '<' 字符串 → CSS（JSOUP 简写兼容）；
//      - 其余（规则以 / 或 // 开头且 data 是字符串）→ XPath；
//   3. 通用后处理：`##pattern##replacement`（全局替换）、`#pattern#`（过滤保留）。
import { css, cssSelectNodes } from '@/engine/css';
import { parseHtml, nodeToText } from '@/engine/dom';
import { itemToString, json, jsonPathQueryRaw } from '@/engine/json';
import { js } from '@/engine/js';
import { xpath } from '@/engine/xpath';
import type { AnalyzeContext, AnalyzeResult, RuleKind } from '@/engine/types';
import { logger, mkError, toAppError } from '@/types';

/** 冻结契约导出：jsonPathQuery(obj, path) → unknown[]（jsonpath-plus 包装） */
export function jsonPathQuery(obj: unknown, path: string): unknown[] {
  return jsonPathQueryRaw(obj, path);
}

/** JSON 字符串嗅探（性能：只看首尾字符） */
function looksLikeJson(s: string): boolean {
  const t = s.trimStart();
  return t.startsWith('{') || t.startsWith('[');
}

/**
 * 规则类型探测（无前缀时）。
 * 优先级：forceKind > data 形态（对象/数组 → jsonpath；含 '<' → css；/ 开头 → xpath）> 规则语法。
 */
export function detectRuleKind(rule: string, ctx?: AnalyzeContext): RuleKind {
  if (ctx?.forceKind) return ctx.forceKind;
  const r = String(rule ?? '').trim();
  const data = ctx?.data;
  if (data && typeof data === 'object') {
    // linkedom DOM 节点（列表条目二次提取场景）→ CSS 分支
    const d = data as { querySelectorAll?: unknown; nodeType?: unknown };
    if (typeof d.querySelectorAll === 'function' || d.nodeType === 1) return 'css';
    return 'jsonpath';
  }
  if (typeof data === 'string') {
    if (looksLikeJson(data)) return 'jsonpath';
    if (data.includes('<')) {
      // 规则以 / 或 // 开头 → 优先 XPath（XML 数据源）；否则 CSS（JSOUP 简写兼容）
      if (r.startsWith('/') || r.startsWith('//')) return 'xpath';
      return 'css';
    }
    if (r.startsWith('/') || r.startsWith('//')) return 'xpath';
    return 'jsonpath'; // 兜底：纯字符串数据当 JSONPath 试
  }
  // data 缺省：按规则语法猜
  if (r.startsWith('@json:')) return 'json';
  if (r.startsWith('@css:')) return 'css';
  if (r.startsWith('@js:')) return 'js';
  if (r.startsWith('@XPath:') || r.startsWith('@xpath:')) return 'xpath';
  if (r.startsWith('/') || r.startsWith('//')) return 'xpath';
  return 'unknown';
}

/** 前缀分派：返回剥离前缀后的规则体与 kind；无前缀返回 null */
function matchPrefix(rule: string): { kind: RuleKind; body: string } | null {
  const r = String(rule ?? '').trim();
  const table: [string, RuleKind][] = [
    ['@json:', 'json'],
    ['@css:', 'css'],
    ['@js:', 'js'],
    ['@XPath:', 'xpath'],
    ['@xpath:', 'xpath'],
  ];
  for (const [prefix, kind] of table) {
    if (r.toLowerCase().startsWith(prefix.toLowerCase())) {
      return { kind, body: r.slice(prefix.length).trim() };
    }
  }
  return null;
}

/** 结果后处理：`##pattern##replacement`（全局替换）、`##pattern`（删除匹配）、`#pattern#`（过滤保留） */
function applyRegexPost(result: string, rule: string): string {
  const hashIdx = rule.indexOf('##');
  if (hashIdx >= 0) {
    const rest = rule.slice(hashIdx + 2);
    const second = rest.indexOf('##');
    try {
      if (second >= 0) {
        // ##pattern##replacement
        const pattern = rest.slice(0, second);
        const replacement = rest.slice(second + 2);
        return result.replace(new RegExp(pattern, 'g'), replacement);
      }
      // ##pattern（无替换段）→ 删除匹配
      return result.replace(new RegExp(rest, 'g'), '');
    } catch (e) {
      logger.warn('规则正则无效:', rest.slice(0, 40), (e as Error).message);
      return result;
    }
  }
  // #pattern# 过滤：保留匹配段
  const filterMatch = rule.match(/#([^#]+)#?$/);
  if (filterMatch) {
    try {
      const m = result.match(new RegExp(filterMatch[1]));
      return m ? m[0] : '';
    } catch {
      return result;
    }
  }
  return result;
}

/** 剥离规则尾部的 ## / # 正则段，返回纯规则体 */
function stripRegexPost(rule: string): string {
  const s = String(rule ?? '');
  const idx = s.indexOf('##');
  if (idx >= 0) return s.slice(0, idx).trim();
  // 单 # 且不是 CSS 伪类（:contains(...) 内部可能有 #？极罕见，忽略）
  const single = s.indexOf('#');
  if (single > 0 && !s.slice(0, single).includes('(')) return s.slice(0, single).trim();
  return s.trim();
}

/** 按分隔符拆分规则，忽略引号与括号内的分隔符（|| 兜底、&& 拼接） */
function splitTopLevel(rule: string, sep: string): string[] {
  const s = String(rule ?? '');
  const out: string[] = [];
  let start = 0;
  let depth = 0;
  let quote = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (c === quote && s[i - 1] !== '\\') quote = '';
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      quote = c;
      continue;
    }
    if (c === '(' || c === '[' || c === '{') depth += 1;
    else if (c === ')' || c === ']' || c === '}') depth -= 1;
    else if (depth === 0 && s.startsWith(sep, i)) {
      out.push(s.slice(start, i).trim());
      start = i + sep.length;
      i += sep.length - 1;
    }
  }
  out.push(s.slice(start).trim());
  return out.filter(Boolean);
}

/** 按 ctx.textProcessing 后处理文本（'text' 去标签 / 'html' 保留 innerHTML / 'all' 原样） */
function postProcessText(s: string, ctx: AnalyzeContext): string {
  const mode = ctx.textProcessing || 'text';
  if (mode === 'all') return s;
  if (mode === 'html') return s;
  // 'text'：若含标签则去标签
  const t = String(s ?? '');
  return t.includes('<') ? nodeToText(parseHtml(t).document.body, 'text') : t;
}

/**
 * 规则求值主入口。
 * 返回 AnalyzeResult{ value, list }：value 供单值字段、list 供列表字段。
 * 任何子求值器抛错统一向上传播（AppError），由 source 层规整。
 */
export async function analyzeRule(rule: string, ctx: AnalyzeContext): Promise<AnalyzeResult> {
  const originalRule = String(rule ?? '').trim();
  if (!originalRule) return { value: '', list: [] };

  const compositeBody = stripRegexPost(originalRule);
  // `a||b`：依次尝试，取第一个非空结果
  const orParts = splitTopLevel(compositeBody, '||');
  if (orParts.length > 1) {
    for (const part of orParts) {
      const r = await analyzeRule(part, ctx);
      if (r.value) return r;
    }
    return { value: '', list: [] };
  }
  // `a&&b`：两段结果拼接（JSONPath 与 JSOUP 都常见）
  const andParts = splitTopLevel(compositeBody, '&&');
  if (andParts.length > 1) {
    const parts = await Promise.all(andParts.map((p) => analyzeRule(p, ctx)));
    const value = parts.map((p) => p.value).join('');
    const list = parts.flatMap((p) => p.list);
    return { value, list };
  }

  const prefixed = matchPrefix(originalRule);
  const kind: RuleKind = prefixed ? prefixed.kind : detectRuleKind(originalRule, ctx);
  let body = prefixed ? prefixed.body : stripRegexPost(originalRule);
  // `class.a@href@js:...`：先按 CSS/JSONPath 取到 result，再交给 JS 后处理
  let jsSuffix = '';
  const jsAt = body.indexOf('@js:');
  if (jsAt > 0) {
    jsSuffix = body.slice(jsAt + 4).trim();
    body = body.slice(0, jsAt).trim();
  }

  let out: { value: string; list: string[] };
  switch (kind) {
    case 'json':
    case 'jsonpath': {
      // data 是字符串时安全 parse（失败包成 AppError('parse')）
      let payload = ctx.data;
      if (typeof payload === 'string') {
        try {
          payload = JSON.parse(payload);
        } catch (e) {
          throw mkError('parse', `JSON 数据解析失败: ${(e as Error).message}`, { cause: e });
        }
      }
      out = json(body, { data: payload });
      break;
    }
    case 'css': {
      out = css(body, ctx);
      break;
    }
    case 'xpath': {
      out = xpath(body, ctx);
      break;
    }
    case 'js': {
      // 上一步结果：列表规则时 result = 拼接；单值规则时 = value
      const prevResult = ctx.data instanceof Array ? ctx.data.map(itemToString).join('\n') : String(ctx.data ?? '');
      const jsOut = await js(originalRule, { baseUrl: ctx.baseUrl, result: prevResult, fetch: sandboxFetchAdapter });
      if (Array.isArray(jsOut)) out = { value: jsOut[0] || '', list: jsOut };
      else out = { value: jsOut, list: jsOut ? [jsOut] : [] };
      break;
    }
    default:
      throw mkError('rule', `未知规则类型: ${originalRule}`);
  }

  if (jsSuffix) {
    const runJs = async (v: string): Promise<string> => {
      const r = await js(`@js:${jsSuffix}`, { baseUrl: ctx.baseUrl, result: v, fetch: sandboxFetchAdapter });
      return Array.isArray(r) ? r[0] || '' : String(r || '');
    };
    out = { value: await runJs(out.value), list: await Promise.all(out.list.map(runJs)) };
  }

  // 通用正则后处理（仅 value；列表条目逐个处理）
  const processedList = out.list.map((item) => applyRegexPost(postProcessText(item, ctx), originalRule));
  const processedValue = applyRegexPost(postProcessText(out.value, ctx), originalRule);
  return { value: processedValue, list: processedList };
}

/** fetch 适配器（JS 沙箱白名单入口；动态 import 防环） */
async function sandboxFetchAdapter(url: string): Promise<string> {
  const { fetchViaProxies } = await import('@/net/http');
  const res = await fetchViaProxies(url, { noCache: true });
  if (!res.ok) throw mkError('proxy', res.error?.message || 'sandbox fetch 失败', { url });
  return res.text;
}

/**
 * URL 相对路径 → 绝对路径。
 * 绝对 URL 原样；'//' 开头补 https:；其余基于 baseUrl 目录解析。
 */
export function resolveRelativeUrl(maybe: string, baseUrl: string): string {
  const s = String(maybe ?? '').trim();
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  if (s.startsWith('//')) return `https:${s}`;
  try {
    return new URL(s, baseUrl).toString();
  } catch {
    return s;
  }
}

/** 列表规则节点提取便捷方法（供 search/toc 等按节点二次提取字段） */
export async function analyzeRuleOnNodes(
  nodes: unknown[],
  fieldRule: string,
  ctx: AnalyzeContext,
): Promise<string[]> {
  const out: string[] = [];
  for (const node of nodes) {
    const subCtx: AnalyzeContext = { ...ctx, data: node };
    const r = await analyzeRule(fieldRule, subCtx);
    out.push(r.value);
  }
  return out;
}

/** 导出 cssSelectNodes 供 source 层列表场景直接拿节点（bookList 复用） */
export { cssSelectNodes };
