// ============ XPath 求值器 ============
// linkedom 0.18 未实现 document.evaluate（自研 XPath 引擎约 300 行），
// 本模块内置迷你求值器，覆盖 legado 书源常见的绝对/相对路径 + 谓词 + text()/@attr 组合。
import { getAttr, nodeToText, parseXml, type DomNode } from '@/engine/dom';
import { mkError } from '@/types';
import type { AnalyzeContext } from '@/engine/types';

/** 迷你 XPath 上下文节点（仅元素/文档；linkedom Text 不参与路径步进） */
type CtxNode = Element | Document;

/** 解析后的 XPath 步进 */
interface Step {
  axis: 'child' | 'descendant';
  /** '*' = 通配 */
  name: string;
  /** 谓词：位置（1 起）或 [@attr="v"] / [text()="v"] */
  position?: number;
  attrEq?: { name: string; value: string };
  textEq?: string;
}

/** 解析谓词字符串（`@attr="v"` / `text()="v"` / 位置数字） */
function parsePredicateContent(content: string): Partial<Step> {
  const c = content.trim();
  if (/^\d+$/.test(c)) return { position: parseInt(c, 10) };
  const attrM = c.match(/^@([\w-]+)\s*=\s*["'](.*)["']$/);
  if (attrM) return { attrEq: { name: attrM[1], value: attrSafeUnescape(attrM[2]) } };
  const textM = c.match(/^text\(\)\s*=\s*["'](.*)["']$/);
  if (textM) return { textEq: attrSafeUnescape(textM[1]) };
  return {};
}

function attrSafeUnescape(s: string): string {
  return s.replace(/&quot;/g, '"').replace(/&apos;/g, "'");
}

/** 解析单个步进 token，如 `book[@category="novel"]` / `*` / `title[2]` */
function parseStep(token: string, axis: Step['axis'] = 'child'): Step {
  const step: Step = { axis, name: '*' };
  const bracket = token.indexOf('[');
  let head = token;
  let preds: string[] = [];
  if (bracket >= 0) {
    head = token.slice(0, bracket);
    const predStr = token.slice(bracket);
    const re = /\[([^\]]*)\]/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(predStr)) !== null) preds.push(m[1]);
  }
  if (head === '*' || head === '') {
    step.name = '*';
  } else if (/^[\w-]+$/.test(head)) {
    step.name = head;
  } else {
    throw mkError('rule', `不支持的 XPath 步进: ${token}`);
  }
  for (const p of preds) {
    const f = parsePredicateContent(p);
    if (f.position !== undefined) step.position = f.position;
    if (f.attrEq) step.attrEq = f.attrEq;
    if (f.textEq !== undefined) step.textEq = f.textEq;
  }
  return step;
}

/** 对当前节点集应用单步进 */
function applyStep(nodes: CtxNode[], step: Step): CtxNode[] {
  const out: CtxNode[] = [];
  for (const node of nodes) {
    let candidates: Element[];
    if (step.axis === 'descendant') {
      // // 语义：自身 + 全部后代（文档步进时 node 为 Document，querySelectorAll 同样有效）
      const self = node.nodeType === 1 ? [node as Element] : [];
      candidates = self.concat(Array.from(node.querySelectorAll('*')));
    } else {
      const kids = node.children;
      candidates = kids ? Array.from(kids) : [];
    }
    let matched = candidates.filter((c) => {
      const tag = (c.tagName || '').toLowerCase();
      if (step.name !== '*' && tag !== step.name.toLowerCase()) return false;
      if (step.attrEq && getAttr(c, step.attrEq.name) !== step.attrEq.value) return false;
      if (step.textEq !== undefined && nodeToText(c, 'text').trim() !== step.textEq) return false;
      return true;
    });
    if (step.position !== undefined) {
      matched = matched.slice(step.position - 1, step.position);
    }
    out.push(...matched);
  }
  return out;
}

/** 取值段类型 */
type TakeSpec = { kind: 'text' } | { kind: 'attr'; name: string } | { kind: 'node' };

/** 剥离并识别尾部取值段：text() / @attr */
function extractTake(expr: string): { body: string; take: TakeSpec } {
  const textM = expr.match(/\/text\(\)\s*$/);
  if (textM && textM.index !== undefined) {
    return { body: expr.slice(0, textM.index), take: { kind: 'text' } };
  }
  const attrM = expr.match(/\/@([\w-]+)\s*$/);
  if (attrM && attrM.index !== undefined) {
    return { body: expr.slice(0, attrM.index), take: { kind: 'attr', name: attrM[1] } };
  }
  return { body: expr, take: { kind: 'node' } };
}

/**
 * 迷你 XPath 求值：支持 `/`、`//`、`*`、`[n]`、`[@a="b"]`、`[text()="b"]` 与尾部 text()/@attr。
 * 不支持轴（ancestor/following 等）与函数（position()/last() 等）——legado 书源罕用。
 */
export function xpath(rule: string, ctx: AnalyzeContext): { value: string; list: string[] } {
  const expr = String(rule ?? '').trim();
  if (!expr) throw mkError('rule', '空 XPath 表达式');
  const dataStr = typeof ctx.data === 'string' ? ctx.data : String(ctx.data ?? '');
  const doc = parseXml(dataStr);
  const { body, take } = extractTake(expr);

  let nodes: CtxNode[];
  if (body.startsWith('/')) {
    // 绝对路径：从文档根开始
    let cur: CtxNode[] = [doc as unknown as CtxNode];
    const isDescendant = body.startsWith('//');
    const parts = body.replace(/^\/+/, '').split('/').filter((p) => p.trim() !== '');
    for (let i = 0; i < parts.length; i++) {
      const step = parseStep(parts[i].trim(), i === 0 && isDescendant ? 'descendant' : 'child');
      cur = applyStep(cur, step);
    }
    nodes = cur;
  } else {
    throw mkError('rule', `XPath 必须以 / 或 // 开头: ${expr}`);
  }

  const list = nodes.map((n) => {
    if (take.kind === 'text') return nodeToText(n, 'text');
    if (take.kind === 'attr') return getAttr(n, take.name) ?? '';
    return nodeToText(n, 'text');
  });
  return { value: list.length ? list[0] : '', list };
}
