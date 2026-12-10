// node scripts/screenshot.mjs [out-dir]  (needs a local server on :8765 serving the repo root)
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const out = process.argv[2] ?? 'docs';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome' });
const errors = [];
for (const [name, vp, full] of [['desktop', { width: 1280, height: 900 }, true], ['mobile', { width: 390, height: 844 }, true]]) {
  const page = await browser.newPage({ viewport: vp, deviceScaleFactor: name === 'desktop' ? 1 : 2 });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('http://localhost:8765/', { waitUntil: 'networkidle' });
  await page.waitForSelector('.verdict h2');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  console.log(name, 'horizontal overflow px:', overflow);
  await page.screenshot({ path: `${out}/check_${name}.png`, fullPage: full });
  for (const s of ['srm', 'novelty']) {
    await page.click(`[data-sample=${s}]`); await page.waitForTimeout(800);
    console.log(' ', s, await page.textContent('.verdict h2'));
    if (name === 'desktop') await page.screenshot({ path: `${out}/check_${s}.png`, fullPage: true });
  }
  await page.close();
}
console.log('errors:', errors);
await browser.close();
