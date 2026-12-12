// Minimal example of the licence website: renewal page, key issuing, Paddle webhook stub.
// This is the ONLY server in the product, and it only ever talks to the user's browser tab and to
// Paddle. The extension never calls it: the renewal page pushes the new key into the extension.
//
//   LICENCE_PRIVATE_KEY=keys/prod/private.pem PADDLE_WEBHOOK_SECRET=... PORT=8080 node examples/licence-site/server.mjs
//
// Without PADDLE_WEBHOOK_SECRET it runs in demo mode: "Renew" issues a key immediately.
import http from 'node:http';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { issueLicense, loadPrivateKey, DEFAULT_SUBSCRIPTION_DAYS } from '../../scripts/issue-license.mjs';

const PORT = +process.env.PORT || 8080;
const DEMO = !process.env.PADDLE_WEBHOOK_SECRET;
const privateKey = loadPrivateKey();
const pub = path.join(path.dirname(new URL(import.meta.url).pathname), 'public');

// Demo store: email -> { subscriptionId, paidThrough }. Use a real database in production.
const subscriptions = new Map();

function json(res, code, body) { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); }
const readBody = (req) => new Promise((r) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => r(b)); });

// Paddle Billing signature: header "Paddle-Signature: ts=...;h1=<hex hmac-sha256 of `${ts}:${rawBody}`>"
function verifyPaddle(raw, header) {
  const parts = Object.fromEntries(String(header || '').split(';').map((kv) => kv.split('=')));
  if (!parts.ts || !parts.h1) return false;
  const mac = crypto.createHmac('sha256', process.env.PADDLE_WEBHOOK_SECRET).update(`${parts.ts}:${raw}`).digest('hex');
  return mac.length === parts.h1.length && crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(parts.h1));
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (req.method === 'GET' && (url.pathname === '/renew' || url.pathname === '/renew.js' || url.pathname === '/renew.css')) {
    const file = url.pathname === '/renew' ? 'renew.html' : url.pathname.slice(1);
    const type = file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html; charset=utf-8';
    res.writeHead(200, { 'content-type': type, 'content-security-policy': "default-src 'self'; frame-ancestors 'none'" });
    return res.end(fs.readFileSync(path.join(pub, file)));
  }

  // Called by the renewal page after the user has signed in (and paid, if needed).
  // In production: identify the user from their session cookie, look up the subscription
  // and only issue a key if it is paid up. In demo mode we trust the email field.
  if (req.method === 'POST' && url.pathname === '/api/licence') {
    let body = {};
    try { body = JSON.parse(await readBody(req)); } catch {}
    const email = String(body.email || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+$/.test(email)) return json(res, 400, { error: 'Sign in first' });
    let sub = subscriptions.get(email);
    if (!sub && DEMO) { sub = { subscriptionId: 'demo_' + crypto.randomUUID().slice(0, 8), paidThrough: null }; subscriptions.set(email, sub); }
    if (!sub) return json(res, 402, { error: 'No active subscription for this account' });
    const exp = sub.paidThrough ? new Date(Date.parse(sub.paidThrough) + 3 * 86_400_000).toISOString() : undefined; // 3 days of grace
    const key = issueLicense({ name: body.name || email, email, plan: 'pro', exp, days: DEFAULT_SUBSCRIPTION_DAYS, subscriptionId: sub.subscriptionId }, privateKey);
    return json(res, 200, { key });
  }

  // Paddle webhook: keep each subscription's paid-through date current.
  if (req.method === 'POST' && url.pathname === '/webhooks/paddle') {
    const raw = await readBody(req);
    if (DEMO || !verifyPaddle(raw, req.headers['paddle-signature'])) return json(res, 401, { error: 'bad signature' });
    const evt = JSON.parse(raw);
    if (['subscription.created', 'subscription.updated', 'subscription.activated', 'transaction.completed'].includes(evt.event_type)) {
      const d = evt.data;
      const email = d.customer?.email?.toLowerCase() || d.custom_data?.email; // include email in custom_data at checkout
      const paidThrough = d.current_billing_period?.ends_at || d.billing_period?.ends_at;
      if (email && paidThrough && d.status !== 'canceled') subscriptions.set(email, { subscriptionId: d.subscription_id || d.id, paidThrough });
    }
    return json(res, 200, { ok: true });
  }
  res.writeHead(404); res.end('Not found');
}).listen(PORT, () => console.log(`Licence site on http://localhost:${PORT}/renew${DEMO ? ' (demo mode)' : ''}`));
