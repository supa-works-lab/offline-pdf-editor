// "Default PDF viewer" = the opt-in PDF-link takeover. Needs Chrome's optional site access.
const ALL = { origins: ['<all_urls>'] };
export async function isDefaultViewer() {
  const { takeover = false } = await chrome.storage.local.get('takeover');
  return takeover && (await chrome.permissions.contains(ALL));
}
/** Must be called from a click handler (Chrome only shows the permission prompt on a user gesture). */
export async function setDefaultViewer(on) {
  let ok = false;
  if (on) ok = await chrome.permissions.request(ALL);
  else await chrome.permissions.remove(ALL).catch(() => {});
  await chrome.storage.local.set({ takeover: ok });
  await chrome.runtime.sendMessage({ type: 'syncTakeover' }).catch(() => {});
  return ok;
}
