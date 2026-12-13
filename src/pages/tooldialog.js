// A small modal for tools that need settings before they run (password, split, compress, ...).
// Keeps the sidebar a clean list of actions; parameters live here, with a live summary and
// validation, and the main button only enables when the input makes sense.
import { icon, applyIcons } from '../lib/icons.js';

/**
 * Open a tool dialog.
 * @param {object} o
 * @param {string} o.id         data-dialog id (used by tests and styling)
 * @param {string} o.title
 * @param {string} o.icon       lucide icon name
 * @param {string} [o.intro]    one line under the title (plain text)
 * @param {string} o.body       inner HTML of the settings area
 * @param {string} [o.ok]       main button label
 * @param {boolean} [o.wide]    wider dialog (grids of thumbnails)
 * @param {(d: HTMLDialogElement, api: object) => void} [o.setup]  wire events; may be async
 * @param {(d: HTMLDialogElement) => any} o.submit  return a value to close with, or throw Error to show it
 * @returns {Promise<any|null>} the submit value, or null when cancelled
 */
export function toolDialog(o) {
  return new Promise((resolve) => {
    const d = document.createElement('dialog');
    d.className = 'tool-dialog' + (o.wide ? ' wide' : '');
    d.dataset.dialog = o.id;
    d.innerHTML = `<form method="dialog" novalidate>
      <header><span class="td-ic">${icon(o.icon)}</span><div><h3></h3><p class="muted td-intro"></p></div><button type="button" class="ghost icon-only td-x" data-icon="x" title="Close"></button></header>
      <div class="td-body">${o.body}</div>
      <p class="td-err" hidden></p>
      <footer><span class="td-summary muted"></span><span class="spacer"></span><button type="button" data-cancel>Cancel</button><button type="submit" value="ok" class="primary td-ok"></button></footer>
    </form>`;
    d.querySelector('h3').textContent = o.title;
    d.querySelector('.td-intro').textContent = o.intro || '';
    d.querySelector('.td-intro').hidden = !o.intro;
    d.querySelector('.td-ok').textContent = o.ok || 'Apply';
    applyIcons(d);
    const err = d.querySelector('.td-err');
    const api = {
      /** Show a live summary next to the buttons ("Creates 3 files"). */
      summary(text) { d.querySelector('.td-summary').textContent = text || ''; },
      /** Enable or disable the main button. */
      ready(ok, label) { const b = d.querySelector('.td-ok'); b.disabled = !ok; if (label) b.textContent = label; },
      error(msg) { err.textContent = msg || ''; err.hidden = !msg; },
    };
    let result = null;
    const close = () => d.close();
    d.querySelector('[data-cancel]').onclick = close;
    d.querySelector('.td-x').onclick = close;
    d.querySelector('form').addEventListener('submit', (e) => {
      e.preventDefault();
      try {
        result = o.submit(d);
        if (result === undefined) result = true;
        d.close();
      } catch (ex) { api.error(ex.message || String(ex)); }
    });
    d.addEventListener('input', () => api.error(''), true);
    d.addEventListener('close', () => { d.remove(); resolve(result); });
    document.body.append(d);
    d.showModal();
    o.setup?.(d, api);
    d.querySelector('[autofocus]')?.focus();
  });
}
