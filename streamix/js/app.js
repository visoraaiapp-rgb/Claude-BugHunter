// Démarrage de STREAMIX : comptes, routeur, en-tête, profils et thème.

import { $, $$, esc, icon, toast, bindImageFallback } from './ui.js';
import { store, THEMES } from './store.js';
import { auth } from './auth.js';
import { stopPlayer } from './player.js';
import { avatarSvg, openAuth, pickProfile, recoveryModal } from './views/account.js';
import { upsellModal } from './views/premium.js';

const routes = [
  [/^\/?$/, () => import('./views/home.js').then((m) => m.home)],
  [/^\/(films|series|animation|documentaires)$/, () => import('./views/browse.js').then((m) => m.browseView)],
  [/^\/recherche$/, () => import('./views/browse.js').then((m) => m.searchView)],
  [/^\/nouveautes$/, () => import('./views/nouveautes.js').then((m) => m.nouveautesView)],
  [/^\/nouveautes\/(movie|tv)\/(\d+)$/, () => import('./views/nouveautes.js').then((m) => m.sortieView)],
  [/^\/title\/(.+)$/, () => import('./views/title.js').then((m) => m.titleView)],
  [/^\/watch\/(.+)$/, () => import('./views/title.js').then((m) => m.watchView)],
  [/^\/ma-liste$/, () => import('./views/library.js').then((m) => m.myListView)],
  [/^\/historique$/, () => import('./views/library.js').then((m) => m.historyView)],
  [/^\/telechargements$/, () => import('./views/library.js').then((m) => m.downloadsView)],
  [/^\/premium$/, () => import('./views/premium.js').then((m) => m.premiumView)],
  [/^\/compte$/, () => import('./views/account.js').then((m) => m.accountView)],
  [/^\/profils$/, () => import('./views/account.js').then((m) => m.profilesView)],
  [/^\/parametres$/, () => import('./views/account.js').then((m) => m.settingsView)],
  [/^\/connexion$/, () => import('./views/account.js').then((m) => m.loginView)],
  [/^\/legal$/, () => import('./views/legal.js').then((m) => m.legalView)],
];

export const app = { renderId: 0, depth: 0 };

/** Découpe « #/chemin?x=1#ancre ». */
export function parseHash(h = location.hash) {
  const raw = h.replace(/^#/, '') || '/';
  const [pathAndQuery, anchor = ''] = raw.split('#');
  const [path, qs = ''] = pathAndQuery.split('?');
  return { path: path || '/', query: Object.fromEntries(new URLSearchParams(qs)), anchor };
}

export function go(hash, { replace = false } = {}) {
  if (replace) { history.replaceState(null, '', hash); route(); } else location.hash = hash;
}

/** Retour arrière dans l'application, sinon vers une page de repli. */
export function back(fallback = '#/') {
  if (app.depth > 1) history.back(); else go(fallback, { replace: true });
}

/** Réaffiche la page courante (après un changement de profil, par exemple). */
export const rerender = () => route();

async function route() {
  const id = ++app.renderId;
  const { path, query, anchor } = parseHash();
  const watching = path.startsWith('/watch/');
  if (!watching) stopPlayer();
  // conteneur neuf à chaque page : les écouteurs de la page précédente disparaissent avec lui
  // (la fiche reste visible sous le lecteur quand on lance une lecture)
  const old = $('#view');
  const main = old.cloneNode(watching);
  old.replaceWith(main);
  const found = routes.find(([re]) => re.test(path));
  setNav(path);
  closeMenus();
  if (!found) {
    main.innerHTML = `<section class="page empty"><h1>Page introuvable</h1><p class="muted">Cette page n'existe pas ou plus.</p><a class="btn" href="#/">Retour à l'accueil</a></section>`;
    return;
  }
  const params = path.match(found[0]).slice(1).map(decodeURIComponent);
  try {
    const view = await found[1]();
    if (id !== app.renderId) return;
    const scroll = !watching;
    await view({ main, params, query, anchor, isCurrent: () => id === app.renderId });
    if (scroll && id === app.renderId) {
      if (anchor) document.getElementById(anchor)?.scrollIntoView();
      else window.scrollTo({ top: 0 });
    }
  } catch (e) {
    if (id !== app.renderId) return;
    console.error(e);
    main.innerHTML = `<section class="page empty"><h1>Une erreur est survenue</h1><p class="muted">${esc(e.message || e)}</p><button class="btn" onclick="location.reload()">Recharger</button></section>`;
  }
}

function setNav(path) {
  const key = path === '/' ? 'home' : path.split('/')[1];
  for (const a of $$('#nav a')) a.classList.toggle('on', a.dataset.nav === key);
}

function closeMenus() {
  $('#nav').classList.remove('open');
  $('#burger').setAttribute('aria-expanded', 'false');
  $('.me-menu')?.remove();
}

// ---------- en-tête ----------
export function renderHeader() {
  const me = $('#me');
  const cta = $('#premium-cta');
  const kids = store.profile.kids;
  document.body.classList.toggle('kids', kids);
  for (const a of $$('#nav a')) a.hidden = kids && !['home', 'animation', 'ma-liste'].includes(a.dataset.nav);
  if (auth.premium) {
    cta.className = 'chip-premium';
    cta.innerHTML = `${icon('crown')} Premium`;
    cta.href = '#/compte';
  } else {
    cta.className = 'btn-premium';
    cta.textContent = 'Premium';
    cta.href = '#/premium';
  }
  if (!auth.user) {
    me.innerHTML = `<button class="btn sm" data-login>Connexion</button>`;
    return;
  }
  const p = store.profile;
  me.innerHTML = `<button class="me-btn" aria-haspopup="menu" aria-label="Menu du compte">${avatarSvg(p.avatar, 34)}<span class="me-name">${esc(p.name)}</span></button>`;
}

function openMeMenu() {
  if ($('.me-menu')) { $('.me-menu').remove(); return; }
  const s = store.state;
  const menu = document.createElement('div');
  menu.className = 'me-menu';
  menu.setAttribute('role', 'menu');
  menu.innerHTML = `
    <div class="me-head"><strong>${esc(auth.user.name)}</strong><span>${esc(auth.user.email)}</span>${auth.premium ? `<span class="chip-premium sm">${icon('crown')} Premium</span>` : '<a class="chip-free" href="#/premium">Offre gratuite · passer Premium</a>'}</div>
    <div class="me-profiles">${s.profiles.map((p) => `<button data-profile="${esc(p.id)}" class="${p.id === s.activeProfile ? 'on' : ''}">${avatarSvg(p.avatar, 28)}<span>${esc(p.name)}${p.kids ? ' <em>Enfants</em>' : ''}</span></button>`).join('')}</div>
    <a href="#/profils" role="menuitem">${icon('user')} Gérer les profils</a>
    <a href="#/compte" role="menuitem">${icon('crown')} Compte et abonnement</a>
    <a href="#/historique" role="menuitem">${icon('history')} Historique</a>
    <a href="#/telechargements" role="menuitem">${icon('download')} Téléchargements</a>
    <a href="#/parametres" role="menuitem">${icon('gear')} Paramètres</a>
    <button data-logout role="menuitem">${icon('logout')} Se déconnecter</button>`;
  $('#me').append(menu);
}

export function applyTheme() {
  const want = store.profile.theme || 'aurora';
  const t = THEMES.find((x) => x.id === want && (!x.premium || auth.premium)) || THEMES[0];
  const r = document.documentElement.style;
  r.setProperty('--a', t.a);
  r.setProperty('--b', t.b);
  r.setProperty('--c', t.c);
}

let currentUid;
async function onUser() {
  const uid = auth.user?.id || null;
  if (uid !== currentUid) {
    currentUid = uid;
    await store.switchUser(uid, auth.remote(), auth.user?.name);
    if (uid && store.state.profiles.length > 1 && !sessionStorage.getItem('sx:picked')) pickProfile();
  }
  applyTheme();
  renderHeader();
}

function bindGlobal() {
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-login]')) { e.preventDefault(); openAuth(); return; }
    if (e.target.closest('.me-btn')) { e.stopPropagation(); openMeMenu(); return; }
    const prof = e.target.closest('[data-profile]');
    if (prof && prof.closest('.me-menu')) {
      store.useProfile(prof.dataset.profile);
      sessionStorage.setItem('sx:picked', '1');
      $('.me-menu')?.remove();
      applyTheme();
      renderHeader();
      route();
      toast(`Profil : ${store.profile.name}`);
      return;
    }
    if (e.target.closest('[data-logout]')) {
      $('.me-menu')?.remove();
      sessionStorage.removeItem('sx:picked');
      auth.signOut().then(() => { toast('Vous êtes déconnecté.'); go('#/'); });
      return;
    }
    if (!e.target.closest('.me-menu')) $('.me-menu')?.remove();
  });
  $('#burger').addEventListener('click', () => {
    const open = $('#nav').classList.toggle('open');
    $('#burger').setAttribute('aria-expanded', String(open));
  });
  // recherche instantanée depuis l'en-tête
  const input = $('#search-input');
  let t;
  input.addEventListener('input', () => {
    clearTimeout(t);
    t = setTimeout(() => {
      const q = input.value.trim();
      if (q.length >= 2) go(`#/recherche?q=${encodeURIComponent(q)}`, { replace: parseHash().path === '/recherche' });
    }, 350);
  });
  $('#search-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const q = input.value.trim();
    if (q) { store.addSearch(q); go(`#/recherche?q=${encodeURIComponent(q)}`, { replace: parseHash().path === '/recherche' }); }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && !e.target.closest('input,textarea,select') && !document.documentElement.classList.contains('playing')) {
      e.preventDefault();
      input.focus();
    }
  });
  window.addEventListener('scroll', () => $('#top').classList.toggle('solid', scrollY > 20), { passive: true });
  window.addEventListener('hashchange', () => { app.depth += 1; route(); });
  window.addEventListener('sx:upsell', (e) => upsellModal(e.detail));
  auth.onChange((evt) => {
    if (evt === 'recovery') recoveryModal();
    else if (evt === 'user') onUser().then(() => route());
    else if (evt === 'entitlement') { applyTheme(); renderHeader(); }
  });
  store.on((what) => { if (what === 'profiles' || what === 'profile') { applyTheme(); renderHeader(); } });
}

async function boot() {
  bindImageFallback();
  bindGlobal();
  try { await auth.init(); } catch (e) { console.error(e); toast('Connexion au service de comptes impossible : mode hors ligne.'); }
  await onUser();
  app.depth = 1;
  await route();
  if (auth.mode === 'demo' && !sessionStorage.getItem('sx:demo-note')) {
    sessionStorage.setItem('sx:demo-note', '1');
    toast('Mode démo : comptes et paiements simulés dans ce navigateur.');
  }
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
}

boot();
