// ============ 本地 TXT 导入：编码探测 + 章节正则识别（包 B） ============
// 冻结签名见 src/import/types.ts（parseTxt）。纯函数核心 decodeTxt/parseTxtStructure 单测覆盖。

import { mkError, toAppError } from '@/types';
import type { Chapter, ParsedLocalBook } from '@/types';
import type { ParseTxtResult } from '@/import/types';

/** BOM → 字节直判表（TS 字面量数组在 ES2020 目标下不会被收窄为 string[]） */
const BOM_TABLE: ReadonlyArray<readonly [number[], string]> = [
  [[0xef, 0xbb, 0xbf], 'utf-8'],
  [[0xff, 0xfe], 'utf-16le'],
  [[0xfe, 0xff], 'utf-16be'],
];

/** 章节标题正则库（顺序即优先级） */
const CHAPTER_PATTERNS: RegExp[] = [
  // 第X章/卷/节/回 + （可选分隔符 + 副题）；章节词后必须是分隔符或行尾，避免「第三章正文，共三章。」误命中
  /^第\s*[0-9０-９一二三四五六七八九十百千万零两]+\s*[章卷节回集部篇](?:\s*[：:·.,、\-—~(（【\[]\s*.{0,60}|\s+.{0,60})?$/,
  /^第\s*[0-9０-９]+\s*[:：.\-_.]\s*\S.{0,60}$/,
  // 含 Unicode 罗马数字（Ⅰ-Ⅻ）
  /^[Cc]hapter\s+[0-9ⅰ-ⅿivxIVXⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩⅪⅫ]+(\s*[.:：\-—]?\s*\S.{0,60})?$/,
  /^\[\s*第?\s*[0-9０-９一二三四五六七八九十百千]+\s*[章回节]\s*\]\s*.{0,60}$/,
  /^\(?\s*[0-9０-９一二三四五六七八九十]{1,4}\s*\)?\s*$|^【?\s*[0-9０-９一二三四五六七八九十]{1,4}\s*】?\s*$/,
];

/** 纯数字/中文数字章节（独立行标题，如 “1234” 或 “一千零一”） */
const BARE_NUMBER_LINE = /^[0-9０-９一二三四五六七八九十百千万零两]{1,7}$/;

/** 去掉行首空白后是否是章节标题 */
function matchChapterTitle(line: string): boolean {
  const t = line.replace(/^\s+/, '').replace(/\s+$/, '');
  if (!t || t.length > 64) return false;
  if (BARE_NUMBER_LINE.test(t) && t.length <= 5) return false; // 纯数字孤行过短，多为分隔符
  return CHAPTER_PATTERNS.some((re) => re.test(t));
}

/** 文件名去掉扩展名作为书名 */
export function fileNameToBookName(fileName: string): string {
  const base = fileName.replace(/\.txt$/i, '').trim();
  return base || '未命名';
}

/**
 * 编码探测启发式（决策 §2.2-6）：
 * BOM 显式声明 → UTF-8 严格解码（失败即 GBK）→ GBK 兜底；字节数为奇数时优先 GBK。
 */
export function detectEncoding(bytes: Uint8Array): string {
  // 1) BOM
  for (const [prefix, enc] of BOM_TABLE) {
    let hit = true;
    for (let i = 0; i < prefix.length; i += 1) {
      if (bytes[i] !== prefix[i]) {
        hit = false;
        break;
      }
    }
    if (hit) return enc;
  }
  // 2) 奇数字节：UTF-16 已被 BOM 排除，多字节中文编码概率高
  if (bytes.length % 2 === 1) return 'gbk';
  // 3) UTF-8 严格解码失败 → GBK
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return 'utf-8';
  } catch {
    return 'gbk';
  }
}

/** 按探测结果解码为字符串（BOM 前缀剥离） */
export function decodeTxt(bytes: Uint8Array): { text: string; encoding: string } {
  const encoding = detectEncoding(bytes);
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(encoding, { fatal: encoding !== 'gbk' });
  } catch {
    decoder = new TextDecoder('utf-8'); // 环境不支持该编码标签时兜底
  }
  let text: string;
  try {
    text = decoder.decode(bytes);
  } catch {
    text = new TextDecoder('utf-8').decode(bytes); // fatal 失败兜底
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1); // 剥 U+FEFF BOM 残留
  return { text, encoding };
}

/**
 * 章节结构识别：
 * 命中 ≥2 条标题行 → 以命中行为切分点；否则整本书单章（title='全文'）。
 */
export function parseTxtStructure(
  text: string,
): { chapters: Chapter[]; contents: string[] } {
  const lines = text.split(/\r\n|\r|\n/);
  const hitIdx: number[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (matchChapterTitle(lines[i])) hitIdx.push(i);
  }
  const chapters: Chapter[] = [];
  const contents: string[] = [];
  if (hitIdx.length < 2) {
    // 无结构或仅 1 个命中（防误判）：整本单章
    chapters.push({ index: 0, title: '全文', url: '' });
    contents.push(text.trim());
    return { chapters, contents };
  }
  for (let k = 0; k < hitIdx.length; k += 1) {
    const start = hitIdx[k];
    const end = k + 1 < hitIdx.length ? hitIdx[k + 1] : lines.length;
    const title = lines[start].replace(/^\s+|\s+$/g, '').slice(0, 64);
    const body = lines.slice(start + 1, end).join('\n').trim();
    chapters.push({ index: k, title, url: '' });
    contents.push(body);
  }
  return { chapters, contents };
}

/** TXT 导入冻结入口（File → 解析 → ParsedLocalBook） */
export async function parseTxt(file: File): Promise<ParseTxtResult> {
  try {
    if (file.size === 0) {
      return { error: mkError('parse', 'TXT 文件为空', { url: file.name }) };
    }
    const buf = await file.arrayBuffer();
    const { text, encoding } = decodeTxt(new Uint8Array(buf));
    const trimmed = text.trim();
    if (!trimmed) {
      return { error: mkError('parse', 'TXT 内容解码后为空', { url: file.name }) };
    }
    const { chapters, contents } = parseTxtStructure(trimmed);
    const book: ParsedLocalBook = {
      name: fileNameToBookName(file.name),
      author: '',
      chapters,
      contents,
      coverUrl: '',
      intro: `本地 TXT（${encoding.toUpperCase()} 编码），共 ${chapters.length} 章`,
      kind: '本地',
    };
    return { book };
  } catch (e) {
    return { error: toAppError(e, 'parse') };
  }
}
