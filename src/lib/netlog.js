import { icon } from './icons.js';
// In-app network log. Lists every request this page made to anything outside the extension
// (there should be none) plus any request the content security policy blocked.
const external = [];
const blocked = [];
const listeners = new Set();
const isLocal = (u) => /^(chrome-extension|blob|data|about):/.test(u) || u.startsWith(location.origin);

try {
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) if (!isLocal(e.name)) external.push({ url: e.name, type: e.initiatorType, t: new Date() });
    notify();
  }).observe({ type: 'resource', buffered: true });
} catch {}
document.addEventListener('securitypolicyviolation', (e) => {
  blocked.push({ url: e.blockedURI, directive: e.effectiveDirective, t: new Date() });
  notify();
});
function notify() { for (const l of listeners) l(); }

export function mountNetLog(button) {
  const render = () => {
    button.innerHTML = `${icon(external.length ? 'wifi-off' : 'shield-check')}<span>${external.length} external requests</span>`;
    button.classList.toggle('bad', external.length > 0);
    button.title = 'Requests this page sent outside your device. It should stay at 0.';
  };
  listeners.add(render);
  render();
  button.addEventListener('click', () => {
    const local = performance.getEntriesByType('resource').length;
    const d = document.createElement('dialog');
    d.className = 'netlog';
    d.innerHTML = `<h3>Network log</h3>
      <p><b>${external.length}</b> requests left your device. <b>${blocked.length}</b> attempts blocked by the security policy. ${local} files were loaded from inside the extension itself.</p>
      <p class="muted">The manifest grants no network access to the editor pages and their security policy only allows <code>'self'</code>, <code>blob:</code> and <code>data:</code>. Files you open are processed in this tab and in its Web Workers.</p>
      <ul>${[...external.map((e) => `<li class="bad">${e.type}: ${escapeHtml(e.url)}</li>`), ...blocked.map((b) => `<li>blocked (${b.directive}): ${escapeHtml(b.url)}</li>`)].join('') || '<li class="ok">Nothing. No request has left this device.</li>'}</ul>
      <form method="dialog"><button>Close</button></form>`;
    document.body.append(d);
    d.addEventListener('close', () => d.remove());
    d.showModal();
  });
}
export const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
