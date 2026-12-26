// Petits outils d'interface : échappement, icônes, cartes, rangées, toasts et fenêtres.

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** Échappe une valeur avant de l'insérer dans du HTML. */
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

/** Garde uniquement les URL http(s) ou relatives. */
export function safeUrl(u) {
  const s = String(u || '');
  if (!s) return '';
  if (s.startsWith('/') || s.startsWith('blob:') || /^https?:\/\//i.test(s)) return s;
  return '';
}

const P = {
  play: '<path d="M7 4.5v15a1 1 0 0 0 1.5.86l12.5-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5z" fill="currentColor" stroke="none"/>',
  pause: '<rect x="6" y="4" width="4" height="16" rx="1" fill="currentColor" stroke="none"/><rect x="14" y="4" width="4" height="16" rx="1" fill="currentColor" stroke="none"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
  up: '<path d="M7 11v9H4v-9zM7 11l4-8a2 2 0 0 1 2.9 1.8L13 9h5.5a2 2 0 0 1 2 2.3l-1.2 7A2 2 0 0 1 17.3 20H7"/>',
  down: '<path d="M17 13V4h3v9zM17 13l-4 8a2 2 0 0 1-2.9-1.8L11 15H5.5a2 2 0 0 1-2-2.3l1.2-7A2 2 0 0 1 6.7 4H17"/>',
  share: '<circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="m8.3 10.8 7.4-4.4M8.3 13.2l7.4 4.4"/>',
  download: '<path d="M12 4v11M7 10.5l5 5 5-5M5 20h14"/>',
  back: '<path d="M15 5 8 12l7 7"/>',
  left: '<path d="M15 5 8 12l7 7"/>',
  right: '<path d="m9 5 7 7-7 7"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  volume: '<path d="M4 9.5h3.5L12 5v14l-4.5-4.5H4z" fill="currentColor"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/>',
  mute: '<path d="M4 9.5h3.5L12 5v14l-4.5-4.5H4z" fill="currentColor"/><path d="m16 9.5 5 5M21 9.5l-5 5"/>',
  full: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  unfull: '<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  cc: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M10.5 10.2a2.2 2.2 0 1 0 0 3.6M17 10.2a2.2 2.2 0 1 0 0 3.6"/>',
  pip: '<rect x="3" y="5" width="18" height="14" rx="2"/><rect x="12" y="11" width="7" height="6" rx="1" fill="currentColor"/>',
  next: '<path d="M5 5v14l10-7z" fill="currentColor"/><path d="M19 5v14"/>',
  rew: '<path d="M11 18 4 12l7-6M20 18l-7-6 7-6"/>',
  fwd: '<path d="m13 18 7-6-7-6M4 18l7-6-7-6"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 1 1 8 0v3"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  logout: '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l5-5-5-5M15 12H3"/>',
  history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/>',
  star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z" fill="currentColor"/>',
  crown: '<path d="m3 8 4.5 4L12 5l4.5 7L21 8l-2 11H5z" fill="currentColor"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
  film: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/>',
  sparkle: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/>',
};

/** Logo « G » de Google pour le bouton de connexion. */
export const googleIcon = () => `<svg class="ico g" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.1H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 8 3l5.7-5.7C34 6.1 29.3 4 24 4 13 4 4 13 4 24s9 20 20 20 20-9 20-20c0-1.3-.1-2.6-.4-3.9z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 8 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2A11.9 11.9 0 0 1 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.1H42V20H24v8h11.3a12 12 0 0 1-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.6-.4-3.9z"/></svg>`;

/** Icône SVG en ligne (trait). */
/** Logo officiel TMDB (attribution demandée par TMDB), lien vers leur site. */
export const tmdbLogo = () => `<a class="tmdb-logo" href="https://www.themoviedb.org/" target="_blank" rel="noopener" title="The Movie Database (TMDB)"><img src="/assets/tmdb.svg" alt="TMDB" width="110" height="14" loading="lazy" data-hide-on-error></a>`;

export const icon = (name, cls = '') =>
  `<svg class="ico ${cls}" viewBox="0 0 24 24" aria-hidden="true">${P[name] || ''}</svg>`;

/** Durée en secondes vers « 1 h 32 min » ou « 12 min ». */
export function fmtDuration(sec) {
  if (!sec || !isFinite(sec)) return '';
  const m = Math.round(sec / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
}

/** Temps de lecture : 1:02:03 ou 4:05. */
export function fmtClock(sec) {
  if (!isFinite(sec) || sec < 0) sec = 0;
  const s = Math.floor(sec % 60), m = Math.floor((sec / 60) % 60), h = Math.floor(sec / 3600);
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

/** Affiche générée (dégradé + titre) quand un titre n'a pas d'image. */
export function artFor(item, cls = '') {
  const [a, b] = item.palette || paletteFor(item.title || item.id || '');
  return `<div class="art ${cls}" style="--a:${esc(a)};--b:${esc(b)}"><span>${esc(item.title)}</span></div>`;
}

const PALETTES = [
  ['#0f2a5c', '#00b3ff'], ['#2a0f4d', '#a64dff'], ['#3d0a2e', '#ff3d8b'], ['#0a3d3a', '#00e0b0'],
  ['#3a2a0a', '#ffb020'], ['#141a4d', '#5c7cff'], ['#3d1010', '#ff5c3d'], ['#0d2d1a', '#3dd68c'],
];
export function paletteFor(seed) {
  let h = 0;
  for (const c of String(seed)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return PALETTES[h % PALETTES.length];
}

/** Carte d'un titre (affiche + infos au survol). */
export function card(item, opts = {}) {
  const img = safeUrl(item.poster || item.thumb);
  const progress = opts.progress ? `<div class="bar"><i style="width:${Math.min(100, Math.round(opts.progress * 100))}%"></i></div>` : '';
  const rank = opts.rank ? `<b class="rank">${opts.rank}</b>` : '';
  const meta = [item.year, item.kindLabel].filter(Boolean).map(esc).join(' · ');
  const href = /^#\/[\w/-]+$/.test(item.href || '') ? item.href : `#/title/${encodeURIComponent(item.id)}`;
  return `<a class="card${opts.rank ? ' ranked' : ''}" href="${esc(href)}" data-id="${esc(item.id)}" data-title="${esc(item.title)}">
    ${rank}<div class="poster">${img ? `<img loading="lazy" decoding="async" src="${esc(img)}" alt="" data-fallback>` : artFor(item)}
    ${item.hd ? '<span class="tag hd">HD</span>' : ''}${item.tag ? `<span class="tag prov">${esc(item.tag)}</span>` : ''}${progress}</div>
    <div class="card-meta"><strong>${esc(item.title)}</strong><span>${meta}</span></div></a>`;
}

/** Remplace les images introuvables par une affiche générée (écouteur global, phase de capture). */
export function bindImageFallback() {
  // logo d'attribution manquant : on retire le lien plutôt que d'afficher une image cassée
  const hide = (img) => (img.closest('a') || img).remove();
  document.querySelectorAll('img[data-hide-on-error]').forEach((img) => { if (img.complete && !img.naturalWidth) hide(img); });
  document.addEventListener('error', (e) => {
    const img = e.target;
    if (img instanceof HTMLImageElement && img.hasAttribute('data-hide-on-error')) { hide(img); return; }
    if (!(img instanceof HTMLImageElement) || !img.hasAttribute('data-fallback')) return;
    const holder = img.closest('[data-title]');
    const title = holder?.dataset.title || '';
    const [a, b] = paletteFor(title);
    const art = document.createElement('div');
    art.className = 'art' + (img.classList.contains('cover') ? ' cover' : '');
    art.style.setProperty('--a', a);
    art.style.setProperty('--b', b);
    const span = document.createElement('span');
    span.textContent = title;
    art.append(span);
    img.replaceWith(art);
  }, true);
}

/** Rangée horizontale défilante avec flèches. */
export function row(title, inner, opts = {}) {
  const link = opts.href ? `<a class="row-more" href="${esc(opts.href)}">Tout voir ${icon('right')}</a>` : '';
  return `<section class="row${opts.cls ? ' ' + opts.cls : ''}" ${opts.id ? `id="${esc(opts.id)}"` : ''}>
    <div class="row-head"><h2>${esc(title)}</h2>${link}</div>
    <div class="row-wrap">
      <button class="row-btn prev" aria-label="Précédent" tabindex="-1">${icon('left')}</button>
      <div class="row-track">${inner}</div>
      <button class="row-btn next" aria-label="Suivant" tabindex="-1">${icon('right')}</button>
    </div></section>`;
}

export const skeletonCards = (n = 8) => Array.from({ length: n }, () => '<div class="card sk"><div class="poster"></div><div class="card-meta"><i></i><i></i></div></div>').join('');

/** Active les flèches des rangées d'un conteneur. */
export function bindRows(root) {
  for (const r of $$('.row-wrap', root)) {
    if (r.dataset.bound) continue;
    r.dataset.bound = '1';
    const track = $('.row-track', r);
    const go = (dir) => track.scrollBy({ left: dir * track.clientWidth * 0.85, behavior: 'smooth' });
    $('.prev', r).addEventListener('click', () => go(-1));
    $('.next', r).addEventListener('click', () => go(1));
    const upd = () => {
      r.classList.toggle('at-start', track.scrollLeft < 8);
      r.classList.toggle('at-end', track.scrollLeft + track.clientWidth > track.scrollWidth - 8);
    };
    track.addEventListener('scroll', upd, { passive: true });
    new ResizeObserver(upd).observe(track);
    upd();
  }
}

/** Message éphémère en bas de l'écran. */
export function toast(msg, kind = '') {
  const root = $('#toast-root');
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  root.append(el);
  requestAnimationFrame(() => el.classList.add('in'));
  setTimeout(() => { el.classList.remove('in'); setTimeout(() => el.remove(), 300); }, 3200);
}

/** Fenêtre modale. Retourne { el, close }. */
export function modal(html, opts = {}) {
  const root = $('#modal-root');
  const wrap = document.createElement('div');
  wrap.className = `modal ${opts.cls || ''}`;
  wrap.innerHTML = `<div class="modal-bg" data-close></div><div class="modal-box" role="dialog" aria-modal="true" ${opts.label ? `aria-label="${esc(opts.label)}"` : ''}>
    <button class="modal-x" data-close aria-label="Fermer">${icon('close')}</button>${html}</div>`;
  root.append(wrap);
  const prev = document.activeElement;
  const close = () => {
    wrap.classList.remove('in');
    document.removeEventListener('keydown', onKey);
    setTimeout(() => wrap.remove(), 200);
    prev?.focus?.();
    opts.onClose?.();
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  wrap.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) close(); });
  requestAnimationFrame(() => {
    wrap.classList.add('in');
    ($('[autofocus]', wrap) || $('input,button:not(.modal-x)', wrap))?.focus();
  });
  return { el: wrap, close };
}

/** Débounce simple. */
export function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

/** Date relative courte en français. */
export function fmtAgo(ts) {
  const d = (Date.now() - ts) / 1000;
  if (d < 60) return 'à l\'instant';
  if (d < 3600) return `il y a ${Math.floor(d / 60)} min`;
  if (d < 86400) return `il y a ${Math.floor(d / 3600)} h`;
  if (d < 86400 * 7) return `il y a ${Math.floor(d / 86400)} j`;
  return new Date(ts).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
}
