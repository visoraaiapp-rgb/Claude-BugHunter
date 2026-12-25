// Téléchargements hors ligne (Premium) : la vidéo MP4 est stockée dans IndexedDB, dans le navigateur.
// Réservé aux contenus du domaine public ou sous licence libre, dont la copie est autorisée.

const DB = 'streamix-downloads';
let dbP = null;

function db() {
  dbP ||= new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('meta', { keyPath: 'key' });
      r.result.createObjectStore('blobs');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbP;
}

async function tx(store, mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode);
    const out = fn(t.objectStore(store));
    t.oncomplete = () => res(out?.result ?? out);
    t.onerror = () => rej(t.error);
  });
}

export const keyOf = (id, ep = 0) => `${id}#${ep}`;

export async function list() {
  try {
    const d = await db();
    return await new Promise((res, rej) => {
      const r = d.transaction('meta').objectStore('meta').getAll();
      r.onsuccess = () => res(r.result.sort((a, b) => b.at - a.at));
      r.onerror = () => rej(r.error);
    });
  } catch { return []; }
}

export async function has(id, ep = 0) {
  return (await list()).some((m) => m.key === keyOf(id, ep));
}

export async function getBlob(id, ep = 0) {
  const d = await db();
  return new Promise((res, rej) => {
    const r = d.transaction('blobs').objectStore('blobs').get(keyOf(id, ep));
    r.onsuccess = () => res(r.result || null);
    r.onerror = () => rej(r.error);
  });
}

export async function remove(key) {
  await tx('meta', 'readwrite', (s) => s.delete(key));
  await tx('blobs', 'readwrite', (s) => s.delete(key));
}

const active = new Map();
export const inProgress = () => [...active.values()];

/**
 * Télécharge une vidéo MP4 et la stocke. onProgress(reçu, total).
 * Si la source refuse la lecture depuis une autre origine (CORS), lève une erreur avec .fallbackUrl.
 */
export async function download(item, ep, source, onProgress = () => {}) {
  const key = keyOf(item.id, ep);
  if (active.has(key)) throw new Error('Téléchargement déjà en cours.');
  if (source.type !== 'mp4') throw new Error('Ce titre n\'est pas disponible au téléchargement.');
  const ctrl = new AbortController();
  const state = { key, title: item.title, received: 0, total: 0, ctrl };
  active.set(key, state);
  try {
    let r;
    try {
      r = await fetch(source.src, { signal: ctrl.signal });
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      const err = new Error('La source ne permet pas l\'enregistrement dans l\'application : le fichier va s\'ouvrir pour un téléchargement classique.');
      err.fallbackUrl = source.src;
      throw err;
    }
    if (!r.ok) throw new Error(`Téléchargement impossible (HTTP ${r.status}).`);
    state.total = +r.headers.get('content-length') || 0;
    if (navigator.storage?.estimate && state.total) {
      const { quota = 0, usage = 0 } = await navigator.storage.estimate();
      if (quota - usage < state.total * 1.1) throw new Error('Espace de stockage insuffisant sur cet appareil.');
    }
    navigator.storage?.persist?.();
    const reader = r.body.getReader();
    const chunks = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      state.received += value.length;
      onProgress(state.received, state.total);
    }
    const blob = new Blob(chunks, { type: 'video/mp4' });
    await tx('blobs', 'readwrite', (s) => s.put(blob, key));
    await tx('meta', 'readwrite', (s) => s.put({
      key, id: item.id, ep, title: item.title, epTitle: item.episodes?.length > 1 ? item.episodes[ep]?.title : '',
      thumb: item.thumb || item.poster || '', palette: item.palette, size: blob.size, height: source.height || 0, at: Date.now(),
      duration: item.episodes?.[ep]?.duration || 0,
    }));
    return blob.size;
  } finally {
    active.delete(key);
  }
}

export function cancel(key) {
  active.get(key)?.ctrl.abort();
}

export function fmtSize(b) {
  if (!b) return '';
  if (b > 1e9) return `${(b / 1e9).toFixed(1).replace('.', ',')} Go`;
  return `${Math.round(b / 1e6)} Mo`;
}
