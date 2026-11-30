// ============ 目录：getChapterList（nextTocUrl 翻页，上限 50 页） ============
import { analyzeRule, resolveRelativeUrl, cssSelectNodes } from '@/engine';
import { fetchViaProxies } from '@/net/http';
import type { BookInfo, BookSource, Chapter } from '@/types';
import { mkError } from '@/types';

/** nextTocUrl 翻页保护上限 */
const MAX_TOC_PAGES = 50;

/**
 * 按 sourceUrl 查书源。
 * 书源权威源是包 B 的 sourceStore（内存 state，持久化在 IndexedDB），
 * 动态 import 取值避免包 A ↔ 包 B 静态循环依赖。
 */
async function findSource(sourceUrl: string): Promise<BookSource | null> {
  try {
    const mod = (await import('@/store/sourceStore')) as {
      useSourceStore?: { getState?: () => { sources?: BookSource[] } };
    };
    const list = mod.useSourceStore?.getState?.().sources ?? [];
    return list.find((s) => s.bookSourceUrl === sourceUrl) || null;
  } catch {
    return null;
  }
}

/**
 * 解析单页目录 HTML → Chapter[]。
 * chapterList 列表节点 → chapterName/chapterUrl/isVip 逐条提取。
 */
async function parseTocPage(
  source: BookSource,
  html: string,
  baseUrl: string,
): Promise<{ chapters: Chapter[]; nextUrl: string }> {
  const rule = source.rule?.toc;
  if (!rule?.chapterList) {
    throw mkError('rule', '书源缺少 rule.toc.chapterList 规则', { sourceUrl: source.bookSourceUrl });
  }
  const nodes = cssSelectNodes(rule.chapterList, { data: html, baseUrl });
  const chapters: Chapter[] = [];
  let runningIndex = 0; // 由调用方累计；本页从 0 起
  for (const node of nodes) {
    try {
      const title = rule.chapterName
        ? (await analyzeRule(rule.chapterName, { data: node, baseUrl })).value.trim()
        : '';
      const urlRaw = rule.chapterUrl
        ? (await analyzeRule(rule.chapterUrl, { data: node, baseUrl })).value.trim()
        : '';
      if (!title || !urlRaw) continue;
      const isVip = rule.isVip
        ? (await analyzeRule(rule.isVip, { data: node, baseUrl })).value.trim() !== ''
        : undefined;
      chapters.push({
        index: runningIndex,
        title,
        url: resolveRelativeUrl(urlRaw, baseUrl),
        isVip,
      });
      runningIndex += 1;
    } catch {
      continue; // 单条目失败跳过
    }
  }
  let nextUrl = '';
  if (rule.nextTocUrl) {
    try {
      const raw = (await analyzeRule(rule.nextTocUrl, { data: html, baseUrl })).value.trim();
      if (raw) nextUrl = resolveRelativeUrl(raw, baseUrl);
    } catch {
      nextUrl = '';
    }
  }
  return { chapters, nextUrl };
}

/**
 * 拉取全书目录：tocUrl 起步，nextTocUrl 自动翻页（最多 50 页保护）。
 * 章节编号跨页连续累计；任何一页网络失败即抛 AppError('proxy')。
 */
export async function getChapterList(bookInfo: BookInfo): Promise<Chapter[]> {
  const source = await findSource(bookInfo.sourceUrl);
  if (!source?.rule?.toc) {
    throw mkError('rule', '书源不存在或缺少目录规则', { sourceUrl: bookInfo.sourceUrl });
  }
  const all: Chapter[] = [];
  let pageUrl: string = bookInfo.tocUrl || bookInfo.bookUrl;
  const visited = new Set<string>();

  for (let page = 0; page < MAX_TOC_PAGES; page++) {
    if (!pageUrl || visited.has(pageUrl)) break;
    visited.add(pageUrl);
    const res = await fetchViaProxies(pageUrl, { headers: source.headerMap, timeoutMs: 20000 });
    if (!res.ok) {
      throw mkError('proxy', res.error?.message || `目录页请求失败（第 ${page + 1} 页）`, {
        url: pageUrl,
        sourceUrl: source.bookSourceUrl,
      });
    }
    const { chapters, nextUrl } = await parseTocPage(source, res.text, pageUrl);
    for (const ch of chapters) {
      all.push({ ...ch, index: all.length });
    }
    if (!nextUrl) break;
    pageUrl = nextUrl;
  }
  if (!all.length) {
    throw mkError('parse', '目录解析为空（规则不匹配）', { url: bookInfo.tocUrl, sourceUrl: source.bookSourceUrl });
  }
  return all;
}
