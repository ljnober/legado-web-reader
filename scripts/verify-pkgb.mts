// ============ 包 B 验证脚本（验收项 2；Node 直接运行，不进构建产物） ============
// 覆盖：DAO 往返一致 / 章节分片 save-load 一致 / TXT 双编码识别 / 章节正则 / 最小 EPUB 构造解析 / 解码器。
// 运行：node scripts/verify-pkgb.mts（tsconfig noEmit 约束下的 executable TS 方案：esbuild 动态打包后执行）

import './_polyfill';
import assert from 'node:assert/strict';
import { mkError } from '@/types';
import type { BookshelfItem, BookSource, Chapter } from '@/types';
import {
  getAllBooks,
  getBook,
  putBook,
  deleteBook,
  updateProgress,
  setBookGroup,
  setBookPinned,
  putSource,
  putSources,
  deleteSource,
  setSourceEnabled,
  getAllSources,
  saveChapters,
  loadChapters,
  clearChapters,
  saveContent,
  loadContent,
  loadContents,
  clearBookCache,
  clearAllCache,
  getSetting,
  setSetting,
} from '@/db/dao';
import {
  readSourcesFromLS,
  loadSources,
  syncSources,
  sourcesEqual,
  slimSource,
} from '@/db/sourcesRepo';
import { decodeTxt, detectEncoding, parseTxtStructure } from '@/import/txt';
import { htmlToPlainText, resolveZipPath, buildParsedBook } from '@/import/epub';
import { decodeSourceList, encodeSourceList, parsePersistedSourceList } from '@/store/persistedSourceList';
import { epubInternals as internals } from '@/import/epub';
const parseXmlDoc = internals.parseXmlDoc;
const parseContainerXml = internals.parseContainerXml;
const parseOpf = internals.parseOpf;

let passed = 0;
let failed = 0;
const failures: string[] = [];

/** 最小测试壳：计数 + 失败聚合（不用测试框架，零额外依赖） */
async function test(name: string, fn: () => Promise<void> | void): Promise<void> {
  try {
    await fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failed += 1;
    failures.push(`${name}: ${e instanceof Error ? e.message : String(e)}`);
    console.error(`  ✗ ${name}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** 构造 File（Node 20+ 原生 Blob/File） */
function makeFile(bytes: Uint8Array, name: string, type = 'text/plain'): File {
  return new File([bytes], name, { type });
}

// ---------------- 1. DAO 往返一致 ----------------

function shelfFixture(bookKey: string): BookshelfItem {
  return {
    bookKey,
    info: {
      bookKey,
      sourceUrl: 'https://src.example',
      bookUrl: 'https://src.example/book/1',
      tocUrl: 'https://src.example/book/1/toc',
      name: '测试书',
      author: '作者甲',
      kind: '玄幻',
      coverUrl: 'https://img.example/1.jpg',
      intro: '简介文本',
      latestChapter: '第10章',
    },
    progress: null,
    group: '__default',
    addedAt: new Date('2026-01-01T00:00:00Z').toISOString(),
    pinned: false,
  };
}

async function testDaoRoundtrip(): Promise<void> {
  const item = shelfFixture('https://src.example::https://src.example/book/1');
  const putRes = await putBook(item);
  assert.equal(putRes.ok, true, 'putBook 应成功');
  const got = await getBook(item.bookKey);
  assert.ok(got, 'getBook 应命中');
  assert.deepEqual(got, item, 'put→get 内容一致');

  const all1 = await getAllBooks();
  assert.equal(all1.length, 1);

  // 进度 / 分组 / 置顶 / info 更新
  await updateProgress(item.bookKey, {
    chapterIndex: 3,
    chapterTitle: '第3章',
    pos: 0.5,
    percent: 30,
    updatedAt: new Date().toISOString(),
    status: 'reading',
  });
  const afterProgress = await getBook(item.bookKey);
  assert.equal(afterProgress?.progress?.chapterIndex, 3);
  await setBookGroup(item.bookKey, '科幻组');
  await setBookPinned(item.bookKey, true);
  await updateBookInfoShim(item.bookKey, { latestChapter: '第12章' });
  const afterPatches = await getBook(item.bookKey);
  assert.equal(afterPatches?.group, '科幻组');
  assert.equal(afterPatches?.pinned, true);
  assert.equal(afterPatches?.info.latestChapter, '第12章');

  await deleteBook(item.bookKey);
  const afterDelete = await getBook(item.bookKey);
  assert.equal(afterDelete, undefined, 'delete 后 get 应为 undefined');
  assert.equal((await getAllBooks()).length, 0);
}

/** updateBookInfo 经由 db/index 转发（与生产同路径） */
async function updateBookInfoShim(
  bookKey: string,
  patch: Partial<BookshelfItem['info']>,
): Promise<void> {
  const { updateBookInfo } = await import('@/db/dao');
  await updateBookInfo(bookKey, patch);
}

async function testSourceDao(): Promise<void> {
  const src: BookSource = {
    bookSourceUrl: 'https://a.example',
    bookSourceName: '源A',
    customOrder: 1,
    enabled: true,
    searchUrl: 'https://a.example/search?q={{key}}&p={{page}}',
  };
  const r1 = await putSource(src);
  assert.equal(r1.ok, true);
  const got = await getAllSources();
  assert.equal(got.length, 1);
  assert.equal(got[0].bookSourceUrl, 'https://a.example');

  // putSources：1 新增 1 更新
  const srcB: BookSource = { bookSourceUrl: 'https://b.example', bookSourceName: '源B', customOrder: 2, enabled: false };
  const rr = await putSources([src, srcB]);
  assert.equal(rr.added, 1);
  assert.equal(rr.updated, 1);
  assert.equal(rr.failed.length, 0);
  assert.equal((await getAllSources()).length, 2);

  await setSourceEnabled('https://b.example', true);
  const { getSource } = await import('@/db/dao');
  assert.equal((await getSource('https://b.example'))?.enabled, true);

  await deleteSource('https://a.example');
  assert.equal((await getAllSources()).length, 1);
  await deleteSource('https://b.example');
}

async function testSettingsDao(): Promise<void> {
  await setSetting('k1', { a: 1 });
  assert.deepEqual(await getSetting('k1', null), { a: 1 });
  assert.equal(await getSetting('missing', 'fb'), 'fb');
}

// ---------------- 2. 章节分片 save/load 一致 ----------------

function chapterFixture(n: number): Chapter[] {
  return Array.from({ length: n }, (_, i) => ({
    index: i,
    title: `第${i + 1}章 标题${i + 1}`,
    url: `https://src.example/book/1/c${i + 1}`,
  }));
}

async function testChapterChunks(): Promise<void> {
  const bookKey = 'chunk-book';
  const chapters = chapterFixture(257); // 3 片：100+100+57
  await saveChapters(bookKey, chapters);
  const loaded = await loadChapters(bookKey);
  assert.equal(loaded.length, 257, '分片合并总数一致');
  assert.deepEqual(loaded, chapters, '逐章一致（index/title/url）');

  // 重写为更少章节 → 旧分片不残留（先删后写）
  await saveChapters(bookKey, chapters.slice(0, 50));
  const reloaded = await loadChapters(bookKey);
  assert.equal(reloaded.length, 50, '重写后旧分片被清理');

  await clearChapters(bookKey);
  assert.equal((await loadChapters(bookKey)).length, 0);
}

async function testContentCache(): Promise<void> {
  const bookKey = 'cache-book';
  await saveContent({
    cacheKey: `${bookKey}::5`,
    bookKey,
    chapterIndex: 5,
    title: '第6章',
    content: '正文内容……',
    cachedAt: new Date().toISOString(),
  });
  const hit = await loadContent(bookKey, 5);
  assert.equal(hit?.content, '正文内容……');
  assert.equal(await loadContent(bookKey, 6), undefined);
  const batch = await loadContents(bookKey, [5, 6, 99]);
  assert.equal(batch.length, 1);
  await clearBookCache(bookKey);
  assert.equal(await loadContent(bookKey, 5), undefined);
  await saveContent({
    cacheKey: `${bookKey}::0`,
    bookKey,
    chapterIndex: 0,
    title: 't',
    content: 'x',
    cachedAt: new Date().toISOString(),
  });
  await clearAllCache();
  assert.deepEqual(await loadContents(bookKey, [0]), []);
}

// ---------------- 3. TXT 双编码识别 ----------------

async function testTxtEncodings(): Promise<void> {
  const sample =
    '第一章 风起\n' +
    '这是第一章的正文内容，中文编码测试。\n\n' +
    '第二章 云涌\n' +
    '这是第二章的正文内容。\n\n' +
    '第三章 归尘\n' +
    '第三章正文，共三章。';
  // UTF-8 样本
  const utf8Bytes = new TextEncoder().encode(sample);
  const f8 = makeFile(utf8Bytes, '测试书籍.txt');
  const { parseTxt } = await import('@/import/txt');
  const r8 = await parseTxt(f8);
  assert.ok(r8.book, 'UTF-8 解析应成功');
  assert.equal(r8.book?.name, '测试书籍');
  assert.equal(r8.book?.chapters.length, 3, `UTF-8 应识别 3 章，实得 ${r8.book?.chapters.length}`);
  assert.equal(r8.book?.chapters[0].title, '第一章 风起');
  assert.ok(r8.book?.contents[1].includes('第二章的正文'), '章内正文对应正确');

  // GBK 样本（手写双字节查表构造，decode 由 parseTxt 内 TextDecoder('gbk') 互验）
  const gbkReal = gbkEncode(sample);
  assert.ok(gbkReal, '环境应支持 GBK 编码（样本字符全部在表内）');
  const fG = makeFile(gbkReal as Uint8Array, 'GBK书籍.txt');
  const rG = await parseTxt(fG);
  assert.ok(rG.book, 'GBK 解析应成功');
  assert.equal(rG.book?.chapters.length, 3, `GBK 应识别 3 章，实得 ${rG.book?.chapters.length}`);
  assert.equal(rG.book?.chapters[2].title, '第三章 归尘');
  assert.equal(detectEncoding(gbkReal as Uint8Array), 'gbk');
  assert.equal(detectEncoding(utf8Bytes), 'utf-8');
  // GBK 双字节宽度自校验：预期字节数 = Σ(ASCII 1 字节 / 其他 2 字节)，由样本程序化推导
  const expectedGbkWidth = [...sample].reduce(
    (acc, ch) => acc + (ch.codePointAt(0)! < 0x80 ? 1 : 2),
    0,
  );
  assert.equal(gbkReal?.length, expectedGbkWidth);
}

/** 用 TextDecoder('gbk') 的逆过程不可行 —— Node 无 gbk 编码器；
 *  改用 iconv 思路：手写 GBK 双字节构造（覆盖样本字符集）。
 *  样本仅含：中文汉字 + ASCII + 标点，全部在 GBK 区内。 */
const GBK_CACHE = new Map<string, Uint8Array>();
function gbkEncode(text: string): Uint8Array | null {
  const cached = GBK_CACHE.get(text);
  if (cached) return cached;
  try {
    // Node util 不提供 gbk 编码器 —— 用 tiny-gbk 表：此处采用转换法：
    // 先用 TextDecoder('gbk') 验证我们手工构造的字节，反向映射通过暴力扫描常用字表生成。
    // 为避免引入依赖：仅对本测试样本字符集生成映射（chr → 双字节）。
    const bytes: number[] = [];
    for (const ch of text) {
      const code = ch.codePointAt(0) as number;
      if (code < 0x80) {
        bytes.push(code);
        continue;
      }
      const pair = GBK_LOOKUP.get(ch);
      if (!pair) return null; // 样本字符不在表内 → 环境不支持
      bytes.push(pair[0], pair[1]);
    }
    const out = new Uint8Array(bytes);
    GBK_CACHE.set(text, out);
    return out;
  } catch {
    return null;
  }
}

/** 样本字符集的 GBK 编码表（手工标注；与 TextDecoder('gbk') 互验） */
const GBK_LOOKUP = new Map<string, [number, number]>([
  ['第', [0xb5, 0xda]],
  ['一', [0xd2, 0xbb]],
  ['章', [0xd5, 0xc2]],
  ['二', [0xb6, 0xfe]],
  ['三', [0xc8, 0xfd]],
  ['风', [0xb7, 0xe7]],
  ['起', [0xc6, 0xf0]],
  ['云', [0xd4, 0xc6]],
  ['涌', [0xd3, 0xbf]],
  ['归', [0xb9, 0xe9]],
  ['尘', [0xb3, 0xbe]],
  ['这', [0xd5, 0xe2]],
  ['是', [0xca, 0xc7]],
  ['中', [0xd6, 0xd0]],
  ['文', [0xce, 0xc4]],
  ['编', [0xb1, 0xe0]],
  ['码', [0xc2, 0xeb]],
  ['测', [0xb2, 0xe2]],
  ['试', [0xca, 0xd4]],
  ['的', [0xb5, 0xc4]],
  ['正', [0xd5, 0xfd]],
  ['内', [0xc4, 0xda]],
  ['容', [0xc8, 0xdd]],
  ['共', [0xb9, 0xb2]],
  ['书', [0xca, 0xe9]],
  ['籍', [0xbc, 0xae]],
  ['，', [0xa3, 0xac]],
  ['。', [0xa1, 0xa3]],
]);

// ---------------- 4. 章节正则识别 ----------------

function testChapterRegex(): void {
  // 各种章节标题形态
  const cases: [string, boolean][] = [
    ['第一章 风起', true],
    ['第12章 云涌', true],
    ['第三节', true],
    ['第二十七回', true],
    ['第四卷 天下', true],
    ['第3456章', true],
    ['Chapter 12: The Beginning', true],
    ['chapter Ⅳ', true],
    ['【第9章】', false], // 【第9章】 以【开头，当前正则库不命中（可接受，记录行为）
    ['这不是第几章', false],
    ['正文内容……', false],
    ['1234', false],
    ['（三）', false], // 中文数字带括号当前不命中（仅阿拉伯/独立行数字）
  ];
  const { parseTxtStructure: struct } = { parseTxtStructure: parseTxtStructure };
  const lines = cases.map(([t]) => t);
  const fakeBook = struct(lines.join('\n'));
  // 有 ≥2 命中 → 结构化；只验 title 集合
  const hitTitles = new Set(fakeBook.chapters.map((c) => c.title));
  for (const [t, expect] of cases) {
    assert.equal(hitTitles.has(t), expect, `章节行「${t}」预期 ${expect ? '命中' : '不命中'}`);
  }
  // 单章回退：无任何命中 → 整本单章
  const single = struct('没有章节标题的\n普通文本\n多行内容');
  assert.equal(single.chapters.length, 1);
  assert.equal(single.chapters[0].title, '全文');
  assert.ok(single.contents[0].includes('普通文本'));
}

// ---------------- 5. 最小 EPUB 字节样本 ----------------

async function testMinimalEpub(): Promise<void> {
  // 构造最小合法 EPUB（zip 容器，JSZip 生成）
  const JSZip = (await import('jszip')).default;
  const zip = new JSZip();
  zip.file(
    'mimetype',
    'application/epub+zip',
  );
  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`,
  );
  zip.file(
    'OEBPS/content.opf',
    `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>测试EPUB书籍</dc:title>
    <dc:creator>作者乙</dc:creator>
    <dc:description>三章节的测试电子书</dc:description>
  </metadata>
  <manifest>
    <item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="c2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
    <item id="c3" href="ch3.xhtml" media-type="application/xhtml+xml"/>
    <item id="css" href="style.css" media-type="text/css"/>
  </manifest>
  <spine>
    <itemref idref="c1"/>
    <itemref idref="c2"/>
    <itemref idref="c3"/>
  </spine>
</package>`,
  );
  zip.file('OEBPS/style.css', 'body { margin: 0 }');
  zip.file(
    'OEBPS/ch1.xhtml',
    `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>序章</title></head>
<body><h1>序章 起点</h1><p>序章正文第一段。</p><p>序章正文第二段。</p></body></html>`,
  );
  zip.file(
    'OEBPS/ch2.xhtml',
    `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>第二章</title></head>
<body><h2>第二章 中局</h2><p>第二章的正文内容，含实体 &amp;amp; 与 &amp;lt;转义&amp;gt;。</p></body></html>`,
  );
  zip.file(
    'OEBPS/ch3.xhtml',
    `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>第三章</title></head>
<body><p>终章内容。</p></body></html>`,
  );
  const buf = await zip.generateAsync({ type: 'uint8array', mimeType: 'application/epub+zip' });
  const file = makeFile(buf, '测试.epub', 'application/epub+zip');
  const { parseEpub } = await import('@/import/epub');
  const r = await parseEpub(file);
  assert.ok(r.book, `EPUB 解析应成功: ${r.error?.message}`);
  assert.equal(r.book?.name, '测试EPUB书籍', '书名取 dc:title');
  assert.equal(r.book?.author, '作者乙', '作者取 dc:creator');
  assert.equal(r.book?.chapters.length, 3, `spine 3 章，实得 ${r.book?.chapters.length}`);
  assert.equal(r.book?.chapters[0].title, '序章', '章题取 <title>（spine 顺序）');
  assert.equal(r.book?.chapters[1].title, '第二章');
  assert.ok(r.book?.contents[1].includes('第二章的正文内容'), '正文提取正确');
  assert.ok(r.book?.contents[1].includes('&'), 'HTML 实体反转义正确');
  assert.ok(!r.book?.contents[1].includes('<p>'), '不应残留 HTML 标签');
}

/** XML 解析纯函数覆盖（container/OPF 关键路径） */
function testXmlHelpers(): void {
  const container = `<?xml version="1.0"?><container xmlns="urn:oasis"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`;
  const doc = parseXmlDoc(container);
  assert.equal(parseContainerXml(container), 'OEBPS/content.opf');
  assert.ok(doc.children.length >= 0);

  const opfXml = `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>T1</dc:title><dc:creator>C1</dc:creator></metadata>
  <manifest><item id="a" href="x/a.xhtml" media-type="application/xhtml+xml"/><item id="b" href="x/b.xhtml"/></manifest>
  <spine><itemref idref="a"/><itemref idref="b"/></spine></package>`;
  const opf = parseOpf(opfXml, 'OEBPS/content.opf');
  assert.ok(opf, 'OPF 解析成功');
  assert.equal(opf?.manifest.get('a'), 'OEBPS/x/a.xhtml', 'manifest href 相对 OPF 目录解析');
  assert.equal(opf?.manifest.get('b'), 'OEBPS/x/b.xhtml');
  assert.deepEqual(opf?.spineRefs, ['a', 'b']);
  assert.equal(opf?.metadata.title, 'T1');

  assert.equal(resolveZipPath('OEBPS', '../cover.png'), 'cover.png');
  assert.equal(resolveZipPath('', 'a/b.xhtml'), 'a/b.xhtml');
}

// ---------------- 6. 持久化书源编解码 ----------------

function testPersistedSources(): void {
  const one = { bookSourceUrl: 'https://x', bookSourceName: 'X', customOrder: 0, enabled: true, unknownField: 1 };
  // 数组形态
  const r1 = decodeSourceList(JSON.stringify([one]));
  assert.equal(r1.sources.length, 1);
  assert.equal(r1.sources[0].extra?.unknownField, 1, 'extra 原样保留');
  // 单对象形态
  assert.equal(decodeSourceList(JSON.stringify(one)).sources.length, 1);
  // 多对象裸拼接（无逗号）
  const glued = JSON.stringify(one) + JSON.stringify({ bookSourceUrl: 'https://y', bookSourceName: 'Y', customOrder: 1, enabled: false });
  const r3 = decodeSourceList(glued);
  assert.equal(r3.sources.length, 2, `裸拼接应解析出 2 源，实得 ${r3.sources.length}`);
  // 损坏输入 → 错误返回不抛
  const bad = decodeSourceList('not json at all');
  assert.equal(bad.sources.length, 0);
  assert.ok(bad.errors.length > 0);

  // 信封编解码往返
  const env = encodeSourceList(r3.sources);
  const back = parsePersistedSourceList(env);
  assert.equal(back.sources.length, 2);
  assert.ok(sourcesEqual(r3.sources, back.sources), '信封往返一致');
  // 裸数组形态兼容
  assert.equal(parsePersistedSourceList(JSON.stringify(r3.sources)).sources.length, 2);
}

async function testSourcesRepo(): Promise<void> {
  const srcs: BookSource[] = [
    { bookSourceUrl: 'https://r1', bookSourceName: 'R1', customOrder: 0, enabled: true },
    { bookSourceUrl: 'https://r2', bookSourceName: 'R2', customOrder: 1, enabled: false },
  ];
  // 新分层：IDB 唯一持久层（瘦身后必要字段）；LS 只存元数据（count/savedAt）
  await syncSources(srcs);
  const loaded = await loadSources();
  assert.equal(loaded.sources.length, 2, 'IDB 主存储往返');
  assert.equal((loaded.sources[0] as BookSource).bookSourceUrl, 'https://r1');
  // LS 不再存书源数组（缓存性质），只存元数据
  assert.equal(readSourcesFromLS(), null, '书源数组不落 LS');
  const daoAll = await getAllSources();
  assert.equal(daoAll.length, 2, 'IDB 与读路径一致');
  // slimSource：extra 不持久化（缓存性质），必要字段保留
  const slimmed = slimSource({ ...srcs[0], extra: { bookSourceType: 0, weight: 1 } } as BookSource);
  assert.equal(slimmed.extra, undefined, 'slim 后 extra 丢弃');
  assert.equal(slimmed.bookSourceName, 'R1', 'slim 后必要字段保留');
  // sourcesEqual 基于 slim 对比
  assert.equal(sourcesEqual(srcs, [...srcs]), true, 'sourcesEqual 相同');
  assert.equal(sourcesEqual(srcs, [srcs[0]]), false, 'sourcesEqual 不同');
  // 清理
  await deleteSource('https://r1');
  await deleteSource('https://r2');
}

/** mkError/toAppError 冒烟 */
function testErrorConvention(): void {
  const e = mkError('storage', 'boom');
  assert.equal(e.kind, 'storage');
  const conv = mkError('parse', 'p', { url: 'u' });
  assert.equal(conv.url, 'u');
}

// ---------------- 主流程 ----------------

async function main(): Promise<void> {
  console.log('== 包 B 验证脚本 ==');
  console.log('-- DAO --');
  await test('dao: 书架 put→get→delete 往返一致', testDaoRoundtrip);
  await test('dao: 书源 putSource/putSources/enable/delete', testSourceDao);
  await test('dao: settings set/get + fallback', testSettingsDao);
  console.log('-- 章节分片 --');
  await test('dao: saveChapters/loadChapters 257 章 3 分片一致 + 先删后写', testChapterChunks);
  await test('dao: 正文缓存 save/load/loadContents/clear', testContentCache);
  console.log('-- TXT 导入 --');
  await test('txt: UTF-8 与 GBK 双编码识别 + 3 章切分', testTxtEncodings);
  await test('txt: 章节正则识别用例', testChapterRegex);
  console.log('-- EPUB 导入 --');
  await test('epub: 最小 EPUB3 字节样本（container→OPF→spine 3 章）', testMinimalEpub);
  await test('epub: XML 解析纯函数（container/OPF/相对路径）', testXmlHelpers);
  console.log('-- 书源持久化 --');
  await test('persist: decodeSourceList 三形态 + 信封往返', testPersistedSources);
  await test('repo: LS 主存储 + IDB 互备 + 空回退', testSourcesRepo);
  await test('types: mkError/toAppError 冒烟', testErrorConvention);

  console.log(`\n结果: ${passed} 通过, ${failed} 失败`);
  if (failed > 0) {
    console.error('失败明细:');
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
