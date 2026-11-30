// ============ 包 A 功能验证脚本（临时，验收后可删） ============
// 运行：node --experimental-strip-types --experimental-loader ./scripts/ts-loader.mjs scripts/test-package-a.mjs
import assert from 'node:assert/strict';

const PASS = [];
const FAIL = [];
function section(name) {
  console.log(`\n===== ${name} =====`);
}
function check(name, fn) {
  try {
    fn();
    PASS.push(name);
    console.log(`  ✓ ${name}`);
  } catch (e) {
    FAIL.push(`${name}: ${e.message}`);
    console.log(`  ✗ ${name}: ${e.message}`);
  }
}
async function checkAsync(name, fn) {
  try {
    await fn();
    PASS.push(name);
    console.log(`  ✓ ${name}`);
  } catch (e) {
    FAIL.push(`${name}: ${e.message}`);
    console.log(`  ✗ ${name}: ${e.message}`);
  }
}

// ---------- 1. JSONPath ----------
section('1. JSONPath 求值');
const { analyzeRule, resolveRelativeUrl, detectRuleKind } = await import('../src/engine/index.ts');
{
  const ctx = { data: { data: { list: [{ name: '书名一', url: '/b/1' }, { name: '书名二', url: '/b/2' }] } }, baseUrl: 'https://demo.example.com/' };
  const r = await analyzeRule('$.data.list[*].name', ctx);
  check('JSONPath value 取首元素', () => assert.equal(r.value, '书名一'));
  check('JSONPath list 全量', () => assert.deepEqual(r.list, ['书名一', '书名二']));
  const r2 = await analyzeRule('$.data.list[0].url', ctx);
  check('JSONPath 深路径', () => assert.equal(r2.value, '/b/1'));
}

// ---------- 2. JSOUP 简写 ----------
section('2. JSOUP 简写（linkedom 兼容层）');
const HTML = `<html><body>
<div class="item"><h3><a href="/b/1">斗破苍穹</a></h3><span class="au">天蚕土豆</span><img src="/c/1.jpg"/></div>
<div class="item"><h3><a href="/b/2">凡人修仙传</a></h3><span class="au">忘语</span><img src="/c/2.jpg"/></div>
</body></html>`;
{
  const ctx = { data: HTML, baseUrl: 'https://jsoup.example.com/' };
  const { cssSelectNodes } = await import('../src/engine/css.ts');
  const items = cssSelectNodes('div.item', ctx);
  check('JSOUP 列表 class 选择器命中 2 条', () => assert.equal(items.length, 2));
  // 逐条目字段提取（列表规则命中节点后，字段规则在该节点上下文求值）
  const name1 = await analyzeRule('h3@text', { data: items[0], baseUrl: ctx.baseUrl });
  check('JSOUP 子字段 h3@text', () => assert.equal(name1.value, '斗破苍穹'));
  const href = await analyzeRule('a@href', { data: items[1], baseUrl: ctx.baseUrl });
  check('JSOUP 子字段 a@href', () => assert.equal(href.value, '/b/2'));
  const au = await analyzeRule('span.au@text', { data: items[1], baseUrl: ctx.baseUrl });
  check('JSOUP 组合 tag.class@text', () => assert.equal(au.value, '忘语'));
  // :contains（linkedom 原生支持）
  const contains = cssSelectNodes('div.item:contains(凡人)', ctx);
  check('JSOUP :contains 过滤', () => assert.equal(contains.length, 1));
  // ## 正则后处理
  const re = await analyzeRule('h3@text##斗破', { data: items[0], baseUrl: ctx.baseUrl });
  check('JSOUP ##正则替换', () => assert.equal(re.value, '苍穹'));
}

// ---------- 3. CSS 取值 ----------
section('3. CSS 选择器');
{
  const ctx = { data: HTML, baseUrl: 'https://css.example.com/' };
  const { cssSelectNodes } = await import('../src/engine/css.ts');
  const imgNodes = cssSelectNodes('img', ctx);
  check('CSS img 列表', () => assert.equal(imgNodes.length, 2));
  const src = await analyzeRule('img@src', { data: imgNodes[0], baseUrl: ctx.baseUrl });
  check('CSS img@src 属性取值', () => assert.equal(src.value, '/c/1.jpg'));
  // ## 无替换段 = 删除匹配
  const del = await analyzeRule('h3@text##斗破', { data: imgNodes[0], baseUrl: ctx.baseUrl });
  void del;
  const nodeH3 = cssSelectNodes('h3', ctx)[0];
  const delTxt = await analyzeRule('h3@text##斗破', { data: nodeH3, baseUrl: ctx.baseUrl });
  check('CSS ##删除匹配段', () => assert.equal(delTxt.value, '苍穹'));
}

// ---------- 4. XPath ----------
section('4. XPath（@XPath: 显式前缀）');
const XML = `<?xml version="1.0"?><bookstore><book category="儿童"><title>哈利波特</title><price>30</price></book><book category="小说"><title>三体</title><price>45</price></book></bookstore>`;
{
  const ctx = { data: XML, baseUrl: 'https://xml.example.com/' };
  const titles = await analyzeRule('@XPath:/bookstore/book/title/text()', ctx);
  check('XPath text() 多值', () => assert.deepEqual(titles.list, ['哈利波特', '三体']));
  const first = await analyzeRule('@XPath:/bookstore/book[1]/title/text()', ctx);
  check('XPath 位置谓词', () => assert.equal(first.value, '哈利波特'));
  const attr = await analyzeRule('@XPath:/bookstore/book[@category="小说"]/@category', ctx);
  check('XPath 属性取值 + 谓词', () => assert.equal(attr.value, '小说'));
  const books = await analyzeRule('@XPath:/bookstore/book', ctx);
  check('XPath 列表节点', () => assert.equal(books.list.length, 2));
}

// ---------- 5. JS 子集 ----------
section('5. JS 子集沙箱');
{
  const out = await analyzeRule('@js: baseUrl + "/s?q=" + result', {
    data: '剑来',
    baseUrl: 'https://js.example.com',
  });
  check('JS 表达式拼接', () => assert.equal(out.value, 'https://js.example.com/s?q=剑来'));
  const out2 = await analyzeRule('@js: var u = baseUrl.toUpperCase(); return u + "|" + result;', {
    data: 'abc',
    baseUrl: 'https://x.com',
  });
  check('JS 多语句 return', () => assert.equal(out2.value, 'HTTPS://X.COM|abc'));
  const out3 = await analyzeRule('@js: result.split(",").map(s => s.trim())', {
    data: '甲,乙,丙',
    baseUrl: 'https://x.com',
  });
  check('JS 返回数组 → list', () => assert.deepEqual(out3.list, ['甲', '乙', '丙']));
}

// ---------- 6. detectRuleKind / resolveRelativeUrl ----------
section('6. 探测与 URL 绝对化');
check('对象数据 → jsonpath', () => assert.equal(detectRuleKind('$.a', { data: {} }), 'jsonpath'));
check('HTML 数据 + tag 规则 → css', () => assert.equal(detectRuleKind('div.item', { data: '<div/>' }), 'css'));
check('HTML 数据 + / 开头规则 → xpath', () => assert.equal(detectRuleKind('//book', { data: '<book/>' }), 'xpath'));
check('前缀 @json:', () => assert.equal(detectRuleKind('@json:$.a'), 'json'));
check('前缀 @js:', () => assert.equal(detectRuleKind('@js:1'), 'js'));
check('前缀 @css:', () => assert.equal(detectRuleKind('@css:.a'), 'css'));
check('前缀 @XPath:', () => assert.equal(detectRuleKind('@XPath://a'), 'xpath'));
check('绝对 URL 原样', () => assert.equal(resolveRelativeUrl('https://a.com/x', 'https://b.com/'), 'https://a.com/x'));
check('协议相对补 https', () => assert.equal(resolveRelativeUrl('//cdn.a.com/x', 'https://b.com/'), 'https://cdn.a.com/x'));
check('相对路径基于目录', () => assert.equal(resolveRelativeUrl('/book/1', 'https://b.com/search/'), 'https://b.com/book/1'));

// ---------- 7. buildSearchUrl ----------
section('7. buildSearchUrl 各形态');
const { buildSearchUrl, parseExploreUrl } = await import('../src/source/search.ts');
const mkSource = (searchUrl) => ({ bookSourceUrl: 'https://s.example.com', bookSourceName: '测试源', customOrder: 0, enabled: true, searchUrl });
check('GET {{key}} 编码', () =>
  assert.equal(buildSearchUrl(mkSource('https://s.example.com/q={{key}}'), '剑 来'), 'https://s.example.com/q=' + encodeURIComponent('剑 来')));
check('GET {{key}} {{page}}', () =>
  assert.equal(buildSearchUrl(mkSource('https://s.example.com/q={{key}}/p{{page}}'), '剑', 3), 'https://s.example.com/q=' + encodeURIComponent('剑') + '/p3'));
check('POST 语法', () =>
  assert.equal(buildSearchUrl(mkSource('POST https://s.example.com/api searchKey={{key}}&page={{page}}'), '道', 2), 'POST https://s.example.com/api searchKey=道&page=2'));
check('探索多行解析', () => {
  const cats = parseExploreUrl({ ...mkSource(''), exploreUrl: '玄幻::https://x.com/1\n都市::https://x.com/2' });
  assert.deepEqual(cats, [{ name: '玄幻', url: 'https://x.com/1' }, { name: '都市', url: 'https://x.com/2' }]);
});

// ---------- 8. searchBooks 并发容错（本地 mock 服务器） ----------
section('8. searchBooks 并发容错（本地 mock 4 源：2 成功 2 失败）');
const http = await import('node:http');
const server = http.createServer((req, res) => {
  const u = req.url || '';
  if (u.startsWith('/api/search')) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ data: { books: [
      { name: 'JSON源书A', bookUrl: '/a/1', author: '作者A', cover: '/a.jpg' },
      { name: 'JSON源书B', bookUrl: '/a/2', author: '作者B', cover: '' },
    ] } }));
  } else if (u.startsWith('/html/search')) {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(HTML);
  } else {
    res.writeHead(500, { 'Content-Type': 'text/plain' });
    res.end('mock failure');
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const base = `http://127.0.0.1:${port}`;

const { searchBooks } = await import('../src/source/searchManager.ts');
const okSources = [];
const failedSources = [];
let summary = null;
const sources = [
  { ...mkSource(`${base}/api/search?q={{key}}`), bookSourceName: 'JSON源', rule: { search: { bookList: '$.data.books[*]', name: '$.name', bookUrl: '$.bookUrl', author: '$.author', coverUrl: '$.cover' } } },
  { ...mkSource(`${base}/html/search?kw={{key}}`), bookSourceName: 'HTML源', rule: { search: { bookList: 'div.item', name: 'h3@text', bookUrl: 'a@href', author: 'span.au@text', coverUrl: 'img@src' } } },
  { ...mkSource(`${base}/never-works?q={{key}}`), bookSourceName: '坏源网络', rule: { search: { bookList: 'div.item', name: 'h3@text', bookUrl: 'a@href' } } },
  { ...mkSource(`${base}/no-rule?q={{key}}`), bookSourceName: '坏源规则', enabled: true }, // 无 rule → 立即失败
];
await new Promise((resolve) => {
  searchBooks('测试词', {
    sources,
    timeoutMs: 15000,
    onSourceResult: (s, books) => okSources.push({ name: s.bookSourceName, books }),
    onSourceError: (s, err) => failedSources.push({ name: s.bookSourceName, err }),
  }, (s) => { summary = s; resolve(); });
});
server.close();

check('2 源成功', () => assert.equal(summary.okSources, 2));
check('2 源失败不影响其他源', () => assert.equal(summary.failedSources, 2));
check('JSON 源解析出 2 本', () => {
  const j = okSources.find((x) => x.name === 'JSON源');
  assert.ok(j && j.books.length === 2);
  assert.equal(j.books[0].name, 'JSON源书A');
});
check('HTML 源解析出 2 本且 bookUrl 绝对化', () => {
  const h = okSources.find((x) => x.name === 'HTML源');
  assert.ok(h && h.books.length === 2);
  assert.equal(h.books[0].bookUrl, `${base}/b/1`);
  assert.equal(h.books[0].bookKey, `https://s.example.com::${base}/b/1`);
});
check('失败回调带错误信息', () => {
  assert.equal(failedSources.length, 2);
  assert.ok(failedSources.every((f) => f.err && f.err.length > 0));
});
check('汇总含全部书籍与耗时', () => {
  assert.equal(summary.books.length, 4);
  assert.ok(summary.elapsedMs >= 0);
});

// ---------- 9. 公共代理模块 ----------
section('9. 代理模块纯函数');
const { expandProxyUrl, DEFAULT_CUSTOM_PROXY_TEMPLATE, FALLBACK_PUBLIC_PROXIES } = await import('../src/net/proxy.ts');
check('默认模板存在', () => assert.equal(DEFAULT_CUSTOM_PROXY_TEMPLATE, 'https://corsproxy.io/?{{url}}'));
check('兜底表非空且含占位符', () => {
  assert.ok(FALLBACK_PUBLIC_PROXIES.length >= 3);
  assert.ok(FALLBACK_PUBLIC_PROXIES.every((p) => p.template.includes('{{url}}') || p.template.includes('{{raw}}')));
});
check('expandProxyUrl {{url}}', () =>
  assert.equal(expandProxyUrl({ id: 'x', kind: 'public', urlTemplate: 'https://p.io/?{{url}}', enabled: true, name: 'x' }, 'https://a.com/b?q=1'), 'https://p.io/?' + encodeURIComponent('https://a.com/b?q=1')));
check('expandProxyUrl {{raw}}', () =>
  assert.equal(expandProxyUrl({ id: 'x', kind: 'public', urlTemplate: 'https://p.io/raw/{{raw}}', enabled: true, name: 'x' }, 'https://a.com/b'), 'https://p.io/raw/https://a.com/b'));

// ---------- 汇总 ----------
console.log(`\n===== 结果：${PASS.length} 通过 / ${FAIL.length} 失败 =====`);
if (FAIL.length) {
  console.log('失败项：');
  for (const f of FAIL) console.log('  - ' + f);
  process.exit(1);
}
console.log('ALL PASS');
