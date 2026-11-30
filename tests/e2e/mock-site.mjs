// ============ E2E mock 书源站：纯 node http 服务，端口 9814，全响应带 CORS 头 ============
// 覆盖完整链路：searchUrl → bookUrl(详情) → tocUrl(目录) → contentUrl(正文)。
// 供 Playwright globalSetup spawn（写 pid 文件），globalTeardown 按 pid 杀掉。

import http from 'node:http';

const PORT = Number(process.env.MOCK_SITE_PORT ?? 9814);

/** CORS 公共头 */
const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': '*',
};

/** 书目数据：q 含"剑"返回 2 本，否则 1 本（剑来） */
function searchList(q) {
  const jianlai = {
    name: '剑来',
    author: '烽火戏诸侯',
    bookUrl: 'http://127.0.0.1:9814/book/1',
    cover: '',
    kind: '玄幻',
    last: '第八百章 落魄山',
    intro: '大千世界，无奇不有。我陈平安，唯有一剑，可搬山、断江、倒海、降妖、镇魔、敕神、摘星、摧城、开天！',
  };
  const xuezhong = {
    name: '雪中悍刀行',
    author: '烽火戏诸侯',
    bookUrl: 'http://127.0.0.1:9814/book/2',
    cover: '',
    kind: '武侠',
    last: '第五十章 北凉',
    intro: '天下风雪出北凉，北凉刀，敢死敢战，不负天下。',
  };
  if (typeof q === 'string' && q.includes('剑')) return [jianlai, xuezhong];
  return [jianlai];
}

/** 目录数据：每本书 5 章 */
function tocList(bookId) {
  const titles = [
    '第一章 试炼',
    '第二章 入山',
    '第三章 惊蛰',
    '第四章 杏花',
    '第五章 远游',
  ];
  return titles.map((title, i) => ({
    title,
    url: `http://127.0.0.1:9814/content/${bookId}/${i + 1}`,
  }));
}

/**
 * 目录页 HTML（CSS 规则可解析形态）。
 * 注：src/source/toc.ts 的 parseTocPage 只走 cssSelectNodes（CSS 引擎），
 * 不像 search.ts 会嗅探 JSON —— JSON 目录数据在当前实现下解析不了（src bug，见测试报告），
 * 故 mock 站目录返回 HTML。
 */
function tocHtml(bookId) {
  const items = tocList(bookId)
    .map((c) => `    <li><a href="${c.url}">${c.title}</a></li>`)
    .join('\n');
  return [
    '<!DOCTYPE html>',
    '<html><head><meta charset="utf-8"><title>目录</title></head><body>',
    '<div id="toc-list">',
    '  <ul>',
    items,
    '  </ul>',
    '</div>',
    '</body></html>',
  ].join('\n');
}

/** 正文 HTML：.mock-content 下两段（class 选择器 —— src bug：#id 选择器会被 applyRegexPost 误过滤） */
function contentHtml(bookId, ch) {
  return [
    '<!DOCTYPE html>',
    '<html><head><meta charset="utf-8"><title>mock</title></head><body>',
    '<div id="content" class="mock-content">',
    `<p>第一段正文（书${bookId} 章${ch}）：少年背着行囊走过山门，山下溪水正涨。</p>`,
    `<p>第二段正文（书${bookId} 章${ch}）：落魄山的炊烟升起，老槐树下有人扫叶。</p>`,
    '</div>',
    '</body></html>',
  ].join('\n');
}

/** 书籍详情 JSON */
function bookInfo(bookId) {
  if (String(bookId) === '2') {
    return {
      name: '雪中悍刀行',
      author: '烽火戏诸侯',
      kind: '武侠',
      intro: '天下风雪出北凉，北凉刀，敢死敢战，不负天下。（详情页）',
      cover: '',
      tocUrl: 'http://127.0.0.1:9814/toc/2',
    };
  }
  return {
    name: '剑来',
    author: '烽火戏诸侯',
    kind: '玄幻',
    intro:
      '大千世界，无奇不有。我陈平安，唯有一剑，可搬山、断江、倒海、降妖、镇魔、敕神、摘星、摧城、开天！（详情页）',
    cover: '',
    tocUrl: 'http://127.0.0.1:9814/toc/1',
  };
}

/** 统一 JSON 应答 */
function sendJson(res, payload, status = 200) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    ...CORS_HEADERS,
  });
  res.end(body);
}

/** 统一 HTML 应答 */
function sendHtml(res, html, status = 200) {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    ...CORS_HEADERS,
  });
  res.end(html);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', `http://127.0.0.1:${PORT}`);
  const path = url.pathname;

  // CORS 预检
  if (req.method === 'OPTIONS') {
    res.writeHead(204, CORS_HEADERS);
    res.end();
    return;
  }

  // 健康检查（globalSetup 轮询用）
  if (path === '/healthz') {
    sendJson(res, { ok: true });
    return;
  }

  // 搜索：/search?q=xxx&page=1
  if (path === '/search') {
    const q = url.searchParams.get('q') ?? '';
    sendJson(res, { data: { list: searchList(q) } });
    return;
  }

  // 书籍详情：/book/:id
  const bookMatch = path.match(/^\/book\/(\d+)$/);
  if (bookMatch) {
    sendJson(res, bookInfo(bookMatch[1]));
    return;
  }

  // 目录：/toc/:id（HTML 形态，CSS 规则解析）
  const tocMatch = path.match(/^\/toc\/(\d+)$/);
  if (tocMatch) {
    sendHtml(res, tocHtml(tocMatch[1]));
    return;
  }

  // 正文：/content/:bookId/:ch
  const contentMatch = path.match(/^\/content\/(\d+)\/(\d+)$/);
  if (contentMatch) {
    sendHtml(res, contentHtml(contentMatch[1], contentMatch[2]));
    return;
  }

  sendJson(res, { error: 'not found', path }, 404);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[mock-site] listening on http://127.0.0.1:${PORT}`);
});

// 优雅退出（globalTeardown 走 taskkill，这里兜底 SIGTERM/SIGINT）
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    server.close(() => process.exit(0));
  });
}
