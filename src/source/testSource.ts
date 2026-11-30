// ============ 源测速：testSource（搜索链路快速连通性验证） ============
import { buildSearchUrlEx, parseSearchBooks } from '@/source/search';
import type { BookSource } from '@/types';

/**
 * 书源连通性测试：走完整搜索链路（buildSearchUrl → fetchViaProxies → 规则解析），
 * 以「能否解析出 ≥1 本书」作为 ok 判定。
 * - ok:true   → detail = `搜索到 N 本`；
 * - ok:false  → detail = 具体失败原因（网络/规则）。
 */
export async function testSource(
  source: BookSource,
): Promise<{ ok: boolean; ms: number; detail: string }> {
  const startedAt = Date.now();
  try {
    if (!source.enabled) {
      return { ok: false, ms: 0, detail: '源已停用' };
    }
    if (!source.searchUrl || !source.rule?.search?.bookList) {
      return { ok: false, ms: Date.now() - startedAt, detail: '缺少 searchUrl 或 bookList 规则' };
    }
    const parsedUrl = buildSearchUrlEx(source, '我的', 1);
    const books = await parseSearchBooks(source, parsedUrl, parsedUrl.url, 15000);
    const ms = Date.now() - startedAt;
    if (books.length > 0) {
      return { ok: true, ms, detail: `搜索到 ${books.length} 本` };
    }
    return { ok: false, ms, detail: '搜索成功但解析出 0 本（规则不匹配）' };
  } catch (e) {
    const ms = Date.now() - startedAt;
    const message = e instanceof Error ? e.message : String(e);
    return { ok: false, ms, detail: message || '未知错误' };
  }
}
