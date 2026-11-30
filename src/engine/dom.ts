// ============ DOM 解析（linkedom）：HTML/XML 统一入口 ============
// linkedom 0.18 自带 css-select 引擎，querySelector/querySelectorAll 原生可用；
// 外部统一以 DomNode 类型消费节点。
import { DOMParser, parseHTML } from 'linkedom';

/** 统一 DOM 节点类型（Element / Document / Text 均可） */
export type DomNode = Element | Document | Text | Comment;

/** Element 的 attribute 属性结构（linkedom 兼容 DOM 标准） */
interface AttributedNode {
  attributes?: { name: string; value: string }[];
}

/** linkedom parseHTML 返回的 window 形状（仅取 document） */
interface ParsedWindow {
  document: Document;
}

/** 移除 HTML 注释节点（避免污染文本提取） */
function stripComments(node: Node): void {
  const walker = node.childNodes;
  for (let i = walker.length - 1; i >= 0; i--) {
    const child = walker[i];
    if (child.nodeType === 8) {
      child.parentNode?.removeChild(child);
    } else if (child.childNodes.length > 0) {
      stripComments(child);
    }
  }
}

/**
 * HTML 解析主入口：linkedom parseHTML。
 * 每次调用返回独立文档（无缓存），避免多源并发互染。
 */
export function parseHtml(html: string): ParsedWindow {
  return parseHTML(String(html ?? ''));
}

/**
 * XML 解析：linkedom DOMParser（text/xml 严格解析，voidElements 全部允许自闭合）。
 * 解析失败（parsererror）时回退 HTML 解析以保证容错。
 */
export function parseXml(xml: string): Document {
  const s = String(xml ?? '');
  try {
    const doc = new DOMParser().parseFromString(s, 'text/xml');
    const hasParserError = !!doc.querySelector?.('parsererror');
    if (!hasParserError) return doc as unknown as Document;
  } catch {
    /* 严格解析失败 → 回退 HTML 模式 */
  }
  return parseHTML(s).document;
}

/** 取节点属性值（无该属性返回 null） */
export function getAttr(node: unknown, attrName: string): string | null {
  const el = node as AttributedNode | null;
  if (!el || typeof el !== 'object') return null;
  const attrs = el.attributes;
  if (!attrs || typeof attrs.length !== 'number') return null;
  for (let i = 0; i < attrs.length; i++) {
    const a = attrs[i];
    if (a && a.name === attrName) return a.value ?? null;
  }
  return null;
}

/** 依据 ctx.textProcessing 后处理（'text' 去标签 / 'html' 保留 innerHTML / 'all' 原样） */
export function nodeToText(node: unknown, textProcessing?: 'text' | 'all' | 'html'): string {
  const el = node as
    | { textContent?: string | null; innerHTML?: string | null; toString?: () => string }
    | null;
  if (!el) return '';
  if (textProcessing === 'html') {
    const ih = el.innerHTML;
    if (typeof ih === 'string') return ih;
  }
  const tc = el.textContent;
  if (typeof tc === 'string') return tc;
  if (typeof el.toString === 'function') return el.toString();
  return '';
}

export { stripComments };
