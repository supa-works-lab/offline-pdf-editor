// Pay-what-you-want page. The extension opens it with ?amount=&currency=&ext=<extension id>.
// The extension id is kept in sessionStorage so the thank-you page (after the provider's
// redirect) can hand the supporter token back to the right extension.
const params = new URLSearchParams(location.search);
const $ = (s) => document.querySelector(s);
const currency = /^[A-Z]{3}$/.test(params.get('currency') || '') ? params.get('currency') : 'EUR';
if (/^[a-p]{32}$/.test(params.get('ext') || '')) sessionStorage.setItem('offlinepdf-ext', params.get('ext'));
$('#cur').textContent = currency;
const fmt = (n) => new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: 0 }).format(n);
const pick = (n) => { $('#amount').value = n; document.querySelectorAll('#amounts button').forEach((b) => b.classList.toggle('on', +b.dataset.v === +n)); };
for (const v of [3, 5, 10, 25, 50]) {
  const b = Object.assign(document.createElement('button'), { textContent: fmt(v) });
  b.dataset.v = v; b.onclick = () => pick(v);
  $('#amounts').append(b);
}
pick(+params.get('amount') || 5);
$('#amount').oninput = () => pick($('#amount').value);
$('#donate').onclick = async () => {
  $('#status').textContent = 'Opening the payment page…';
  const r = await fetch('/api/checkout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ amount: +$('#amount').value, currency }) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { $('#status').textContent = data.error || 'Something went wrong.'; return; }
  if (data.ref) sessionStorage.setItem('offlinepdf-ref', data.ref); // payment-link providers
  location.href = data.url;
};
