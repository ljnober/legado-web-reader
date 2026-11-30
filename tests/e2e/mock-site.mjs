// ============ E2E mock 书源站：纯 node http 服务，端口 9814，全响应带 CORS 头 ============
// 覆盖完整链路：searchUrl → bookUrl(详情) → tocUrl(目录) → contentUrl(正文)。
// 供 Playwright globalSetup spawn（写 pid 文件），globalTeardown 按 pid 杀掉。
// /nocors/ 前缀路由族（90-real-net.spec.ts 专用）：镜像既有路由的响应内容，
// 但【不带任何 Access-Control-* 头】且 OPTIONS 预检返回 405 —— 模拟真实书源站的 CORS 受限拓扑。

import http from 'node:http';

const PORT = Number(process.env.MOCK_SITE_PORT ?? 9814);

/** CORS 公共头 */
const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': '*',
};

/**
 * 书目数据：q 含"剑"返回 2 本，否则 1 本（剑来）。
 * prefix 用于 /nocors/ 镜像族：书链指向同前缀路由保持全链路无 CORS（默认空串 = 既有行为不变）。
 */
function searchList(q, prefix = '') {
  const jianlai = {
    name: '剑来',
    author: '烽火戏诸侯',
    bookUrl: `http://127.0.0.1:9814${prefix}/book/1`,
    cover: '',
    kind: '玄幻',
    last: '第八百章 落魄山',
    intro: '大千世界，无奇不有。我陈平安，唯有一剑，可搬山、断江、倒海、降妖、镇魔、敕神、摘星、摧城、开天！',
  };
  const xuezhong = {
    name: '雪中悍刀行',
    author: '烽火戏诸侯',
    bookUrl: `http://127.0.0.1:9814${prefix}/book/2`,
    cover: '',
    kind: '武侠',
    last: '第五十章 北凉',
    intro: '天下风雪出北凉，北凉刀，敢死敢战，不负天下。',
  };
  if (typeof q === 'string' && q.includes('剑')) return [jianlai, xuezhong];
  return [jianlai];
}

/** 目录数据：每本书 5 章（prefix 同 searchList，默认空串 = 既有行为不变） */
function tocList(bookId, prefix = '') {
  const titles = [
    '第一章 试炼',
    '第二章 入山',
    '第三章 惊蛰',
    '第四章 杏花',
    '第五章 远游',
  ];
  return titles.map((title, i) => ({
    title,
    url: `http://127.0.0.1:9814${prefix}/content/${bookId}/${i + 1}`,
  }));
}

/**
 * 目录页 HTML（CSS 规则可解析形态）。
 * 注：src/source/toc.ts 的 parseTocPage 只走 cssSelectNodes（CSS 引擎），
 * 不像 search.ts 会嗅探 JSON —— JSON 目录数据在当前实现下解析不了（src bug，见测试报告），
 * 故 mock 站目录返回 HTML。
 */
function tocHtml(bookId, prefix = '') {
  const items = tocList(bookId, prefix)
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

/** 书籍详情 JSON（prefix 同 searchList：tocUrl 指向同前缀路由，默认空串 = 既有行为不变） */
function bookInfo(bookId, prefix = '') {
  if (String(bookId) === '2') {
    return {
      name: '雪中悍刀行',
      author: '烽火戏诸侯',
      kind: '武侠',
      intro: '天下风雪出北凉，北凉刀，敢死敢战，不负天下。（详情页）',
      cover: '',
      tocUrl: `http://127.0.0.1:9814${prefix}/toc/2`,
    };
  }
  return {
    name: '剑来',
    author: '烽火戏诸侯',
    kind: '玄幻',
    intro:
      '大千世界，无奇不有。我陈平安，唯有一剑，可搬山、断江、倒海、降妖、镇魔、敕神、摘星、摧城、开天！（详情页）',
    cover: '',
    tocUrl: `http://127.0.0.1:9814${prefix}/toc/1`,
  };
}

/** 统一 JSON 应答（cors=false 时不带任何 Access-Control-* 头，供 /nocors/ 镜像族使用） */
function sendJson(res, payload, status = 200, cors = true) {
  const body = JSON.stringify(payload);
  const headers = { 'Content-Type': 'application/json; charset=utf-8' };
  if (cors) Object.assign(headers, CORS_HEADERS);
  res.writeHead(status, headers);
  res.end(body);
}

/** 统一 HTML 应答（cors=false 时不带任何 Access-Control-* 头，供 /nocors/ 镜像族使用） */
function sendHtml(res, html, status = 200, cors = true) {
  const headers = { 'Content-Type': 'text/html; charset=utf-8' };
  if (cors) Object.assign(headers, CORS_HEADERS);
  res.writeHead(status, headers);
  res.end(html);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', `http://127.0.0.1:${PORT}`);
  const path = url.pathname;

  // CORS 预检（/nocors/ 前缀除外 —— 真实书源站不处理预检，由下方 nocors 分支返回 405）
  if (req.method === 'OPTIONS' && !path.startsWith('/nocors/')) {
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

  // ============ 无 CORS 端点：/nocors/...（模拟真实书源站，90-real-net.spec.ts 使用）============
  // 内容与对应 CORS 路由完全一致（含数据内链全部指向 /nocors/ 前缀），
  // 但响应【不带任何 Access-Control-* 头】；OPTIONS 预检返回 405 且无预检头 → 浏览器预检必失败。
  if (path.startsWith('/nocors/')) {
    if (req.method === 'OPTIONS') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method Not Allowed');
      return;
    }
    // 无 CORS 健康检查（诊断用：node 侧可直连验证 nocors 路由可达）
    if (path === '/nocors/healthz') {
      sendJson(res, { ok: true }, 200, false);
      return;
    }
    // 搜索：/nocors/search?q=xxx&page=1（镜像 /search）
    if (path === '/nocors/search') {
      const q = url.searchParams.get('q') ?? '';
      sendJson(res, { data: { list: searchList(q, '/nocors') } }, 200, false);
      return;
    }
    // 书籍详情：/nocors/book/:id（镜像 /book/:id）
    const nocorsBookMatch = path.match(/^\/nocors\/book\/(\d+)$/);
    if (nocorsBookMatch) {
      sendJson(res, bookInfo(nocorsBookMatch[1], '/nocors'), 200, false);
      return;
    }
    // 目录：/nocors/toc/:id（镜像 /toc/:id）
    const nocorsTocMatch = path.match(/^\/nocors\/toc\/(\d+)$/);
    if (nocorsTocMatch) {
      sendHtml(res, tocHtml(nocorsTocMatch[1], '/nocors'), 200, false);
      return;
    }
    // 正文：/nocors/content/:bookId/:ch（镜像 /content/:bookId/:ch）
    const nocorsContentMatch = path.match(/^\/nocors\/content\/(\d+)\/(\d+)$/);
    if (nocorsContentMatch) {
      sendHtml(res, contentHtml(nocorsContentMatch[1], nocorsContentMatch[2]), 200, false);
      return;
    }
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
