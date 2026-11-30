// ============ 本地 EPUB 导入：jszip + container.xml → OPF → spine 顺序提取（包 B） ============
// 冻结签名见 src/import/types.ts（parseEpub）。纯函数核心 buildParsedBook 单测覆盖。

import { mkError, toAppError } from '@/types';
import type { Chapter, ParsedLocalBook } from '@/types';
import type { ParseEpubResult } from '@/import/types';

/** EPUB 内部路径规范化：./ 与 ../ 相对段解析（zip 内不含 ..，防御性处理） */
export function resolveZipPath(baseDir: string, href: string): string {
  const clean = href.replace(/\\/g, '/').split('#')[0];
  const parts = (baseDir ? `${baseDir}/${clean}` : clean).split('/');
  const out: string[] = [];
  for (const p of parts) {
    if (p === '' || p === '.') continue;
    if (p === '..') out.pop();
    else out.push(p);
  }
  return out.join('/');
}

/** 一个 zip 内路径的所在目录（尾含 /） */
function dirOf(path: string): string {
  const i = path.lastIndexOf('/');
  return i >= 0 ? path.slice(0, i + 1) : '';
}

/** OPF 解析产物 */
interface OpfInfo {
  opfPath: string;
  manifest: Map<string, string>; // id → href（绝对 zip 路径）
  spineRefs: string[]; // idref 按文档顺序
  metadata: { title?: string; creator?: string; description?: string; subject?: string };
}

/** XML 元素/属性名命名空间剥离（dc:title → title） */
function localName(tag: string): string {
  const i = tag.indexOf(':');
  return i >= 0 ? tag.slice(i + 1) : tag;
}

/**
 * 极简 XML 结构化解析：不支持嵌套同名元素与属性内转义歧义，
 * 用于 container/OPF 这类机器生成的元数据文件（EPUB 规范保证结构规整）。
 */
function parseXmlDoc(xml: string): { children: XmlNode[] } {
  let rest = xml;
  // 剥 XML 声明 / DOCTYPE / 注释
  rest = rest
    .replace(/<\?[\s\S]*?\?>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<!DOCTYPE[\s\S]*?>/i, '');
  const root = parseChildren(rest);
  return { children: root.nodes };
}

interface XmlNode {
  tag: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

/** 递归解析一段 XML 片段，返回 { 解析后的节点数组, 剩余未消费文本 } */
function parseChildren(src: string): { nodes: XmlNode[]; rest: string } {
  const nodes: XmlNode[] = [];
  let s = src;
  for (;;) {
    const lt = s.indexOf('<');
    if (lt < 0) return { nodes, rest: s }; // 纯文本尾巴
    s = s.slice(lt);
    if (s.startsWith('</')) {
      // 闭合标签：交给上层消费
      return { nodes, rest: s };
    }
    if (s.startsWith('<!') || s.startsWith('<?')) {
      // 声明/CDATA 段：跳过
      const gt = s.indexOf('>');
      if (gt < 0) return { nodes, rest: '' };
      s = s.slice(gt + 1);
      continue;
    }
    const gt = findTagEnd(s);
    if (gt < 0) return { nodes, rest: '' }; // 畸形 XML：截断
    const tagText = s.slice(1, gt);
    const selfClosing = tagText.endsWith('/');
    const inner = selfClosing ? tagText.slice(0, -1) : tagText;
    const { tag, attrs } = parseTagHeader(inner);
    const node: XmlNode = { tag, attrs, children: [], text: '' };
    s = s.slice(gt + 1);
    if (!selfClosing) {
      const closeTag = `</${tag}>`;
      const closeIdx = s.indexOf(closeTag);
      const segment = closeIdx < 0 ? s : s.slice(0, closeIdx);
      s = closeIdx < 0 ? '' : s.slice(closeIdx + closeTag.length);
      // 直接文本 = 第一个子标签之前的内容（混合内容时深层文本留在子节点里）
      const firstLt = segment.indexOf('<');
      node.text = (firstLt < 0 ? segment : segment.slice(0, firstLt)).trim();
      if (firstLt >= 0) node.children = parseChildren(segment.slice(firstLt)).nodes;
    }
    nodes.push(node);
  }
}

/** 找到标签头结束的 '>' 位置（跳过属性值中的 '>'） */
function findTagEnd(s: string): number {
  let quote = '';
  for (let i = 1; i < s.length; i += 1) {
    const c = s[i];
    if (quote) {
      if (c === quote) quote = '';
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === '>') {
      return i;
    }
  }
  return -1;
}

/** 标签头：tag 名 + 属性表（值去引号，HTML 实体不处理——EPUB 元数据不需要） */
function parseTagHeader(inner: string): { tag: string; attrs: Record<string, string> } {
  const m = inner.match(/^([^\s]+)\s*([\s\S]*)$/);
  const tag = m ? m[1] : inner;
  const attrs: Record<string, string> = {};
  const rest = m ? m[2] : '';
  const attrRe = /([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
  let am: RegExpExecArray | null;
  while ((am = attrRe.exec(rest)) !== null) {
    attrs[am[1]] = am[3] !== undefined ? am[3] : am[4];
  }
  return { tag, attrs };
}

/** 深度优先找第一个匹配 tag 的节点（localName 匹配） */
function findFirst(nodes: XmlNode[], name: string): XmlNode | null {
  for (const n of nodes) {
    if (localName(n.tag) === name) return n;
    const deep = findFirst(n.children, name);
    if (deep) return deep;
  }
  return null;
}

/** 找全部匹配 tag 的节点（深度优先） */
function findAll(nodes: XmlNode[], name: string): XmlNode[] {
  const out: XmlNode[] = [];
  for (const n of nodes) {
    if (localName(n.tag) === name) out.push(n);
    out.push(...findAll(n.children, name));
  }
  return out;
}

/** XML 实体反转义（文本节点用） */
function xmlDecode(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_m, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&amp;/g, '&');
}

/** 解析 META-INF/container.xml → rootfile 全路径 */
function parseContainerXml(xml: string): string | null {
  const { children } = parseXmlDoc(xml);
  const rootfiles = findFirst(children, 'rootfiles');
  if (!rootfiles) return null;
  const rootfile = findFirst(rootfiles.children, 'rootfile');
  return rootfile ? rootfile.attrs['full-path'] ?? null : null;
}

/** 解析 OPF → manifest/spine/metadata */
function parseOpf(xml: string, opfPath: string): OpfInfo | null {
  const { children } = parseXmlDoc(xml);
  const baseDir = dirOf(opfPath);
  const manifestNode = findFirst(children, 'manifest');
  if (!manifestNode) return null;
  const manifest = new Map<string, string>();
  for (const item of manifestNode.children) {
    if (localName(item.tag) !== 'item') continue;
    const { id, href } = item.attrs;
    if (id && href) manifest.set(id, resolveZipPath(baseDir, href));
  }
  const spineNode = findFirst(children, 'spine');
  if (!spineNode) return null;
  const spineRefs = spineNode.children
    .filter((c) => localName(c.tag) === 'itemref')
    .map((c) => c.attrs['idref'] ?? '')
    .filter((r) => r.length > 0);
  const metaNode = findFirst(children, 'metadata');
  const metadata: OpfInfo['metadata'] = {};
  if (metaNode) {
    const title = findFirst(metaNode.children, 'title');
    const creator = findFirst(metaNode.children, 'creator');
    const description = findFirst(metaNode.children, 'description');
    const subject = findFirst(metaNode.children, 'subject');
    if (title?.text) metadata.title = xmlDecode(title.text).trim();
    if (creator?.text) metadata.creator = xmlDecode(creator.text).trim();
    if (description?.text) metadata.description = xmlDecode(description.text).trim();
    if (subject?.text) metadata.subject = xmlDecode(subject.text).trim();
  }
  return { opfPath, manifest, spineRefs, metadata };
}

/**
 * XHTML 内容 → 纯文本。
 * 流程：剥 head/script/style → 块级标签边界转换行 → 剥全部标签 → 实体反转义 → 空行收敛。
 */
export function htmlToPlainText(html: string): string {
  let s = html;
  s = s.replace(/<head[\s\S]*?<\/head>/gi, '');
  s = s.replace(/<(script|style|svg)[\s\S]*?<\/\1>/gi, '');
  const blockBoundaries =
    /<\/?(?:p|div|br|hr|h[1-6]|li|ul|ol|blockquote|section|article|tr|table|pre|figcaption)\b[^>]*>/gi;
  s = s.replace(blockBoundaries, '\n');
  s = s.replace(/<[^>]+>/g, '');
  s = xmlDecode(s);
  const lines = s
    .split(/\r\n|\r|\n/)
    .map((l) => l.replace(/[\t\u00a0\u3000]+/g, ' ').replace(/\s+$/, ''))
    .filter((l) => l.length > 0);
  return lines.join('\n\n');
}

/** spine 提取产物 → ParsedLocalBook（title/creator 缺省时回退文件名） */
export function buildParsedBook(
  spineTexts: { title: string; text: string }[],
  meta: { title?: string; creator?: string; description?: string; subject?: string },
  fileName: string,
  coverUrl: string,
): ParsedLocalBook {
  const chapters: Chapter[] = [];
  const contents: string[] = [];
  let idx = 0;
  for (const { title, text } of spineTexts) {
    const plain = text.trim();
    if (!plain) continue; // spine 中的空页（封面页/空导航页）跳过
    chapters.push({ index: idx, title, url: '' });
    contents.push(plain);
    idx += 1;
  }
  if (chapters.length === 0) {
    // spine 全空（畸形书）：整本兜底单章
    chapters.push({ index: 0, title: '全文', url: '' });
    contents.push('');
  }
  const fallbackName = fileName.replace(/\.epub$/i, '').trim() || '未命名';
  const kindParts = ['本地', 'EPUB'];
  if (meta.subject) kindParts.push(meta.subject);
  return {
    name: meta.title || fallbackName,
    author: meta.creator || '',
    chapters,
    contents,
    coverUrl,
    intro: meta.description || `本地 EPUB，共 ${chapters.length} 章`,
    kind: kindParts.join(' · '),
  };
}

const TEXT_EXT_RE = /\.(x?html?|htm)$/i;

/** EPUB 导入冻结入口 */
export async function parseEpub(file: File): Promise<ParseEpubResult> {
  try {
    const JSZip = (await import('jszip')).default;
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    const containerFile = zip.file('META-INF/container.xml');
    if (!containerFile) {
      return { error: mkError('parse', 'EPUB 缺少 META-INF/container.xml', { url: file.name }) };
    }
    const containerXml = await containerFile.async('string');
    const opfPath = parseContainerXml(containerXml);
    if (!opfPath) {
      return { error: mkError('parse', 'container.xml 中未找到 rootfile', { url: file.name }) };
    }
    const opfFile = zip.file(opfPath);
    if (!opfFile) {
      return { error: mkError('parse', `OPF 文件不存在: ${opfPath}`, { url: file.name }) };
    }
    const opf = parseOpf(await opfFile.async('string'), opfPath);
    if (!opf) {
      return { error: mkError('parse', 'OPF 解析失败（缺 manifest/spine）', { url: file.name }) };
    }

    // 封面：cover image 直接命中，或 meta[name=cover] → manifest id（detail 层是纯函数，导入层用 zip 真值）
    let coverUrl = '';
    const coverItem = zip.file(/^cover\.(png|jpe?g|gif|webp)$/i)[0];
    if (coverItem) coverUrl = coverItem.name;

    const spineTexts: { title: string; text: string }[] = [];
    for (const idref of opf.spineRefs) {
      const href = opf.manifest.get(idref);
      if (!href) continue;
      if (!TEXT_EXT_RE.test(href)) continue; // 只处理 XHTML 文档项
      const f = zip.file(href);
      if (!f) continue;
      const raw = await f.async('string');
      const title =
        extractHtmlTitle(raw) || `第 ${spineTexts.length + 1} 节`;
      spineTexts.push({ title, text: htmlToPlainText(raw) });
    }
    if (spineTexts.length === 0) {
      return { error: mkError('parse', 'spine 中未提取到任何章节内容', { url: file.name }) };
    }
    const book = buildParsedBook(spineTexts, opf.metadata, file.name, coverUrl);
    return { book };
  } catch (e) {
    return { error: toAppError(e, 'parse') };
  }
}

/** <title> 或第一个 <h1>-<h6> 文本 */
function extractHtmlTitle(html: string): string {
  const t = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (t && t[1].trim()) return xmlDecode(t[1].replace(/<[^>]+>/g, '')).trim().slice(0, 64);
  const h = html.match(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/i);
  if (h && h[1].trim()) return xmlDecode(h[1].replace(/<[^>]+>/g, '')).trim().slice(0, 64);
  return '';
}

/** 仅供测试脚本使用的内部纯函数出口（不影响冻结接口 parseTxt/parseEpub） */
export const epubInternals = { parseXmlDoc, parseContainerXml, parseOpf };
