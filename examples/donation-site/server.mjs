// Example donation website for Offline PDF Editor: pay-what-you-want page, payment hand-off and
// supporter-token issuing. It is the ONLY server in the product, and it only talks to the user's
// browser tab and to the payment provider. The extension never calls it: after a donation, the
// thank-you page pushes a signed supporter token into the extension (externally_connectable).
//
//   PROVIDER=stripe STRIPE_SECRET_KEY=sk_live_... SUPPORTER_PRIVATE_KEY=keys/prod/private.pem PORT=8080 node examples/donation-site/server.mjs
//   PROVIDER=link PAYMENT_LINK=https://ko-fi.com/yourname WEBHOOK_SECRET=... node examples/donation-site/server.mjs
//   node examples/donation-site/server.mjs            (demo mode: no payment, a token is issued at once)
//
// Providers (see providers.mjs): demo, stripe (Checkout, verified by looking the session up), and
// link (any hosted payment link; payments are confirmed by a signed webhook that carries the reference).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { issueSupporterToken, loadPrivateKey } from '../../scripts/issue-token.mjs';
import { getProvider } from './providers.mjs';

const PORT = +process.env.PORT || 8080;
const privateKey = loadPrivateKey();
const provider = getProvider(process.env.PROVIDER || 'demo', process.env);
const pub = path.join(path.dirname(new URL(import.meta.url).pathname), 'public');
const MIN = 1, MAX = 1000;
const issued = new Set(); // one token per payment; use a database in production

function json(res, code, body) { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); }
const readBody = (req) => new Promise((r) => { let b = ''; req.on('data', (c) => { if (b.length < 1e6) b += c; }); req.on('end', () => r(b)); });
const STATIC = { '/donate': 'donate.html', '/thanks': 'thanks.html', '/donate.js': 'donate.js', '/thanks.js': 'thanks.js', '/donate.css': 'donate.css' };

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const origin = `${req.headers['x-forwarded-proto'] || 'http'}://${req.headers.host}`;
  if (req.method === 'GET' && STATIC[url.pathname]) {
    const file = STATIC[url.pathname];
    const type = file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html; charset=utf-8';
    res.writeHead(200, { 'content-type': type, 'content-security-policy': "default-src 'self'; frame-ancestors 'none'; form-action 'self'" });
    return res.end(fs.readFileSync(path.join(pub, file)));
  }

  // Start a payment. Returns the provider's checkout URL to send the browser to.
  if (req.method === 'POST' && url.pathname === '/api/checkout') {
    let body = {};
    try { body = JSON.parse(await readBody(req)); } catch {}
    const amount = Math.round(Number(body.amount) * 100) / 100;
    const currency = /^[A-Z]{3}$/.test(body.currency) ? body.currency : 'EUR';
    if (!(amount >= MIN && amount <= MAX)) return json(res, 400, { error: `Choose an amount between ${MIN} and ${MAX}.` });
    try { return json(res, 200, await provider.checkout({ amount, currency, origin })); }
    catch (e) { console.error(e); return json(res, 502, { error: 'The payment page could not be opened. Please try again.' }); }
  }

  // The thank-you page asks for the token once the provider has confirmed the payment.
  if (req.method === 'POST' && url.pathname === '/api/token') {
    let body = {};
    try { body = JSON.parse(await readBody(req)); } catch {}
    const ref = String(body.ref || '').slice(0, 200);
    if (!ref) return json(res, 400, { error: 'Missing payment reference.' });
    const paid = await provider.isPaid(ref).catch(() => false);
    if (!paid) return json(res, 402, { error: 'We have not received this payment yet. If you just paid, wait a moment and reload.' });
    if (issued.has(ref)) return json(res, 409, { error: 'A token was already issued for this payment. Paste it from Settings → Support, or contact us.' });
    issued.add(ref);
    return json(res, 200, { token: issueSupporterToken({ ref }, privateKey) });
  }

  // Webhook for providers that confirm payments asynchronously (PROVIDER=link).
  if (req.method === 'POST' && url.pathname === '/webhooks/payment') {
    const raw = await readBody(req);
    const ok = provider.webhook ? await provider.webhook(raw, req.headers) : false;
    return json(res, ok ? 200 : 401, { ok });
  }
  res.writeHead(404); res.end('Not found');
}).listen(PORT, () => console.log(`Donation site on http://localhost:${PORT}/donate (provider: ${provider.name})`));
