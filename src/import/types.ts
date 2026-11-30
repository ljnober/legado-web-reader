// ============ 本地导入冻结接口 ============
import type { BookshelfItem, ParsedLocalBook, AppError } from '@/types';

export interface ParseTxtResult {
  book?: ParsedLocalBook;
  error?: AppError;
}

export interface ParseEpubResult {
  book?: ParsedLocalBook;
  error?: AppError;
}

/** TXT 导入：chardet 编码探测 + 章节正则识别 */
export function parseTxt(file: File): Promise<ParseTxtResult> {
  throw new Error('implemented by package B');
}

/** EPUB 导入：jszip 解析 + spine 顺序提取 */
export function parseEpub(file: File): Promise<ParseEpubResult> {
  throw new Error('implemented by package B');
}

export type { BookshelfItem };
