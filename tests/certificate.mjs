// Browser check for replacing the HTTPS certificate in Platform settings (#193).
// Needs a server running with TLS on (the default) and a throwaway TLS_DIR:
// it really does swap the certificate.
//   ADMIN_USERNAME=... ADMIN_PASSWORD=... node tests/certificate.mjs https://localhost:8451
// Fails on any page error. CHROMIUM=/path/to/chrome uses another Chromium.
import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import tls from 'node:tls';
import { generate } from 'selfsigned';
import { launchMuted } from './mute.mjs';

const base = new URL(process.argv[2] ?? 'https://localhost:8451');
assert.equal(base.protocol, 'https:', 'the server has to run with TLS on');
const adminUser = process.env.ADMIN_USERNAME;
const adminPass = process.env.ADMIN_PASSWORD;
assert.ok(adminUser && adminPass, 'set ADMIN_USERNAME and ADMIN_PASSWORD to an admin account');

/** The fingerprint the server hands to a new connection. */
const served = () => new Promise((resolve, reject) => {
  const socket = tls.connect({ host: base.hostname, port: Number(base.port || 443), rejectUnauthorized: false, servername: base.hostname }, () => {
    resolve(socket.getPeerCertificate().fingerprint256);
    socket.end();
  });
  socket.on('error', reject);
});

const pair = () => generate([{ name: 'commonName', value: 'made-up.example' }], { keySize: 2048, algorithm: 'sha256' });
const [next, unrelated] = [await pair(), await pair()];
const nextPrint = new X509Certificate(next.cert).fingerprint256;
const firstPrint = await served();
assert.notEqual(firstPrint, nextPrint);

const browser = await launchMuted('chromium', process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
const errors = [];
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, ignoreHTTPSErrors: true });
  const page = await ctx.newPage();
  page.setDefaultTimeout(10_000);
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${base.origin}/#/`);
  await page.getByLabel('Username').fill(adminUser);
  await page.getByLabel('Password').fill(adminPass);
  await page.locator('.signin button.primary').click();
  await page.waitForSelector('.appbar');
  await page.goto(`${base.origin}/#/admin`);

  const card = page.locator('section', { has: page.getByRole('heading', { name: 'HTTPS certificate' }) });
  const use = card.getByRole('button', { name: 'Check and use it' });
  await card.getByText(firstPrint).waitFor();

  // A key that belongs to another certificate is refused, and nothing changes.
  await card.getByLabel('Certificate text').fill(next.cert);
  await card.getByLabel('Private key text').fill(unrelated.private);
  await use.click();
  await card.getByRole('alert').getByText('The certificate and the private key don’t match').waitFor();
  assert.equal(await served(), firstPrint, 'the old certificate is still served');

  // The matching pair, chosen as files, takes over with no restart.
  const file = (name, text) => ({ name, mimeType: 'application/x-pem-file', buffer: Buffer.from(text) });
  const inputs = card.locator('input[type=file]');
  await inputs.nth(0).setInputFiles(file('fullchain.pem', next.cert));
  await inputs.nth(1).setInputFiles(file('privkey.pem', next.private));
  await use.click();
  await card.getByText('The new certificate is in use now.').waitFor();
  await card.getByText(nextPrint).waitFor();
  assert.equal(await served(), nextPrint, 'new connections get the new certificate');
  // The key is write-only: the form is emptied and the page doesn't get it back.
  assert.equal(await card.getByLabel('Private key text').inputValue(), '');

  await page.reload();
  await card.getByText(nextPrint).waitFor();
  assert.equal(await card.getByLabel('Private key text').inputValue(), '');
  assert.ok(!(await page.content()).includes('PRIVATE KEY-----\n'), 'no private key in the page');

  assert.deepEqual(errors, [], 'page errors');
  console.log('certificate: ok');
} finally {
  await browser.close();
}
