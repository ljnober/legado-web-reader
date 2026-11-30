// ============ JS 规则子集沙箱 ============
// 设计原则（架构 §2.2-7）：白名单绑定 baseUrl / result / java（内含 fetch），
// 只支持 `@js:` 单表达式 / IIFE；不提供 window/document 等任意宿主能力。
// 路径来自 BookSource 内字符串本身——源码级受控，运行期不做额外词法校验。
import { toAppError } from '@/types';
import type { JsSandboxContext } from '@/engine/types';

/** 沙箱白名单网络方法：fetchViaProxies 文本直读 */
async function sandboxFetch(url: string): Promise<string> {
  const { fetchViaProxies } = await import('@/net/http');
  const res = await fetchViaProxies(String(url ?? ''), { noCache: true });
  if (!res.ok) {
    throw new Error(`sandbox fetch 失败: ${res.error?.message || '网络错误'}`);
  }
  return res.text;
}

/** java.* 工具命名空间（legado 语义子集） */
interface JavaLike {
  /** URL 相对路径补全 */
  absoluteUrl: (maybe: string, baseUrl: string) => string;
  /** 字符串截取：从 start 到 end（不含 end；end 空则取到结尾） */
  getString: (s: string, start: string, end: string) => string;
}

const javaLike: JavaLike = {
  absoluteUrl(maybe, base) {
    try {
      return new URL(String(maybe || ''), String(base || '')).toString();
    } catch {
      return String(maybe || '');
    }
  },
  getString(s, start, end) {
    const str = String(s || '');
    const i = start ? str.indexOf(String(start)) : -1;
    if (i < 0) return '';
    const from = i + String(start).length;
    if (!end) return str.slice(from);
    const j = str.indexOf(String(end), from);
    return j < 0 ? '' : str.slice(from, j);
  },
};

/**
 * JS 规则求值主入口。
 * 语法形态：
 *   1) `@js:` 后直接是表达式（如 `baseUrl + '/search?q=' + result`）；
 *   2) `@js:` 后是 IIFE（`(function(){...})()`）或箭头立即调用；
 *   3) 代码体内含多语句但最后 return（包装成 Function 主体）。
 * 绑定：baseUrl / result / java / fetch（fetch 内部走 fetchViaProxies）。
 * 返回：string 或 string[]（数组自动扁平）。
 */
export async function js(ruleBody: string, ctx: JsSandboxContext): Promise<string | string[]> {
  const body = String(ruleBody ?? '').replace(/^@js:/i, '').trim();
  if (!body) return '';
  const fn = new Function(
    'baseUrl',
    'result',
    'java',
    'fetch',
    `
    "use strict";
    return (async () => {
      ${body.includes('return') ? body : `return (${body});`}
    })();
    `,
  );
  try {
    const out = (await fn(ctx.baseUrl, ctx.result, javaLike, sandboxFetch)) as unknown;
    if (typeof out === 'string') return out;
    if (Array.isArray(out)) return out.map((v) => (typeof v === 'string' ? v : String(v)));
    if (out == null) return '';
    return String(out);
  } catch (e) {
    throw toAppError(e, 'rule');
  }
}

/** 暴露 java 工具给 engine/index（URL 补全复用） */
export { javaLike };
