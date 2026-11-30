// ============ 正文：getContent（nextContentUrl 翻页拼接，上限 5 页） ============
import { analyzeRule } from '@/engine';
import { fetchViaProxies } from '@/net/http';
import type { BookInfo, BookSource } from '@/types';
import { mkError } from '@/types';

/** nextContentUrl 翻页保护上限 */
const MAX_CONTENT_PAGES = 5;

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

/** 正文段落规范化：连续空行合并、行首尾空白去除（legado 阅读排版友好） */
function normalizeContent(text: string): string {
  return String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter((line, i, arr) => line !== '' || (i > 0 && arr[i - 1] !== ''))
    .join('\n')
    .trim();
}

/**
 * 拉取单章正文：chapterUrl 起步，nextContentUrl 自动翻页拼接（最多 5 页）。
 * 返回纯文本（\n 分段）；内容为空抛 AppError('parse')。
 */
export async function getContent(bookInfo: BookInfo, chapterUrl: string): Promise<string> {
  const source = await findSource(bookInfo.sourceUrl);
  if (!source?.rule?.content?.content) {
    throw mkError('rule', '书源不存在或缺少正文规则', { sourceUrl: bookInfo.sourceUrl });
  }
  const contentRule = source.rule.content.content;
  const nextRule = source.rule.content.nextContentUrl || '';
  const parts: string[] = [];
  let pageUrl: string = chapterUrl;
  const visited = new Set<string>();

  for (let page = 0; page < MAX_CONTENT_PAGES; page++) {
    if (!pageUrl || visited.has(pageUrl)) break;
    visited.add(pageUrl);
    const res = await fetchViaProxies(pageUrl, { headers: source.headerMap, timeoutMs: 20000 });
    if (!res.ok) {
      throw mkError('proxy', res.error?.message || `正文页请求失败（第 ${page + 1} 页）`, {
        url: pageUrl,
        sourceUrl: source.bookSourceUrl,
      });
    }
    const html = res.text;
    const out = await analyzeRule(contentRule, { data: html, baseUrl: pageUrl, textProcessing: 'text' });
    if (out.value) parts.push(out.value);

    if (!nextRule) break;
    try {
      const raw = (await analyzeRule(nextRule, { data: html, baseUrl: pageUrl })).value.trim();
      if (!raw) break;
      pageUrl = resolveNext(raw, pageUrl);
    } catch {
      break; // next 规则失败视作无下一页
    }
  }

  const content = normalizeContent(parts.join('\n'));
  if (!content) {
    throw mkError('parse', '正文解析为空（规则不匹配）', { url: chapterUrl, sourceUrl: source.bookSourceUrl });
  }
  return content;
}

/** next 页 URL 相对化（复用 engine 的 resolveRelativeUrl） */
function resolveNext(raw: string, baseUrl: string): string {
  if (/^https?:\/\//i.test(raw)) return raw;
  if (raw.startsWith('//')) return `https:${raw}`;
  try {
    return new URL(raw, baseUrl).toString();
  } catch {
    return raw;
  }
}
