// Payment providers for the example donation site. Each one implements:
//   checkout({ amount, currency, origin }) -> { url }   where to send the donor's browser
//   isPaid(ref) -> boolean                               has this payment reference been paid?
//   webhook?(rawBody, headers) -> boolean                optional async confirmation
// Add your own (Paddle, PayPal, Open Collective, GitHub Sponsors...) with the same three functions.
import crypto from 'node:crypto';

export function getProvider(name, env) {
  if (name === 'demo') return demo();
  if (name === 'stripe') return stripe(env);
  if (name === 'link') return link(env);
  throw new Error('Unknown PROVIDER ' + name);
}

// No money moves: every checkout is "paid" at once. For local testing only.
function demo() {
  return {
    name: 'demo',
    async checkout({ origin }) { return { url: `${origin}/thanks?ref=demo_${crypto.randomUUID()}` }; },
    async isPaid(ref) { return ref.startsWith('demo_'); },
  };
}

// Stripe Checkout with a one-off custom amount. No webhook needed: the session is looked up.
function stripe({ STRIPE_SECRET_KEY, PRODUCT_NAME = 'Donation to Offline PDF Editor' }) {
  if (!STRIPE_SECRET_KEY) throw new Error('Set STRIPE_SECRET_KEY');
  const api = async (method, p, form) => {
    const r = await fetch('https://api.stripe.com/v1/' + p, { method, headers: { authorization: `Bearer ${STRIPE_SECRET_KEY}`, 'content-type': 'application/x-www-form-urlencoded' }, body: form ? new URLSearchParams(form) : undefined });
    if (!r.ok) throw new Error(`Stripe ${r.status}: ${await r.text()}`);
    return r.json();
  };
  return {
    name: 'stripe',
    async checkout({ amount, currency, origin }) {
      const s = await api('POST', 'checkout/sessions', {
        mode: 'payment', submit_type: 'donate',
        'line_items[0][quantity]': '1',
        'line_items[0][price_data][currency]': currency.toLowerCase(),
        'line_items[0][price_data][unit_amount]': String(Math.round(amount * 100)),
        'line_items[0][price_data][product_data][name]': PRODUCT_NAME,
        success_url: `${origin}/thanks?ref={CHECKOUT_SESSION_ID}`,
        cancel_url: `${origin}/donate`,
      });
      return { url: s.url };
    },
    async isPaid(ref) {
      if (!/^cs_[A-Za-z0-9_]+$/.test(ref)) return false;
      return (await api('GET', 'checkout/sessions/' + ref)).payment_status === 'paid';
    },
  };
}

// Any hosted payment link (Ko-fi, Buy Me a Coffee, Liberapay, a PayPal button...). The donor gets a
// reference that the provider passes back in its webhook; configure the provider to call
// /webhooks/payment with an HMAC-SHA256 of the raw body in the "x-signature" header.
function link({ PAYMENT_LINK, WEBHOOK_SECRET }) {
  if (!PAYMENT_LINK || !WEBHOOK_SECRET) throw new Error('Set PAYMENT_LINK and WEBHOOK_SECRET');
  const paid = new Set(); // use a database in production
  return {
    name: 'link',
    async checkout({ amount, currency }) {
      const ref = 'ref_' + crypto.randomUUID();
      const u = new URL(PAYMENT_LINK);
      u.searchParams.set('amount', String(amount)); u.searchParams.set('currency', currency); u.searchParams.set('client_reference_id', ref);
      return { url: u.href, ref };
    },
    async isPaid(ref) { return paid.has(ref); },
    async webhook(raw, headers) {
      const mac = crypto.createHmac('sha256', WEBHOOK_SECRET).update(raw).digest('hex');
      const sig = String(headers['x-signature'] || '');
      if (mac.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(sig))) return false;
      const evt = JSON.parse(raw);
      const ref = evt.client_reference_id || evt.data?.client_reference_id || evt.reference;
      if (ref) paid.add(String(ref));
      return true;
    },
  };
}
