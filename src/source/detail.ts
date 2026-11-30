// ============ 详情页：getBookInfo（失败回退 input 字段） ============
import { analyzeRule, resolveRelativeUrl } from '@/engine';
import type { BookInfoInput } from '@/engine/types';
import { fetchViaProxies } from '@/net/http';
import type { BookInfo, BookSource } from '@/types';
import { lsGetJSON, makeBookKey } from '@/types';

/**
 * 从源拉取书籍详情。
 * 流程：fetchViaProxies(bookUrl) → ruleBookInfo 逐字段解析 → 合并 input 已知字段。
 * 失败（网络/规则）时回退：以 input 字段 + bookUrl 兜底构造 BookInfo，不 throw。
 */
export async function getBookInfo(input: BookInfoInput): Promise<BookInfo> {
  const { sourceUrl, bookUrl } = input;
  const bookKey = makeBookKey(sourceUrl, bookUrl);

  const source = findSource(sourceUrl);
  const rule = source?.rule?.bookInfo;

  const fallback = (): BookInfo => ({
    bookKey,
    sourceUrl,
    bookUrl,
    tocUrl: bookUrl,
    name: input.name || '未知书名',
    author: input.author || '',
    kind: '',
    coverUrl: input.coverUrl || '',
    intro: input.intro || '',
    latestChapter: '',
  });

  if (!source || !rule) return fallback();

  const res = await fetchViaProxies(bookUrl, { headers: source.headerMap, timeoutMs: 20000 });
  if (!res.ok) {
    // 网络失败：不 throw（详情页可展示已知名），回退 input
    return fallback();
  }
  const html = res.text;
  const baseUrl = bookUrl;

  /** 单字段求值（失败返回 ''，不中断整体） */
  const field = async (r: string | undefined): Promise<string> => {
    if (!r) return '';
    try {
      const out = await analyzeRule(r, { data: html, baseUrl });
      return out.value.trim();
    } catch {
      return '';
    }
  };

  const name = (await field(rule.name)) || input.name || '';
  const author = (await field(rule.author)) || input.author || '';
  const kind = await field(rule.kind);
  const coverRaw = (await field(rule.coverUrl)) || input.coverUrl || '';
  const intro = (await field(rule.intro)) || input.intro || '';
  const lastChapter = await field(rule.lastChapter);
  const tocRaw = (await field(rule.tocUrl)) || '';

  return {
    bookKey,
    sourceUrl,
    bookUrl,
    tocUrl: tocRaw ? resolveRelativeUrl(tocRaw, baseUrl) : bookUrl,
    name: name || '未知书名',
    author,
    kind,
    coverUrl: coverRaw ? resolveRelativeUrl(coverRaw, baseUrl) : '',
    intro,
    latestChapter: lastChapter,
  };
}

/** 按 bookSourceUrl 查找书源（直读 localStorage 主存储，lw:sources 由包 B 维护） */
function findSource(sourceUrl: string): BookSource | null {
  try {
    const list = lsGetJSON<BookSource[]>('sources', []);
    return list.find((s) => s.bookSourceUrl === sourceUrl) || null;
  } catch {
    return null;
  }
}
