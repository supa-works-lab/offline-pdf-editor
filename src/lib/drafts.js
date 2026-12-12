// Drafts and recent files live in the Origin Private File System: on this device only, never synced.
const DIR = 'drafts';
async function dir() {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(DIR, { create: true });
}
export async function saveDraft(id, bytes, meta) {
  const d = await dir();
  const fh = await d.getFileHandle(id + '.pdf', { create: true });
  const w = await fh.createWritable();
  await w.write(bytes); await w.close();
  const mh = await d.getFileHandle(id + '.json', { create: true });
  const mw = await mh.createWritable();
  await mw.write(JSON.stringify({ ...meta, id, savedAt: Date.now(), size: bytes.byteLength })); await mw.close();
}
export async function loadDraft(id) {
  const d = await dir();
  const f = await (await d.getFileHandle(id + '.pdf')).getFile();
  const meta = JSON.parse(await (await (await d.getFileHandle(id + '.json')).getFile()).text());
  return { bytes: new Uint8Array(await f.arrayBuffer()), meta };
}
export async function listDrafts() {
  const d = await dir();
  const out = [];
  for await (const [name, h] of d.entries()) {
    if (name.endsWith('.json')) { try { out.push(JSON.parse(await (await h.getFile()).text())); } catch {} }
  }
  return out.sort((a, b) => b.savedAt - a.savedAt);
}
export async function deleteDraft(id) {
  const d = await dir();
  for (const ext of ['.pdf', '.json']) { try { await d.removeEntry(id + ext); } catch {} }
}
export async function clearDrafts() {
  const root = await navigator.storage.getDirectory();
  try { await root.removeEntry(DIR, { recursive: true }); } catch {}
}
export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
