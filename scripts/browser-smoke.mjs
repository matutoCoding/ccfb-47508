/**
 * 无头 Chrome 冒烟测试: 逐页加载, 收集 console/page 错误, 截图, 并驱动拆装播放。
 * 用法: node scripts/browser-smoke.mjs [baseUrl]
 */
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SHOT_DIR = join(__dirname, 'shots');
mkdirSync(SHOT_DIR, { recursive: true });
const BASE = process.argv[2] ?? 'http://127.0.0.1:5180/';
const CHROME = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const errors = [];
const consoleErrors = [];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForServer(url, tries = 40) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch { /* retry */ }
    await sleep(500);
  }
  throw new Error('dev server not reachable: ' + url);
}

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  args: [
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
    '--window-size=1600,1000',
  ],
});

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 1000, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message + '\n' + (e.stack ?? '')));
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push('CONSOLE.ERROR: ' + msg.text());
  });

  await waitForServer(BASE);

  const routes = ['#/hall', '#/types', '#/components', '#/demo', '#/force', '#/archive'];
  for (const route of routes) {
    console.log('--- loading', route);
    await page.goto(BASE + route, { waitUntil: 'networkidle2', timeout: 60000 });
    await sleep(3500);
    const info = await page.evaluate(() => ({
      canvasCount: document.querySelectorAll('canvas').length,
      navCount: document.querySelectorAll('.nav-link').length,
      h1: document.querySelector('.page-title h1')?.textContent ?? null,
      fps: window.__currentViewerFps ?? null,
      bodyLen: document.body.innerText.length,
    }));
    console.log('   ', JSON.stringify(info));
    await page.screenshot({ path: join(SHOT_DIR, route.replace('#/', '').replace('/', '_') + '.png') });
  }

  // 回到 demo, 驱动一步拆卸 + 播放数步
  console.log('--- demo interaction');
  await page.goto(BASE + '#/demo', { waitUntil: 'networkidle2' });
  await sleep(3000);
  const seqCount = await page.$$eval('.seq-item', (els) => els.length);
  console.log('    sequence items:', seqCount);
  // 点两次「下一步」
  for (let i = 0; i < 2; i++) {
    await page.click('button[title="下一步(拆一件)"]');
    await sleep(1400);
  }
  await page.screenshot({ path: join(SHOT_DIR, 'demo-step2.png') });
  // 点播放(控制条里的播放按钮, 不是工具栏的榫卯按钮)
  await page.click('.demo-controls .btn-primary');
  await sleep(9000);
  await page.screenshot({ path: join(SHOT_DIR, 'demo-playing.png') });
  const readout = await page.$eval('.step-readout', (el) => el.textContent);
  console.log('    readout after play:', readout);

  // 打开榫卯弹窗(直接点工具栏按钮)
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('榫卯节点放大'))?.click());
  await page.waitForSelector('.joint-modal', { timeout: 5000 });
  await sleep(2500);
  await page.screenshot({ path: join(SHOT_DIR, 'joint-modal.png') });
  // 拖动滑块到拔开 100%
  await page.$eval('.joint-modal input[type=range]', (el) => {
    el.value = '1';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await sleep(1800);
  await page.screenshot({ path: join(SHOT_DIR, 'joint-exploded.png') });
  await page.keyboard.press('Escape');
  await sleep(600);

  // 档案页导出按钮存在性 + 残损登记弹窗
  await page.goto(BASE + '#/archive', { waitUntil: 'networkidle2' });
  try {
    await page.waitForSelector('#catalog-table tbody tr', { timeout: 9000 });
  } catch { /* 计时观测用 */ }
  const tableRows = await page.$$eval('#catalog-table tbody tr', (els) => els.length);
  console.log('    archive table rows (page):', tableRows);
  await page.screenshot({ path: join(SHOT_DIR, 'archive.png') });

  // --- 残损登记端到端: 打开表单 → 选构件 → 填描述 → 保存 → 校验 IDB 持久化 ---
  console.log('--- damage registration flow');
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('残损登记'))?.click());
  await sleep(800);
  await page.evaluate(() => {
    const modal = document.querySelector('.modal-overlay.show') ?? document.querySelector('.modal-overlay');
    const sel = modal.querySelector('select');
    sel.value = sel.options[1].value;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    const ta = modal.querySelector('textarea');
    ta.value = '烟测: 拱端可见纵向开裂, 长约 120mm, 建议碳纤维箍加固。';
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.screenshot({ path: join(SHOT_DIR, 'damage-form.png') });
  await page.evaluate(() => {
    const modal = document.querySelector('.modal-overlay.show') ?? document.querySelector('.modal-overlay');
    [...modal.querySelectorAll('button')].find((b) => b.textContent.includes('保存残损档案'))?.click();
  });
  await sleep(2200);
  const damageBadge = await page.evaluate(() => document.body.innerText.includes('残损记录 (1)') || document.body.innerText.includes('残损记录(1)'));
  console.log('    damage saved & tab shows record:', damageBadge);
  await page.screenshot({ path: join(SHOT_DIR, 'damage-saved.png') });
  // 整页重载验证 IndexedDB 持久化
  await page.reload({ waitUntil: 'networkidle2' });
  await sleep(3000);
  await page.goto(BASE + '#/archive', { waitUntil: 'networkidle2' });
  await sleep(2500);
  const persisted = await page.evaluate(async () => indexedDB.databases().then((dbs) => dbs.map((d) => d.name)));
  const statsText = await page.$eval('.stat-grid', (el) => el.innerText).catch(() => '');
  const damageStat = statsText.match(/(\d+)\n残损记录/)?.[1];
  console.log('    IDB databases:', JSON.stringify(persisted), '| 残损记录统计:', damageStat);

  // 殿宇页点击一个斗拱(拾取) 不应报错; 直接检查 HallView 画布尺寸
  await page.goto(BASE + '#/hall', { waitUntil: 'networkidle2' });
  await sleep(4000);
  const hallCanvas = await page.evaluate(() => {
    const c = document.querySelector('.viewer-wrap canvas');
    return c ? { w: c.width, h: c.height } : null;
  });
  console.log('    hall canvas:', JSON.stringify(hallCanvas), 'fps:', await page.evaluate(() => window.__currentViewerFps));
  await page.screenshot({ path: join(SHOT_DIR, 'hall-final.png') });

  console.log('\n==== smoke result ====');
  console.log('page errors:', errors.length);
  errors.forEach((e) => console.log(e));
  console.log('console errors:', consoleErrors.length);
  consoleErrors.slice(0, 20).forEach((e) => console.log(e));

  if (errors.length > 0 || consoleErrors.some((e) => !e.includes('favicon'))) {
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
