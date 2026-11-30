// ============ 真实环境网络探测：公共CORS代理 × 真实书源站 ============
// 目的：量化"直连被CORS拦 + 公共代理死"的真实可用率，找出 E2E(mock站) 与真实环境的差距
import https from 'node:https';
import http from 'node:http';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36';

function fetchRaw(url, { timeout = 12000, method = 'GET' } = {}) {
  return new Promise((resolve) => {
    const mod = url.startsWith('https') ? https : http;
    const req = mod.request(url, { method, headers: { 'User-Agent': UA, Accept: '*/*' }, timeout }, (res) => {
      const chunks = [];
      let size = 0;
      res.on('data', (c) => { size += c.length; if (size < 300_000) chunks.push(c); else res.destroy(); });
      res.on('end', () => resolve({
        ok: true, status: res.statusCode,
        acao: res.headers['access-control-allow-origin'] ?? null,
        ct: res.headers['content-type'] ?? '',
        bytes: size, body: Buffer.concat(chunks).toString('utf8').slice(0, 500),
      }));
      res.on('error', (e) => resolve({ ok: false, err: e.message }));
    });
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, err: 'timeout' }); });
    req.on('error', (e) => resolve({ ok: false, err: e.message }));
    req.end();
  });
}

// 预检 OPTIONS（浏览器跨域 POST/自定义头会先发预检）
function preflight(url) {
  return new Promise((resolve) => {
    const mod = url.startsWith('https') ? https : http;
    const req = mod.request(url, { method: 'OPTIONS', headers: {
      'Origin': 'http://localhost:4173',
      'Access-Control-Request-Method': 'GET',
    }, timeout: 8000 }, (res) => {
      res.resume();
      resolve({ status: res.statusCode, acao: res.headers['access-control-allow-origin'] ?? null });
    });
    req.on('timeout', () => { req.destroy(); resolve({ status: 0, acao: null, err: 'timeout' }); });
    req.on('error', () => resolve({ status: 0, acao: null }));
    req.end();
  });
}

// ---- 公共 CORS 代理（2026 现状探测）----
const PROXIES = [
  { name: 'allOrigins', wrap: (u) => `https://api.allorigins.win/raw?url=${encodeURIComponent(u)}` },
  { name: 'codetabs', wrap: (u) => `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(u)}` },
  { name: 'corsproxy.io', wrap: (u) => `https://corsproxy.io/?url=${encodeURIComponent(u)}` },
  { name: 'thingproxy', wrap: (u) => `https://thingproxy.freeboard.io/fetch/${u}` },
  { name: 'whateverorigin', wrap: (u) => `http://www.whateverorigin.org/get?url=${encodeURIComponent(u)}` },
];

// ---- 真实书源站样本（国内常见小说站）----
const TARGETS = [
  'https://www.qidian.com/',
  'https://dushu.baidu.com/',
  'https://www.69shuba.com/',
  'https://www.ibiquges.info/',
  'https://m.bqgdu5.com/',
];

const PROBE = 'https://www.qidian.com/';

console.log('=== A. 公共CORS代理可用性（探针: qidian.com 首页）===');
for (const p of PROXIES) {
  const u = p.wrap(PROBE);
  const t0 = Date.now();
  const r = await fetchRaw(u, { timeout: 15000 });
  const ms = Date.now() - t0;
  const verdict = r.ok && r.status === 200 && r.bytes > 1000 ? 'OK' : `FAIL(${r.ok ? 'http ' + r.status + ' ' + r.bytes + 'B' : r.err})`;
  console.log(`  ${p.name.padEnd(16)} ${verdict}  ${ms}ms`);
}

console.log('\n=== B. 真实书源站直连 CORS 现状（浏览器无代理直连可用性）===');
for (const t of TARGETS) {
  const r = await fetchRaw(t, { timeout: 10000 });
  const corsOk = r.ok && r.acao && (r.acao === '*' || r.acao.includes('4173'));
  console.log(`  ${t.padEnd(32)} http=${r.ok ? r.status : r.err}  ACAO=${r.acao ?? '无'}  => 浏览器直连: ${corsOk ? '可行' : '会被CORS拦截'}`);
}

console.log('\n=== C. 代理 × 多站点矩阵（codetabs / allOrigins）===');
for (const p of [PROXIES[0], PROXIES[1]]) {
  for (const t of TARGETS) {
    const r = await fetchRaw(p.wrap(t), { timeout: 15000 });
    const ok = r.ok && r.status === 200 && r.bytes > 1000;
    console.log(`  ${p.name.padEnd(12)} -> ${t.padEnd(32)} ${ok ? 'OK ' + r.bytes + 'B' : 'FAIL ' + (r.ok ? r.status : r.err)}`);
  }
}
console.log('\ndone');
