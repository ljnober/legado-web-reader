// ============ 包 B 验证脚本运行器（测试基建，非生产代码） ============
// esbuild.config.mjs 是 ESM 配置文件；本文件是 CJS 运行入口，适配 esbuild build API。
// 用法：node scripts/run-verify.cjs

const { build } = require('esbuild');

const config = {
  entryPoints: ['scripts/verify-pkgb.mts'],
  outfile: 'scripts/.verify-pkgb.cjs',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node18',
  alias: { '@': './src' },
  external: ['jszip', 'fake-indexeddb'],
  resolveExtensions: ['.ts', '.tsx', '.mts', '.js', '.mjs'],
  sourcemap: false,
  logLevel: 'warning',
};

(async () => {
  await build(config);
  require(process.cwd().replaceAll('\\', '/') + '/scripts/.verify-pkgb.cjs');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
