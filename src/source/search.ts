// ============ 搜索：buildSearchUrl / parseExploreUrl / exploreBooks / parseSearchBooks ============
import { analyzeRule, resolveRelativeUrl, cssSelectNodes } from '@/engine';
import { js } from '@/engine/js';
import { jsonPathQueryRaw, parseJsonSafe } from '@/engine/json';
import type { BookInfoInput } from '@/engine/types';
import { fetchViaProxies } from '@/net/http';
import type { BookSource, SearchBook } from '@/types';
import { makeBookKey, mkError } from '@/types';

/** 一个源的 searchUrl 解析结果 */
export interface ParsedSearchUrl {
  method: 'GET' | 'POST';
  url: string;
  body?: string;
  /** legado 规则尾部 `,{"method":"POST","headers":{...}}` 携带的请求头 */
  headers?: Record<string, string>;
}

/** 规则尾部 `,{...}` 选项解析（JS 对象字面量，兼容单引号写法） */
function parseUrlOptions(raw: string): { url: string; options?: Record<string, unknown> } {
  const m = raw.match(/,\s*(\{[\s\S]*\})\s*$/);
  if (!m) return { url: raw };
  try {
    const options = new Function(`return (${m[1]});`)() as Record<string, unknown>;
    return options && typeof options === 'object' ? { url: raw.slice(0, m.index), options } : { url: raw };
  } catch {
    return { url: raw };
  }
}

/** 规则选项里的 body 可能是字符串或对象 */
function normalizeBody(value: unknown): string | undefined {
  if (value == null) return undefined;
  return typeof value === 'string' ? value : JSON.stringify(value);
}

/** 规则选项里的 headers 值统一转字符串 */
function normalizeHeaders(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = String(v);
  return out;
}

/** POST 语法检测："POST <url> <body>" 或 "url,{\"method\":\"POST\",...}" */
function detectPost(raw: string): ParsedSearchUrl {
  const s = String(raw ?? '').trim();
  const m = s.match(/^POST\s+(\S+)\s*([\s\S]*)$/i);
  if (m) {
    const parsed = parseUrlOptions(m[1]);
    const opts = parsed.options;
    return {
      method: 'POST',
      url: parsed.url,
      body: m[2].trim() || normalizeBody(opts?.body),
      headers: normalizeHeaders(opts?.headers),
    };
  }
  const parsed = parseUrlOptions(s);
  const opts = parsed.options;
  const method = typeof opts?.method === 'string' && opts.method.toUpperCase() === 'POST' ? 'POST' : 'GET';
  return {
    method,
    url: parsed.url,
    body: method === 'POST' ? normalizeBody(opts?.body) : undefined,
    headers: normalizeHeaders(opts?.headers),
  };
}

/** {{page}} 参数（默认 1）；模板里含 {{page}} 段或 ",{{page}}" 段时替换 */
function replacePagePlaceholders(s: string, page: number): string {
  return s
    .replace(/\{\{page\}\}/g, String(page))
    .replace(/,\s*\{\{page\}\}/g, String(page));
}

/**
 * 搜索 URL 构建：{{key}}/{{page}} 替换 + POST 语法判定。
 * page 默认 1。返回结构化 URL（searchManager 据此 fetch）。
 */
export function buildSearchUrlEx(
  source: BookSource,
  key: string,
  page = 1,
): ParsedSearchUrl {
  const raw = source.searchUrl || '';
  const parsed = detectPost(raw);
  const searchPage = Math.max(1, Math.floor(page));
  let url = parsed.url
    .replace(/\{\{key\}\}/g, encodeURIComponent(key))
    .replace(/\{\{page\}\}/g, String(searchPage));
  let body = parsed.body
    ? parsed.body.replace(/\{\{key\}\}/g, encodeURIComponent(key)).replace(/\{\{page\}\}/g, String(searchPage))
    : undefined;
  // POST body 里 key 不编码（表单/JSON 混合场景，保持原样更通用）
  if (body && parsed.method === 'POST') {
    body = (parsed.body || '')
      .replace(/\{\{key\}\}/g, key)
      .replace(/\{\{page\}\}/g, String(searchPage));
  }
  url = replacePagePlaceholders(url, searchPage);
  return { method: parsed.method, url, body };
}

/**
 * @js: / <js> 搜索地址求值：先替换 {{key}}/{{page}}，再在 JS 沙箱执行，
 * 取返回值中的首个 http(s) 地址（可能带 `,{...}` 选项）交给 detectPost。
 * 普通地址直接走同步 buildSearchUrlEx，开销为零。
 */
export async function buildSearchUrlExAsync(
  source: BookSource,
  key: string,
  page = 1,
): Promise<ParsedSearchUrl> {
  const raw = String(source.searchUrl ?? '').trim();
  if (!/^(@js:|<js>)/i.test(raw)) return buildSearchUrlEx(source, key, page);

  const searchPage = Math.max(1, Math.floor(page));
  const script = raw
    .replace(/\{\{key\}\}/g, encodeURIComponent(key))
    .replace(/\{\{page\}\}/g, String(searchPage));
  const out = await js(script, {
    baseUrl: source.bookSourceUrl || '',
    result: '',
    key,
    page: searchPage,
    fetch: async (url) => {
      const res = await fetchViaProxies(url, { noCache: true });
      if (!res.ok) throw new Error(res.error?.message || 'sandbox fetch 失败');
      return res.text;
    },
  });
  const candidates = Array.isArray(out) ? out : [out];
  const picked = candidates.find((v) => /^https?:\/\//i.test(String(v ?? '').trim()));
  if (!picked) throw mkError('rule', '@js 搜索规则未返回有效 URL', { sourceUrl: source.bookSourceUrl });
  return detectPost(String(picked).trim());
}

/**
 * 冻结签名：buildSearchUrl(source, key, page?) → string。
 * GET 返回完整 URL；POST 返回 "POST <url> <body>" 原样语法串。
 */
export function buildSearchUrl(source: BookSource, key: string, page?: number): string {
  const p = buildSearchUrlEx(source, key, page ?? 1);
  return p.method === 'POST' ? `POST ${p.url} ${p.body || ''}` : p.url;
}

/**
 * 解析 exploreUrl 多行格式："分类名::url" 每行一条；也兼容 "name,url" 与裸 URL。
 */
export function parseExploreUrl(source: BookSource): { name: string; url: string }[] {
  const raw = String(source.exploreUrl ?? '').trim();
  if (!raw) return [];
  const out: { name: string; url: string }[] = [];
  for (const line of raw.split('\n')) {
    const t = line.trim();
    if (!t) continue;
    const doubleColon = t.indexOf('::');
    if (doubleColon > 0) {
      const name = t.slice(0, doubleColon).trim();
      const url = t.slice(doubleColon + 2).trim();
      if (url) out.push({ name: name || url, url });
      continue;
    }
    const comma = t.indexOf(',');
    if (comma > 0) {
      out.push({ name: t.slice(0, comma).trim() || t.slice(comma + 1).trim(), url: t.slice(comma + 1).trim() });
      continue;
    }
    out.push({ name: t, url: t });
  }
  return out;
}

/**
 * 搜索/发现结果列表解析核心：fetch searchUrl → ruleSearch.bookList → 逐条提取字段。
 * 供 searchManager（搜索）与 exploreBooks（发现）复用。
 */
export async function parseSearchBooks(
  source: BookSource,
  parsedUrl: ParsedSearchUrl,
  baseUrl: string,
  timeoutMs: number,
  signal?: AbortSignal,
  deadlineAt?: number,
): Promise<SearchBook[]> {
  const rule = source.rule;
  const listRule = rule?.search?.bookList;
  if (!listRule) throw mkError('rule', '书源缺少 rule.search.bookList 规则', { sourceUrl: source.bookSourceUrl });

  const res = await fetchViaProxies(parsedUrl.url, {
    method: parsedUrl.method,
    body: parsedUrl.body,
    headers: { ...(source.headerMap ?? {}), ...(parsedUrl.headers ?? {}) },
    timeoutMs,
    signal,
    deadlineAt,
  });
  if (!res.ok) {
    throw mkError('proxy', res.error?.message || '搜索页请求失败', { url: parsedUrl.url, sourceUrl: source.bookSourceUrl });
  }
  const html = res.text;

  // bookList 求值：列表节点/对象
  let listItems: unknown[];
  const trimmed = html.trimStart();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    // JSON 数据源
    const data = parseJsonSafe(html);
    listItems = jsonPathQueryRaw(data, listRule);
  } else {
    listItems = cssSelectNodes(listRule, { data: html, baseUrl: parsedUrl.url });
  }
  if (!Array.isArray(listItems)) listItems = [];

  const books: SearchBook[] = [];
  for (const item of listItems) {
    try {
      const name = await fieldValue(item, rule?.search?.name || '', parsedUrl.url, html);
      const bookUrlRaw = await fieldValue(item, rule?.search?.bookUrl || '', parsedUrl.url, html);
      if (!name || !bookUrlRaw) continue; // 无 name/bookUrl 的条目跳过
      const bookUrl = resolveRelativeUrl(bookUrlRaw, parsedUrl.url);
      const author = await fieldValue(item, rule?.search?.author || '', parsedUrl.url, html);
      const kind = await fieldValue(item, rule?.search?.kind || '', parsedUrl.url, html);
      const latestChapter = await fieldValue(item, rule?.search?.lastChapter || '', parsedUrl.url, html);
      const intro = await fieldValue(item, rule?.search?.intro || '', parsedUrl.url, html);
      const coverRaw = await fieldValue(item, rule?.search?.coverUrl || '', parsedUrl.url, html);
      const coverUrl = resolveRelativeUrl(coverRaw, parsedUrl.url);
      books.push({
        bookKey: makeBookKey(source.bookSourceUrl, bookUrl),
        sourceUrl: source.bookSourceUrl,
        bookUrl,
        name: name.trim(),
        author: author.trim(),
        kind: kind.trim(),
        latestChapter: latestChapter.trim(),
        intro: intro.trim(),
        coverUrl,
      });
    } catch (e) {
      // 单条目解析失败不影响整源
      continue;
    }
  }
  return books;
}

/** JSON list 规则查询：统一走 jsonpath-plus（保留占位，便于未来扩展多 list 语法） */
function jsonListQuery(data: unknown, rule: string): unknown[] {
  return jsonPathQueryRaw(data, rule);
}

/** 单字段求值：上下文 data = 列表条目（节点或 JSON 对象），html 作为 js 规则的 result */
async function fieldValue(
  item: unknown,
  fieldRule: string,
  baseUrl: string,
  raw: string,
): Promise<string> {
  if (!fieldRule) return '';
  const isDomNode = typeof item === 'object' && item !== null && 'querySelector' in (item as object);
  const r = await analyzeRule(fieldRule, {
    data: isDomNode ? item : item,
    baseUrl,
  });
  void raw;
  return r.value;
}

/**
 * 发现页分类列表（复用 ruleSearch.bookList 规则；exploreUrl 已含 {{key}} 以外的分类路径）。
 */
export async function exploreBooks(source: BookSource, exploreUrl: string): Promise<SearchBook[]> {
  const parsed = detectPost(exploreUrl);
  // 发现页 URL 通常无 {{key}}；{{page}} 置 1
  const url = parsed.url.replace(/\{\{page\}\}/g, '1');
  return parseSearchBooks(source, { method: parsed.method, url, body: parsed.body }, url, 20000);
}

/** BookInfoInput 便捷构造（详情页/搜索共用） */
export function toBookInfoInput(b: SearchBook): BookInfoInput {
  return { bookUrl: b.bookUrl, sourceUrl: b.sourceUrl, name: b.name, author: b.author, coverUrl: b.coverUrl, intro: b.intro };
}
