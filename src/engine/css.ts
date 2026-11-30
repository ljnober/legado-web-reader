// ============ CSS / JSOUP 简写规则求值器 ============
// linkedom 0.18 内置 css-select，querySelectorAll 原生支持 attribute/contains/first-child
// 等绝大多数选择器；本模块只补 :containsOwn / :ownText（linkedom 不识别，需手动过滤）。
import { getAttr, nodeToText, parseHtml, type DomNode } from '@/engine/dom';
import { mkError } from '@/types';
import type { AnalyzeContext } from '@/engine/types';

/** 供 css.ts / xpath.ts 共享的列表求值形状 */
export interface CssListResult {
  /** 命中的节点数组（列表规则用，供上级逐节点提取字段） */
  nodes: DomNode[];
}

/** 计算 DomNode 的文本（默认 text 模式） */
function readNodeText(node: DomNode): string {
  return nodeToText(node, 'text');
}

/**
 * :containsOwn / :ownText 过滤：节点自身直接文本（不含子孙）包含指定串。
 * linkedom 不识别这两个伪类，这里手动二次过滤。
 */
function filterContainsOwn(nodes: DomNode[], needle: string): DomNode[] {
  return nodes.filter((n) => readNodeText(n).includes(needle));
}

/**
 * 剥离选择器尾部的取值段：`sel@attr` / `sel@text` / `sel@html`。
 * 返回 [纯选择器, 取值方式]。
 */
export function splitValueSelector(selector: string): { selector: string; take: string } {
  const s = String(selector ?? '').trim();
  const at = s.lastIndexOf('@');
  if (at <= 0) return { selector: s, take: 'text' };
  return { selector: s.slice(0, at).trim(), take: s.slice(at + 1).trim() || 'text' };
}

/** 按取值方式提取节点内容 */
export function extractByTake(node: DomNode, take: string): string {
  const t = (take || 'text').toLowerCase();
  switch (t) {
    case 'text':
      return readNodeText(node);
    case 'html':
      return nodeToText(node, 'html');
    case 'htmlown': {
      // own html：去掉子标签只留文本（简化实现 = textContent）
      return readNodeText(node);
    }
    case 'all':
      return nodeToText(node, 'all');
    case 'href':
    case 'src':
    case 'value':
    case 'content':
    case 'title': {
      const v = getAttr(node, t);
      return v ?? '';
    }
    default: {
      // 其余当作属性名处理（如 @data-id）
      const v = getAttr(node, take);
      return v ?? '';
    }
  }
}

/** JSOUP 简写/普通 CSS：整条规则求值为节点数组（供列表场景循环提取字段） */
export function cssSelectNodes(rule: string, ctx: AnalyzeContext): DomNode[] {
  const { selector } = splitValueSelector(rule);
  if (!selector) throw mkError('rule', '空 CSS 选择器');
  const dataStr = typeof ctx.data === 'string' ? ctx.data : String(ctx.data ?? '');
  const { document } = parseHtml(dataStr);
  let nodes: DomNode[];
  try {
    nodes = Array.from(document.querySelectorAll(selector)) as DomNode[];
  } catch (e) {
    throw mkError('rule', `CSS 选择器无效: ${selector}`, { cause: e });
  }
  // linkedom 不识别 :containsOwn/:ownText → 手动过滤
  const ownRe = /:containsown\(([^)]*)\)/i;
  const m = selector.match(ownRe);
  if (m) nodes = filterContainsOwn(nodes, m[1].trim().replace(/^['"]|['"]$/g, ''));
  return nodes;
}

/**
 * JSOUP 简写 / CSS 规则求值（analyzeRule 分派入口）。
 * - 无 @ 取值段 → 默认取 text；
 * - `sel@attr` → 取属性；`sel@text`/`sel@html` 同理。
 * - value 场景：取第一个命中节点；list 场景：逐节点字符串化。
 */
export function css(rule: string, ctx: AnalyzeContext): { value: string; list: string[] } {
  const nodes = cssSelectNodes(rule, ctx);
  const { take } = splitValueSelector(rule);
  const list = nodes.map((n) => extractByTake(n, take));
  return { value: list.length ? list[0] : '', list };
}
