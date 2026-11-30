// ============ 真实连通性测试（临时脚本）：fetchViaProxies 直连 + 公共代理链 ============
const { fetchViaProxies } = await import('../src/net/http.ts');
const { loadPublicProxies } = await import('../src/net/proxy.ts');

async function main() {
  console.log('== 1. 拉取公共代理列表 ==');
  const t0 = Date.now();
  const proxies = await loadPublicProxies();
  console.log(`获得 ${proxies.length} 个代理（${Date.now() - t0}ms）：`);
  for (const p of proxies) console.log(`  - [${p.id}] ${p.name} → ${p.urlTemplate.slice(0, 60)}`);

  const targets = [
    { name: 'httpbin.org/get（直连友好）', url: 'https://httpbin.org/get' },
    { name: 'api.github.com（CORS 友好）', url: 'https://api.github.com/zen' },
    { name: 'www.qidian.com（起点，无 CORS 头）', url: 'https://www.qidian.com/' },
  ];
  for (const t of targets) {
    console.log(`\n== fetchViaProxies → ${t.name} ==`);
    const started = Date.now();
    try {
      const res = await fetchViaProxies(t.url, { timeoutMs: 15000, noCache: true });
      const ms = Date.now() - started;
      console.log(`  ok=${res.ok} status=${res.status} 耗时=${ms}ms`);
      console.log(`  via=${res.via ? res.via.name : '直连'}`);
      console.log(`  attempts=${JSON.stringify(res.attempts)}`);
      if (res.ok) {
        console.log(`  body 预览: ${res.text.slice(0, 100).replace(/\s+/g, ' ')}...`);
      } else {
        console.log(`  error: ${res.error?.message}`);
      }
    } catch (e) {
      console.log(`  异常: ${e.message}`);
    }
  }
  process.exit(0);
}
main().catch((e) => {
  console.error('脚本异常:', e);
  process.exit(1);
});
