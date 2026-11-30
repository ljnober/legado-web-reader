// ============ 用例 9/10：本地 TXT / EPUB 导入（我的页文件 input → 解析 → 加书架 → 阅读） ============
// 9. TXT 导入：profile 文件导入 → 书架出现 → 打开阅读 → 正文可见 → 目录 3 章
// 10. EPUB 导入：测试内用 jszip 现场构造最小 EPUB3 → 同一入口导入 → 同上（章名来自 spine）

import { expect, test, type Page } from './fixtures/base';
import JSZip from 'jszip';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ConsoleCollector, expectShelfCard, gotoHash, openReaderMenu, openTocDrawer } from './helpers';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_TXT = path.join(__dirname, 'fixtures', 'test-book.txt');

/** 构造最小 EPUB3（container.xml → content.opf → 3 个 xhtml 章节）Buffer */
async function buildMinimalEpub(): Promise<Buffer> {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip');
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
    <dc:identifier id="uid">urn:uuid:e2e-test-epub</dc:identifier>
    <dc:title>E2E测试之书</dc:title>
    <dc:creator>测试作者</dc:creator>
    <dc:language>zh</dc:language>
  </metadata>
  <manifest>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch3" href="ch3.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
    <itemref idref="ch3"/>
  </spine>
</package>`,
  );
  const chapter = (title: string, p1: string, p2: string): string =>
    `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>${title}</title></head>
<body><h1>${title}</h1><p>${p1}</p><p>${p2}</p></body>
</html>`;
  zip.file('OEBPS/ch1.xhtml', chapter('序章 启程', 'EPUB第一章正文首段，风起于青萍之末。', 'EPUB第一章正文次段，少年踏出第一步。'));
  zip.file('OEBPS/ch2.xhtml', chapter('正章 风云', 'EPUB第二章正文首段，江湖夜雨十年灯。', 'EPUB第二章正文次段，故人相逢在镇口。'));
  zip.file('OEBPS/ch3.xhtml', chapter('终章 归途', 'EPUB第三章正文首段，长路漫漫终有尽时。', 'EPUB第三章正文次段，归途亦是启程。'));
  return zip.generateAsync({ type: 'nodebuffer' });
}

/** 通用导入流程：我的页 → 隐藏 file input setInputFiles → 等导入成功提示「已导入「<书名>」」 */
async function importLocalFile(
  page: Page,
  bookLabel: string,
  file: { name: string; mimeType: string; buffer: Buffer } | string,
): Promise<void> {
  await gotoHash(page, 'profile');
  const fileInput = page.locator('input[type=file][accept=".txt,.epub"]');
  await fileInput.setInputFiles(file);
  await expect(page.getByText(new RegExp(`已导入「${bookLabel}」`))).toBeVisible({ timeout: 30_000 });
}

/** 阅读页打开目录抽屉并断言章名 */
async function expectTocTitles(page: Page, totalLabel: RegExp, titles: string[]): Promise<void> {
  await openReaderMenu(page);
  await openTocDrawer(page);
  const drawer = page.locator('.MuiDrawer-root');
  await expect(drawer.getByText(totalLabel)).toBeVisible();
  for (const t of titles) {
    await expect(drawer.getByText(t)).toBeVisible();
  }
}

test('TXT 导入：profile 文件导入 → 书架出现 → 阅读正文可见 → 目录 3 章', async ({ page }, testInfo) => {
  const collector = new ConsoleCollector();
  collector.attach(page);

  // --- 导入 TXT（文件名 test-book.txt → 书名「test-book」） ---
  await importLocalFile(page, 'test-book', FIXTURE_TXT);

  // --- 书架出现 ---
  await expectShelfCard(page, 'test-book');

  // --- 打开阅读（书架卡片点击 → /read/local://file::test-book） ---
  await page.getByText('test-book').first().click();
  await expect(page).toHaveURL(/#\/read\//);
  await expect(page.getByText('青山隐隐，流水迢迢').first()).toBeVisible({ timeout: 30_000 });

  // --- 目录 3 章 ---
  await expectTocTitles(page, /目录（3 章）/, ['第一章 山水', '第二章 故人', '第三章 出门']);

  collector.dump(testInfo);
});

test('EPUB 导入：jszip 现场构造 EPUB3 → 导入 → 书架出现 → 阅读正文可见 → spine 章名', async ({ page }, testInfo) => {
  const collector = new ConsoleCollector();
  collector.attach(page);

  // --- 现场构造 EPUB 并导入（书名来自 OPF dc:title） ---
  const epubBuf = await buildMinimalEpub();
  await importLocalFile(page, 'E2E测试之书', {
    name: 'e2e-test.epub',
    mimeType: 'application/epub+zip',
    buffer: epubBuf,
  });

  // --- 书架出现 ---
  await expectShelfCard(page, 'E2E测试之书');

  // --- 打开阅读 ---
  await page.getByText('E2E测试之书').first().click();
  await expect(page).toHaveURL(/#\/read\//);
  await expect(page.getByText('EPUB第一章正文首段').first()).toBeVisible({ timeout: 30_000 });

  // --- spine 章名（ch1.xhtml <title> 序章 启程） ---
  await expectTocTitles(page, /目录（3 章）/, ['序章 启程', '正章 风云', '终章 归途']);

  collector.dump(testInfo);
});
