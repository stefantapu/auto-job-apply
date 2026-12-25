// Optional smoke check with Playwright and Brave after manual/install.ps1.
// A fresh browser profile, no account interaction or model requests.
const { chromium } = require('playwright');
const path = require('node:path');
const assert = require('node:assert/strict');

async function run() {
  const root = path.resolve(__dirname, '..');
  const manifest = require('../manual/.local/com.autojobapply.assessment.json');
  const browser = await chromium.launchPersistentContext('', {
    executablePath: process.env.AJA_TEST_CHROMIUM || 'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe',
    headless: true, ignoreDefaultArgs: ['--disable-extensions'],
    args: ['--disable-extensions-except=' + root, '--load-extension=' + root, '--disable-gpu']
  });
  try {
    const worker = browser.serviceWorkers()[0] || await browser.waitForEvent('serviceworker', { timeout: 10000 });
    assert.equal(worker.url(), manifest.allowed_origins[0] + 'background.js');
    const page = await browser.newPage();
    await page.goto(manifest.allowed_origins[0] + 'popup.html');
    await page.locator('#accountStatus').filter({ hasNotText: 'Проверяем' }).waitFor({ timeout: 20000 });
    assert.ok(await page.locator('#chatAccount').getAttribute('data-connected'),
      'Native helper unavailable: ' + await page.locator('#accountStatus').innerText());
    console.log('Brave extension popup received a native account response.');
    if (await page.locator('#login').isVisible()) {
      // Intercept the redirect before any external request. The popup may disappear immediately.
      await browser.route('https://auth.openai.com/**', route => route.fulfill({ status: 200, body: 'Test' }));
      const opened = browser.waitForEvent('page', { timeout: 10000 });
      await page.locator('#login').click();
      const signIn = await opened;
      await page.close();
      await signIn.waitForURL(url => url.origin === 'https://auth.openai.com' && url.pathname === '/api/accounts/authorize',
        { timeout: 10000 }).catch(() => { throw Error('Missing authorization redirect'); });
      const other = await browser.newPage();
      await other.goto(manifest.allowed_origins[0] + 'popup.html');
      await other.locator('#cancelLogin').click({ timeout: 10000 });
      await other.locator('#login:enabled').waitFor({ timeout: 10000 });
      console.log('Local redirect and login cancellation worked across popup close.');
    }
  } finally { await browser.close(); }
}
run().catch(error => { console.error(error.message); process.exitCode = 1; });
