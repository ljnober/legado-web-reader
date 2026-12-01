// ============ JS 规则子集沙箱 ============
// 设计原则（架构 §2.2-7）：白名单绑定 baseUrl / result / key / page / java / fetch / cookie，
// 支持 `@js:` 与 `<js>` 两种包裹：单表达式、IIFE、多语句（末条表达式或 result 作为返回值）。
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

/** java.* 工具命名空间（legado 语义子集）；不支持的能力以空实现避免整源报错 */
interface JavaLike {
  /** URL 相对路径补全 */
  absoluteUrl: (maybe: string, baseUrl: string) => string;
  /** 字符串截取：从 start 到 end（不含 end；end 空则取到结尾） */
  getString: (s: string, start: string, end: string) => string;
  /** legado java.put：脚本内暂存变量（搜索 URL 求值只关心返回值，存内存即可） */
  put: (name: string, value: unknown) => void;
  /** legado java.ajax：GET 取文本 */
  ajax: (url: string) => Promise<string>;
  /** 无法在纯前端弹出的提示：空实现 */
  longToast: (message: string) => void;
  /** 无法在纯前端拉起浏览器验证：空实现（该源后续请求可能失败，但不拖垮整轮搜索） */
  startBrowserAwait: (url: string, tip?: string) => void;
}

/** java.put 的进程内暂存（不需要跨搜索保留） */
const javaStore = new Map<string, unknown>();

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
  put(name, value) {
    javaStore.set(String(name), value);
  },
  ajax(url) {
    return sandboxFetch(url);
  },
  longToast() {
    // 纯前端无原生 toast，空实现
  },
  startBrowserAwait() {
    // 纯前端无法拉起内置浏览器，空实现
  },
};

/** legado cookie 对象的最小空实现（搜索 URL 脚本常直接调 removeCookie） */
const cookieStub = {
  removeCookie() {},
  getCookie() {
    return '';
  },
  setCookie() {},
};

/** 去掉 @js: / <js> 包裹与尾部 </js>（兼容 <js>@js:...</js> 嵌套） */
function stripWrapper(raw: string): string {
  let body = String(raw ?? '').trim();
  for (let i = 0; i < 3; i++) {
    const next = body
      .replace(/^\s*@js:/i, '')
      .replace(/^\s*<js>/i, '')
      .replace(/<\/js>\s*$/i, '')
      .trim();
    if (next === body) break;
    body = next;
  }
  return body;
}

/**
 * JS 规则求值主入口。
 * 语法形态：
 *   1) `@js:` 后直接是表达式（如 `baseUrl + '/search?q=' + result`）；
 *   2) `@js:` 后是 IIFE（`(function(){...})()`）或箭头立即调用；
 *   3) 代码体内含多语句但最后 return / 末条表达式 / result 赋值。
 * 绑定：baseUrl / result / key / page / java / fetch / cookie。
 * 返回：string 或 string[]（数组自动扁平）。
 * 注意：不使用 strict mode——legado 书源普遍直接给未声明变量赋值（如 `url=...`）。
 */
export async function js(ruleBody: string, ctx: JsSandboxContext): Promise<string | string[]> {
  const body = stripWrapper(ruleBody);
  if (!body) return '';
  // <js>https://...</js> 这类纯地址包裹：直接当字符串返回
  if (/^https?:\/\//i.test(body) && !/[\n;]/.test(body)) return body;

  const paramNames = ['baseUrl', 'result', 'key', 'page', 'java', 'fetch', 'cookie'];
  const paramValues = [
    ctx.baseUrl,
    ctx.result,
    ctx.key ?? '',
    ctx.page ?? 1,
    javaLike,
    ctx.fetch ?? sandboxFetch,
    cookieStub,
  ];

  // 单表达式优先；多语句则按「显式 return → 末条表达式/result → 裸函数体」依次尝试编译。
  // 只做编译期选择，避免同一脚本被执行多次产生重复网络请求。
  const lastLine = body
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .pop()?.replace(/;$/, '');
  // legado 脚本常见收尾：单表达式、末条表达式、给 result 赋值、显式 return。
  // 按编译期优先级选择一种，避免同一脚本重复执行导致重复网络请求。
  const variants: string[] = [`return (${body});`];
  const lastLineVariant = lastLine && lastLine !== body && !/^[}{]/.test(lastLine)
    ? `${body}\nreturn (${lastLine});`
    : '';
  if (lastLineVariant) variants.push(lastLineVariant);
  // 函数体内含 return 但顶层没有 return 时，裸函数体优先于 result 兜底
  if (/\breturn\b/.test(body)) variants.push(body);
  variants.push(`${body}\nreturn typeof result !== 'undefined' ? result : undefined;`);
  variants.push(body);

  let fn: ((...args: unknown[]) => Promise<unknown>) | null = null;
  for (const source of variants) {
    try {
      const candidate = new Function(...paramNames, `return (async () => {\n${source}\n})();`);
      fn = candidate as (...args: unknown[]) => Promise<unknown>;
      break;
    } catch {
      // 当前形态不是合法 JS，继续下一种
    }
  }
  if (!fn) throw toAppError(new Error('JS 规则语法错误'), 'rule');

  try {
    const out = await fn(...paramValues);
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
