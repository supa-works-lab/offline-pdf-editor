// Usage statistics, kept on the user's own Chrome profile: install date, days used, files opened and
// how often each tool is used. Stored in chrome.storage.sync (so it survives reinstalls and follows the
// user's profile when Chrome Sync is on) with a local copy for when sync is off or full.
// Nothing here is ever sent anywhere by the extension; it contains no file names or document data.
const KEY = 'usage';
const LEGACY = ['installedAt', 'opens']; // top-level keys written by 0.6–0.8 builds

const day = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);
const empty = () => ({ v: 1, installedAt: 0, lastUsedAt: 0, lastActiveDay: '', activeDays: 0, opens: 0, tools: {} });

/** Combine two copies (sync + local, or two computers): earliest install, highest counters. */
export function mergeUsage(a = {}, b = {}) {
  const m = { ...empty(), ...a };
  const first = [a.installedAt, b.installedAt].filter((x) => x > 0);
  m.installedAt = first.length ? Math.min(...first) : 0;
  m.lastUsedAt = Math.max(a.lastUsedAt || 0, b.lastUsedAt || 0);
  m.activeDays = Math.max(a.activeDays || 0, b.activeDays || 0);
  m.lastActiveDay = [a.lastActiveDay || '', b.lastActiveDay || ''].sort().pop();
  m.opens = Math.max(a.opens || 0, b.opens || 0);
  m.tools = { ...(a.tools || {}) };
  for (const [k, n] of Object.entries(b.tools || {})) m.tools[k] = Math.max(m.tools[k] || 0, n);
  return m;
}

export async function readUsage() {
  const [s, l] = await Promise.all([
    chrome.storage.sync.get([KEY, ...LEGACY]).catch(() => ({})),
    chrome.storage.local.get([KEY, ...LEGACY]).catch(() => ({})),
  ]);
  const legacy = (o) => ({ installedAt: o.installedAt || 0, opens: o.opens || 0 });
  return mergeUsage(mergeUsage(s[KEY], l[KEY]), mergeUsage(legacy(s), legacy(l)));
}

let queue = Promise.resolve();
/** Read, change and write back both copies. Serialised so quick successive events don't lose counts. */
function update(fn) {
  queue = queue.then(async () => {
    const u = await readUsage();
    fn(u);
    await Promise.all([
      chrome.storage.local.set({ [KEY]: u }),
      chrome.storage.sync.set({ [KEY]: u }).catch(() => {}),
      chrome.storage.sync.remove(LEGACY).catch(() => {}),
      chrome.storage.local.remove(LEGACY).catch(() => {}),
    ]);
    return u;
  }).catch(() => {});
  return queue;
}

function touch(u) {
  const now = Date.now(), today = day(now);
  if (!u.installedAt) u.installedAt = now;
  u.lastUsedAt = now;
  if (u.lastActiveDay !== today) { u.activeDays += 1; u.lastActiveDay = today; }
}

export const ensureInstalledAt = () => update((u) => { if (!u.installedAt) u.installedAt = Date.now(); });
export const noteActive = () => update(touch);
export const noteFileOpened = () => update((u) => { touch(u); u.opens += 1; });
export const noteToolUsed = (name) => update((u) => { touch(u); if (/^[a-zA-Z]{1,24}$/.test(name)) u.tools[name] = (u.tools[name] || 0) + 1; });
export async function resetUsage() {
  await Promise.all([chrome.storage.sync.remove([KEY, ...LEGACY]).catch(() => {}), chrome.storage.local.remove([KEY, ...LEGACY])]);
  return ensureInstalledAt();
}
