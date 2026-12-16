// The browser's name for UI text ("Chrome" or "Edge"). The same build runs in both stores.
const brands = (typeof navigator !== 'undefined' && navigator.userAgentData?.brands) || [];
export const BROWSER = brands.some((b) => /Edge/i.test(b.brand)) || /\bEdg\//.test(globalThis.navigator?.userAgent || '') ? 'Edge' : 'Chrome';
/** Fill every <span data-browser> with the browser's name. */
export function applyBrowserName(root = document) { root.querySelectorAll('[data-browser]').forEach((el) => (el.textContent = BROWSER)); }
