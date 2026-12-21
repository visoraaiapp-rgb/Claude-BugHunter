// Steal a Nugget — Admin (SPA sans framework)
'use strict';

// ---------- Outils DOM (aucun innerHTML avec des données) ----------
// replaceChildren() écrirait « null » : on passe toujours par fill()
Element.prototype.fill = function (...kids) { this.replaceChildren(...kids.flat(Infinity).filter((k) => k != null && k !== false)); return this; };
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') el.style.cssText = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
const SVG = 'http://www.w3.org/2000/svg';
function s(tag, attrs, ...kids) {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v != null) el.setAttribute(k, v);
  for (const kid of kids) if (kid != null) el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  return el;
}

const fmt = new Intl.NumberFormat('fr-FR');
const n = (v) => fmt.format(Math.round(v || 0));
const usd = (v) => new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'USD' }).format(v || 0);
function short(v) {
  const units = [[1e12, ' T'], [1e9, ' Md'], [1e6, ' M'], [1e3, ' k']];
  for (const [d, u] of units) if (Math.abs(v) >= d) return (v / d).toFixed(v / d >= 100 ? 0 : 1).replace('.', ',') + u;
  return n(v);
}
const dateFr = (iso) => new Date(iso + (iso.length === 10 ? 'T12:00:00Z' : '')).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
const fromTs = (ts) => new Date(ts * 1000).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
const ago = (ts) => {
  const d = Math.floor((Date.now() / 1000 - ts) / 86400);
  return d <= 0 ? "aujourd'hui" : d === 1 ? 'hier' : `il y a ${d} j`;
};

const RARITY = {
  Common: ['Commun', '#c8c8d2'], Uncommon: ['Peu commun', '#55dc6e'], Rare: ['Rare', '#46a0ff'], Epic: ['Épique', '#b45aff'],
  Legendary: ['Légendaire', '#ffc828'], Mythic: ['Mythique', '#ff3c46'], Secret: ['Secret', '#ffffff'],
};
const rarity = (id) => h('span', { class: 'rar', style: `--c:${(RARITY[id] || [0, '#999'])[1]}` }, (RARITY[id] || [id])[0]);

function toast(msg, kind) {
  const t = h('div', { class: 'toast' + (kind === 'error' ? ' error' : ''), role: 'status' }, msg);
  document.getElementById('toasts').append(t);
  setTimeout(() => t.remove(), 4500);
}

// ---------- API ----------
async function api(path, body) {
  const opts = body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json', 'x-san-admin': '1' }, body: JSON.stringify(body) };
  const res = await fetch(path, { credentials: 'same-origin', ...opts });
  let data = {};
  try { data = await res.json(); } catch {}
  if (res.status === 401 && path !== '/api/login') { state.user = null; render(); throw new Error('Session expirée'); }
  if (!res.ok) throw new Error(data.error || `Erreur ${res.status}`);
  return data;
}

// Exécute une action de bouton avec état « occupé » et toast
async function action(btn, fn, okMsg) {
  if (btn) btn.disabled = true;
  try {
    const r = await fn();
    if (okMsg) toast(typeof okMsg === 'function' ? okMsg(r) : okMsg);
    return r;
  } catch (e) {
    toast(e.message, 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}

// ---------- État & routeur ----------
const state = { user: null, demo: false, demoHint: null, config: null };
const PAGES = [
  ['dashboard', '📊', 'Tableau de bord'],
  ['players', '🧑‍🚀', 'Joueurs'],
  ['jeu', '🎮', 'Jouer'],
  ['live', '⚡', 'Live ops'],
  ['club', '⭐', 'Nugget Club'],
  ['audit', '📜', 'Journal'],
  ['settings', '⚙️', 'Réglages'],
];
const current = () => (location.hash.replace(/^#\/?/, '').split('?')[0] || 'dashboard');

async function boot() {
  const me = await api('/api/me').catch(() => ({}));
  Object.assign(state, { user: me.user, demo: me.demo, demoHint: me.demoHint });
  if (state.user) state.config = await api('/api/config').catch(() => null);
  render();
}
window.addEventListener('hashchange', () => render());

// Mobile : chaque cellule connaît le titre de sa colonne (fiches empilées en CSS),
// et l'onglet actif du menu est ramené à l'écran.
function labelTables(root) {
  for (const table of root.querySelectorAll('table')) {
    const heads = [...table.querySelectorAll('thead th')].map((th) => th.textContent.trim());
    const cols = heads.length || (table.querySelector('tbody tr') || { children: [] }).children.length;
    table.classList.toggle('stack', cols >= 3);
    table.classList.toggle('nohead', !heads.length);
    for (const tr of table.querySelectorAll('tbody tr')) [...tr.children].forEach((td, i) => { td.dataset.label = heads[i] || ''; });
  }
}
new MutationObserver(() => labelTables(document)).observe(document.getElementById('app'), { childList: true, subtree: true });
function centerActiveTab() {
  const nav = document.querySelector('.nav'), a = nav && nav.querySelector('a.active');
  if (a && nav.scrollWidth > nav.clientWidth) nav.scrollLeft += a.getBoundingClientRect().left - nav.getBoundingClientRect().left - (nav.clientWidth - a.offsetWidth) / 2;
}

function render() {
  const app = document.getElementById('app');
  app.replaceChildren();
  if (state.demo) app.append(h('div', { class: 'demo-banner' }, '🧪 MODE DÉMO — données inventées. Ajoute ta clé Roblox Open Cloud dans .env pour voir les vraies données.'));
  if (!state.user) return app.append(loginView());
  const page = PAGES.find((p) => p[0] === current()) || PAGES[0];
  const main = h('main');
  app.append(h('div', { class: 'layout' },
    h('aside', { class: 'sidebar' },
      h('div', { class: 'brand' }, h('img', { src: '/logo.png', alt: '' }), h('div', null, 'Steal a Nugget', h('small', null, 'ADMINISTRATION'))),
      h('nav', { class: 'nav' }, PAGES.map(([id, ico, label]) =>
        h('a', { href: `#/${id}`, class: id === page[0] ? 'active' : '' }, h('span', { class: 'ico' }, ico), label))),
      h('div', { class: 'spacer' }),
      h('div', { class: 'who' }, '👤 ', state.user),
      h('button', { class: 'btn ghost small', onclick: logout }, 'Se déconnecter')),
    main));
  centerActiveTab();
  VIEWS[page[0]](main);
}

async function logout() {
  await api('/api/logout', {}).catch(() => {});
  state.user = null;
  render();
}

// ---------- Connexion ----------
function loginView() {
  const err = h('div', { class: 'error-text', role: 'alert' });
  const user = h('input', { id: 'u', name: 'username', autocomplete: 'username', required: true, value: state.demoHint?.username || '' });
  const pass = h('input', { id: 'p', name: 'password', type: 'password', autocomplete: 'current-password', required: true });
  const btn = h('button', { class: 'btn primary', type: 'submit' }, 'Se connecter');
  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      err.textContent = '';
      btn.disabled = true;
      try {
        await api('/api/login', { username: user.value, password: pass.value });
        await boot();
      } catch (ex) {
        err.textContent = ex.message;
      } finally { btn.disabled = false; }
    },
  }, h('label', { for: 'u' }, 'Identifiant'), user, h('label', { for: 'p' }, 'Mot de passe'), pass, btn, err);
  return h('div', { class: 'login-wrap' }, h('div', { class: 'card login' },
    h('img', { src: '/logo.png', alt: 'Steal a Nugget' }),
    h('h1', null, 'Admin'),
    h('p', { class: 'muted small' }, 'Espace réservé au créateur du jeu.'),
    form,
    state.demoHint?.password ? h('p', { class: 'callout small' }, 'Démo : ', h('code', null, state.demoHint.username), ' / ', h('code', null, state.demoHint.password)) : null));
}

// ---------- Graphique en barres (série unique) ----------
function barChart({ rows, key, label, unit = '' }) {
  const wrap = h('div', { class: 'chart' });
  const W = 640, H = 220, pad = { l: 44, r: 8, t: 12, b: 26 };
  const max = Math.max(1, ...rows.map((r) => r[key]));
  const step = niceStep(max / 4);
  const top = Math.ceil(max / step) * step;
  const iw = W - pad.l - pad.r, ih = H - pad.t - pad.b;
  const bw = iw / rows.length;
  const barW = Math.max(4, Math.min(28, bw - 6));
  const y = (v) => pad.t + ih - (v / top) * ih;
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `${label} par jour, ${rows.length} jours` });
  for (let v = 0; v <= top; v += step) {
    svg.append(s('line', { class: 'grid-line', x1: pad.l, x2: W - pad.r, y1: y(v), y2: y(v) }));
    svg.append(s('text', { class: 'axis-text', x: pad.l - 8, y: y(v) + 4, 'text-anchor': 'end' }, short(v)));
  }
  const tip = h('div', { class: 'tooltip hidden' });
  const bars = [];
  rows.forEach((r, i) => {
    const cx = pad.l + bw * i + bw / 2;
    const bh = Math.max(0, y(0) - y(r[key]));
    const rr = Math.min(4, barW / 2, bh);
    // barre aux coins supérieurs arrondis (4 px), ancrée sur la ligne de base
    const x0 = cx - barW / 2, x1 = cx + barW / 2, yb = y(0), yt = yb - bh;
    const d = bh <= 0 ? '' : `M${x0},${yb} V${yt + rr} Q${x0},${yt} ${x0 + rr},${yt} H${x1 - rr} Q${x1},${yt} ${x1},${yt + rr} V${yb} Z`;
    const bar = s('path', { class: 'bar', d });
    bars.push(bar);
    svg.append(bar);
    if ((rows.length - 1 - i) % Math.ceil(rows.length / 7) === 0) {
      svg.append(s('text', { class: 'axis-text', x: cx, y: H - 8, 'text-anchor': 'middle' }, dateFr(r.date)));
    }
    const hit = s('rect', { class: 'hit', x: pad.l + bw * i, y: pad.t, width: bw, height: ih });
    hit.addEventListener('mouseenter', () => {
      bars.forEach((b, j) => b.classList.toggle('dim', j !== i));
      tip.replaceChildren(h('div', { class: 'muted small' }, new Date(r.date + 'T12:00:00Z').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })), h('b', null, n(r[key]), unit), ' ', h('span', { class: 'muted small' }, label.toLowerCase()));
      tip.classList.remove('hidden');
      const box = svg.getBoundingClientRect();
      tip.style.left = `${(cx / W) * box.width}px`;
      tip.style.top = `${(yt / H) * box.height - 8}px`;
    });
    svg.append(hit);
  });
  svg.addEventListener('mouseleave', () => { bars.forEach((b) => b.classList.remove('dim')); tip.classList.add('hidden'); });
  svg.append(s('line', { x1: pad.l, x2: W - pad.r, y1: y(0), y2: y(0), stroke: '#ffffff33' }));
  wrap.append(svg, tip);
  return wrap;
}
function niceStep(raw) {
  const p = 10 ** Math.floor(Math.log10(raw || 1));
  const f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}

function chartCard(title, rows, key, label, unit) {
  const body = h('div');
  const total = rows.reduce((a, r) => a + r[key], 0);
  const showChart = () => body.replaceChildren(barChart({ rows, key, label, unit }));
  const showTable = () => body.replaceChildren(h('div', { class: 'table-wrap' }, h('table', null,
    h('thead', null, h('tr', null, h('th', null, 'Jour'), h('th', { class: 'num' }, label))),
    h('tbody', null, rows.slice().reverse().map((r) => h('tr', null, h('td', null, dateFr(r.date)), h('td', { class: 'num' }, n(r[key]) + unit)))))));
  const bChart = h('button', { class: 'on', type: 'button' }, 'Graphique');
  const bTable = h('button', { type: 'button' }, 'Tableau');
  bChart.onclick = () => { bChart.classList.add('on'); bTable.classList.remove('on'); showChart(); };
  bTable.onclick = () => { bTable.classList.add('on'); bChart.classList.remove('on'); showTable(); };
  showChart();
  return h('div', { class: 'card chart-card' },
    h('div', { class: 'head' }, h('div', null, h('h3', null, title), h('div', { class: 'total' }, `${n(total)}${unit} sur ${rows.length} jours`)), h('div', { class: 'seg' }, bChart, bTable)),
    body);
}

// ---------- Vues ----------
const VIEWS = {};

function tile(label, value, sub, cls) {
  return h('div', { class: 'tile ' + (cls || '') }, h('div', { class: 'label' }, label), h('div', { class: 'value' }, value), sub ? h('div', { class: 'sub' }, sub) : null);
}
function delta(cur, prev) {
  if (!prev) return null;
  const p = Math.round(((cur - prev) / prev) * 100);
  return h('span', { class: 'delta ' + (p >= 0 ? 'up' : 'down') }, `${p >= 0 ? '▲' : '▼'} ${Math.abs(p)} %`);
}
const loading = (el, txt = 'Chargement…') => el.replaceChildren(h('p', { class: 'muted' }, txt));

VIEWS.dashboard = async (main) => {
  const head = h('div', { class: 'page-head' }, h('div', null, h('h1', null, 'Tableau de bord'), h('div', { class: 'muted' }, 'Ton jeu en un coup d’œil')),
    h('button', { class: 'btn', onclick: () => load(true) }, '↻ Actualiser'));
  const body = h('div');
  main.append(head, body);
  async function load(fresh) {
    loading(body);
    try {
      const o = await api('/api/overview' + (fresh ? '?fresh=1' : ''));
      const g = o.game || {};
      const likes = g.upVotes + g.downVotes ? Math.round((g.upVotes / (g.upVotes + g.downVotes)) * 100) : null;
      body.fill(
        o.live ? h('div', { class: 'live-banner' }, `⚡ Multiplicateur global ×${o.live.mult} actif jusqu’à ${new Date(o.live.untilTs * 1000).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`) : null,
        h('h2', null, 'En ce moment'),
        h('div', { class: 'tiles' },
          tile('Joueurs en ligne', n(g.playing), 'tous serveurs confondus', 'accent'),
          tile('Visites totales', short(g.visits || 0)),
          tile('Favoris', short(g.favorites || 0)),
          tile('Avis positifs', likes == null ? '—' : `${likes} %`, `${n(g.upVotes)} 👍  ·  ${n(g.downVotes)} 👎`)),
        h('h2', null, '7 derniers jours'),
        h('div', { class: 'tiles' },
          tile('Entrées', n(o.week.joins), h('span', null, delta(o.week.joins, o.prevWeek.joins), ' vs semaine d’avant')),
          tile('Nouveaux joueurs', n(o.week.newPlayers), h('span', null, delta(o.week.newPlayers, o.prevWeek.newPlayers), ' vs semaine d’avant')),
          tile('Robux dépensés', n(o.week.robux), `≈ ${n(o.week.robux * 0.7)} pour toi (70 %)`),
          tile('Vols réussis', n(o.week.steals), `${n(o.week.rebirths)} renaissances`),
          tile('⭐ Nugget Club', n(o.club.members), `≈ ${usd(o.club.grossMonthlyUsd)} / mois (brut)`, 'accent')),
        h('div', { class: 'grid g2' },
          chartCard('Entrées par jour', o.days, 'joins', 'Entrées', ''),
          chartCard('Robux dépensés par jour', o.days, 'robux', 'Robux', ' R$')),
        h('p', { class: 'muted small' }, `Statistiques enregistrées par le jeu (StatsService) toutes les minutes, jour UTC. Mis à jour : ${new Date(o.updatedAt).toLocaleTimeString('fr-FR')}.`));
    } catch (e) {
      body.replaceChildren(h('div', { class: 'callout warn' }, '⚠️ ', e.message));
    }
  }
  load(false);
};

VIEWS.players = (main) => {
  const cfg = state.config;
  const q = h('input', { placeholder: 'Pseudo Roblox ou identifiant (ex. NuggetKing)', 'aria-label': 'Rechercher un joueur', autocomplete: 'off' });
  const go = h('button', { class: 'btn primary', type: 'submit' }, 'Rechercher');
  const out = h('div', { style: 'margin-top:18px' });
  main.append(
    h('div', { class: 'page-head' }, h('div', null, h('h1', null, 'Joueurs'), h('div', { class: 'muted' }, 'Consulter et modifier une sauvegarde, expulser, bannir'))),
    h('form', { class: 'card row', onsubmit: (e) => { e.preventDefault(); search(); } }, q, go),
    out);
  if (state.demo) out.append(h('p', { class: 'muted small' }, 'Essaie : NuggetKing, CrispyLeo, SauceBoss, FryThief…'));

  async function search() {
    if (!q.value.trim()) return;
    loading(out, 'Recherche…');
    const r = await action(go, () => api('/api/players/search?q=' + encodeURIComponent(q.value.trim())));
    if (!r) return out.replaceChildren();
    show(r);
  }

  function show(p) {
    const u = p.user;
    const sv = p.save;
    const banned = p.restriction && p.restriction.active;
    const post = (path, body, msg) => async (e) => {
      const r = await action(e.currentTarget, () => api(`/api/players/${u.id}/${path}`, body()), msg);
      if (r) { const fresh = await api('/api/players/search?q=' + u.id).catch(() => null); if (fresh) show(fresh); }
    };

    const headCard = h('div', { class: 'card' }, h('div', { class: 'player-head' },
      h('div', { class: 'avatar' }, p.avatar ? h('img', { src: p.avatar, alt: '' }) : u.name[0].toUpperCase()),
      h('div', { style: 'flex:1' },
        h('h2', { style: 'margin:0' }, u.displayName, ' ', h('span', { class: 'muted small' }, '@' + u.name)),
        h('div', { class: 'muted small' }, `ID ${u.id} · compte créé le ${new Date(u.created).toLocaleDateString('fr-FR')}`),
        h('div', { style: 'margin-top:6px;display:flex;gap:6px;flex-wrap:wrap' },
          banned ? h('span', { class: 'pill bad' }, '⛔ Banni' + (p.restriction.duration ? ` (${Math.round(parseInt(p.restriction.duration, 10) / 3600)} h)` : ' (permanent)')) : h('span', { class: 'pill good' }, '✓ Autorisé'),
          p.club ? h('span', { class: 'pill warn' }, '⭐ Nugget Club') : null,
          sv ? h('span', { class: 'pill' }, sv.lang === 'en' ? '🇬🇧 English' : '🇫🇷 Français') : h('span', { class: 'pill' }, 'Jamais joué'))),
      h('a', { class: 'btn small', href: `https://www.roblox.com/users/${u.id}/profile`, target: '_blank', rel: 'noopener noreferrer' }, 'Profil Roblox ↗')));

    const parts = [headCard];
    if (sv) {
      parts.push(h('div', { class: 'tiles', style: 'margin-top:16px' },
        tile('Argent', '💰 ' + short(sv.cash), n(sv.cash)),
        tile('Renaissances', '🔁 ' + sv.rebirths),
        tile('Nuggets', String(sv.slots.length), `sur ${cfg.maxSlots} emplacements max.`),
        tile('Revenu de base', short(sv.baseIncome) + ' /s', 'hors bonus et renaissances')));

      parts.push(h('div', { class: 'card' }, h('h3', null, 'Base du joueur'),
        sv.slots.length ? h('div', { class: 'slots' }, sv.slots.map((sl) => h('div', { class: 'slot' },
          h('div', { class: 'n' }, `EMPLACEMENT ${sl.slot}`),
          h('div', { class: 'name' }, sl.name),
          rarity(sl.rarity),
          sl.mut !== 'None' ? h('div', { class: 'small' }, (cfg.mutations.find((m) => m.id === sl.mut) || {}).name || sl.mut) : null,
          h('div', { class: 'small muted' }, short(sl.income) + ' /s'),
          h('button', { class: 'btn small danger x', title: 'Retirer ce nugget', 'aria-label': `Retirer ${sl.name}`, onclick: (e) => {
            if (confirm(`Retirer ${sl.name} de l’emplacement ${sl.slot} ?`)) post('edit', () => ({ removeSlot: sl.slot }), 'Nugget retiré')(e);
          } }, '✕')))) : h('p', { class: 'muted' }, 'Base vide.')));

      const cash = h('input', { type: 'number', min: 0, step: 1, value: sv.cash, 'aria-label': 'Argent' });
      const reb = h('input', { type: 'number', min: 0, max: 1000, step: 1, value: sv.rebirths, 'aria-label': 'Renaissances' });
      const nug = h('select', { 'aria-label': 'Nugget' }, cfg.nuggets.map((x) => h('option', { value: x.id }, `${x.name} — ${(RARITY[x.rarity] || [x.rarity])[0]}`)));
      const mut = h('select', { 'aria-label': 'Mutation' }, cfg.mutations.map((x) => h('option', { value: x.id }, x.id === 'None' ? 'Sans mutation' : `${x.name} (×${x.mult})`)));
      parts.push(h('div', { class: 'grid g2', style: 'margin-top:16px' },
        h('div', { class: 'card' }, h('h3', null, 'Modifier la sauvegarde'),
          h('label', null, 'Argent'), h('div', { class: 'row' }, cash, h('button', { class: 'btn', onclick: post('edit', () => ({ cash: Number(cash.value) }), 'Argent modifié') }, 'Appliquer')),
          h('label', null, 'Renaissances'), h('div', { class: 'row' }, reb, h('button', { class: 'btn', onclick: post('edit', () => ({ rebirths: Number(reb.value) }), 'Renaissances modifiées') }, 'Appliquer')),
          h('label', null, 'Donner un nugget'), h('div', { class: 'row' }, nug, mut),
          h('div', { class: 'row', style: 'margin-top:10px' }, h('button', { class: 'btn primary', onclick: post('edit', () => ({ addNugget: { id: nug.value, mut: mut.value } }), (r) => r.changes.join(', ')) }, '🎁 Donner')),
          h('p', { class: 'muted small' }, 'Si le joueur est en ligne, son serveur recharge la sauvegarde aussitôt.')),
        moderationCard(u, banned, post)));
    } else {
      parts.push(h('div', { class: 'grid g2', style: 'margin-top:16px' },
        h('div', { class: 'card' }, h('h3', null, 'Pas de sauvegarde'), h('p', { class: 'muted' }, 'Ce joueur n’a encore jamais joué à Steal a Nugget.')),
        moderationCard(u, banned, post)));
    }
    out.fill(parts);
  }

  function moderationCard(u, banned, post) {
    const hours = h('select', { 'aria-label': 'Durée du bannissement' },
      [[1, '1 heure'], [24, '1 jour'], [72, '3 jours'], [168, '7 jours'], [720, '30 jours'], [0, 'Définitif']].map(([v, t]) => h('option', { value: v }, t)));
    const reason = h('input', { placeholder: 'Raison privée (pour toi)', maxlength: 300 });
    const shown = h('input', { placeholder: 'Message affiché au joueur', maxlength: 200, value: 'Non-respect des règles du jeu' });
    return h('div', { class: 'card' }, h('h3', null, 'Modération'),
      h('div', { class: 'row' }, h('button', { class: 'btn', onclick: post('kick', () => ({ reason: 'Expulsé par un administrateur' }), 'Expulsion envoyée (s’il est en ligne)') }, '👢 Expulser')),
      banned
        ? h('div', null, h('p', { class: 'muted small' }, 'Ce joueur est banni de l’expérience.'), h('button', { class: 'btn primary', onclick: post('unban', () => ({}), 'Joueur débanni') }, 'Lever le bannissement'))
        : h('div', null,
          h('label', null, 'Bannir de l’expérience'), hours, reason, h('div', { style: 'height:8px' }), shown,
          h('div', { class: 'row', style: 'margin-top:10px' }, h('button', { class: 'btn danger', onclick: (e) => {
            if (!reason.value.trim()) return toast('Indique une raison privée.', 'error');
            if (confirm(`Bannir @${u.name} ?`)) post('ban', () => ({ hours: Number(hours.value), reason: reason.value, displayReason: shown.value }), 'Joueur banni')(e);
          } }, '⛔ Bannir'))),
      h('hr', { style: 'border:0;border-top:1px solid var(--line);margin:16px 0' }),
      h('button', { class: 'btn danger small', onclick: (e) => {
        if (prompt(`Réinitialiser TOUTE la progression de @${u.name} ? Tape RESET pour confirmer.`) === 'RESET') post('edit', () => ({ reset: true }), 'Progression réinitialisée')(e);
      } }, 'Réinitialiser la progression'));
  }
};

VIEWS.live = (main) => {
  const cfg = state.config;
  const fr = h('textarea', { maxlength: 180, placeholder: 'Ex. : Double argent ce week-end ! 🍗' });
  const en = h('textarea', { maxlength: 180, placeholder: 'Ex.: Double cash this weekend! 🍗 (vide = texte français)' });
  const mult = h('select', { 'aria-label': 'Multiplicateur' }, [1.5, 2, 3, 5].map((v) => h('option', { value: v }, `×${String(v).replace('.', ',')}`)));
  mult.value = '2';
  const mins = h('select', { 'aria-label': 'Durée' }, [[15, '15 min'], [30, '30 min'], [60, '1 heure'], [120, '2 heures'], [360, '6 heures'], [1440, '24 heures']].map(([v, t]) => h('option', { value: v }, t)));
  mins.value = '60';
  const confirmBox = h('input', { placeholder: 'Tape FERMER', 'aria-label': 'Confirmation' });

  main.append(
    h('div', { class: 'page-head' }, h('div', null, h('h1', null, 'Live ops'), h('div', { class: 'muted' }, 'Agis sur tous les serveurs en direct (MessagingService)'))),
    h('div', { class: 'card', style: 'margin-bottom:16px' }, h('h3', null, 'Lancer un événement'),
      h('div', { class: 'grid g2' }, cfg.events.map((ev) => h('div', { class: 'slot' },
        h('div', { class: 'name' }, ev.name), h('div', { class: 'small muted' }, `${ev.description} · ${ev.duration} s`),
        h('button', { class: 'btn small primary', style: 'margin-top:8px', onclick: (e) => action(e.currentTarget, () => api('/api/live/event', { id: ev.id }), `${ev.name} lancé sur tous les serveurs`) }, 'Lancer'))))),
    h('div', { class: 'grid g2' },
      h('div', { class: 'card' }, h('h3', null, '📢 Annonce à tous les joueurs'),
        h('label', null, 'Français'), fr, h('label', null, 'Anglais'), en,
        h('div', { class: 'row', style: 'margin-top:10px' }, h('button', { class: 'btn primary', onclick: (e) => action(e.currentTarget, () => api('/api/live/announce', { fr: fr.value, en: en.value }), 'Annonce envoyée') }, 'Envoyer'))),
      h('div', { class: 'card' }, h('h3', null, '💰 Multiplicateur d’argent global'),
        h('p', { class: 'muted small' }, 'S’ajoute aux autres bonus. Reste actif sur les nouveaux serveurs jusqu’à la fin.'),
        h('div', { class: 'row' }, h('div', null, h('label', null, 'Bonus'), mult), h('div', null, h('label', null, 'Durée'), mins)),
        h('div', { class: 'row', style: 'margin-top:12px' },
          h('button', { class: 'btn primary', onclick: (e) => action(e.currentTarget, () => api('/api/live/multiplier', { value: Number(mult.value), minutes: Number(mins.value) }), `Multiplicateur ×${mult.value} activé`) }, 'Activer'),
          h('button', { class: 'btn', onclick: (e) => action(e.currentTarget, () => api('/api/live/multiplier', { value: 1 }), 'Multiplicateur arrêté') }, 'Arrêter')))),
    h('div', { class: 'card', style: 'margin-top:16px;border-color:#ff546855' }, h('h3', null, '🛑 Fermer tous les serveurs'),
      h('p', { class: 'muted small' }, 'Expulse tout le monde avec un message (utile après une mise à jour). Les progrès sont sauvegardés à la sortie.'),
      h('div', { class: 'row' }, confirmBox, h('button', { class: 'btn danger', onclick: (e) => action(e.currentTarget, () => api('/api/live/shutdown', { confirm: confirmBox.value }), 'Fermeture envoyée à tous les serveurs') }, 'Fermer les serveurs'))));
};

VIEWS.jeu = (main) => {
  const link = location.origin + '/jeu/';
  const share = async (url, okMsg) => {
    try {
      if (navigator.share) await navigator.share({ title: 'Steal a Nugget', text: 'Viens jouer à Steal a Nugget avec moi ! 🍗', url });
      else { await navigator.clipboard.writeText(url); toast(okMsg || 'Lien copié'); }
    } catch { /* partage annulé */ }
  };
  const copy = async (url) => { try { await navigator.clipboard.writeText(url); toast('Lien copié'); } catch { toast('Copie impossible : sélectionne le lien à la main', 'error'); } };
  const linkBox = (url) => h('input', { value: url, readonly: true, 'aria-label': 'Lien', onfocus: (e) => e.currentTarget.select() });
  const roomInput = h('input', { placeholder: 'ex. : potes', maxlength: 12, 'aria-label': 'Nom de la salle' });
  const roomOut = h('div', { class: 'row', style: 'margin-top:10px' });
  const makeRoom = () => {
    const code = (roomInput.value.toLowerCase().replace(/[^a-z0-9-]/g, '') || Math.random().toString(36).slice(2, 8)).slice(0, 12);
    roomInput.value = code;
    const url = `${link}?salle=${code}`;
    roomOut.fill(linkBox(url), h('button', { class: 'btn', onclick: () => copy(url) }, 'Copier'),
      h('button', { class: 'btn', onclick: () => share(url) }, 'Partager'),
      h('a', { class: 'btn primary', href: url, target: '_blank', rel: 'noopener' }, 'Ouvrir'));
  };
  const live = h('div');
  main.append(
    h('div', { class: 'page-head' }, h('div', null, h('h1', null, '🎮 Jouer à Steal a Nugget'),
      h('div', { class: 'muted' }, 'Version web multijoueur du jeu, installable comme une appli. Tu es connecté en admin : le bouton 🛠️ en jeu ouvre les outils de test.'))),
    h('div', { class: 'grid g2' },
      h('div', { class: 'card' }, h('h3', null, '▶️ Tester le jeu'),
        h('p', { class: 'muted small' }, 'Ouvre le jeu dans un nouvel onglet. Outils admin en jeu : argent, lancer un événement, faire apparaître un nugget, ajouter des bots, réinitialiser.'),
        h('a', { class: 'btn primary', href: '/jeu/?app=admin', target: '_blank', rel: 'noopener' }, 'Lancer le jeu (version admin)'),
        h('p', { class: 'muted small', style: 'margin-top:10px' }, 'Connecté ici, tu as l’icône Admin (« SaN Admin ») sur tous les liens du jeu, y compris celui des amis. Tes amis ont toujours l’icône classique. Pour voir leur version : ajoute ?app=ami au lien.')),
      h('div', { class: 'card' }, h('h3', null, '📲 Lien à partager aux amis'),
        h('p', { class: 'muted small' }, 'Tes amis ouvrent ce lien et jouent tout de suite, sans compte. Pour l’installer avec l’icône : Android/Chrome → « Installer l’appli » ; iPhone/Safari → Partager → « Sur l’écran d’accueil ».'),
        h('div', { class: 'row' }, linkBox(link), h('button', { class: 'btn', onclick: () => copy(link) }, 'Copier'), h('button', { class: 'btn primary', onclick: () => share(link) }, 'Partager')))),
    h('div', { class: 'card', style: 'margin-top:16px' }, h('h3', null, '🔒 Salle privée'),
      h('p', { class: 'muted small' }, 'Seuls ceux qui ont ce lien rejoignent la même partie (8 joueurs max, des bots complètent jusqu’à 4).'),
      h('div', { class: 'row' }, roomInput, h('button', { class: 'btn primary', onclick: makeRoom }, 'Créer le lien')), roomOut),
    h('div', { class: 'card', style: 'margin-top:16px' }, h('h3', null, '👥 En ce moment sur la version web'), live));
  const refresh = async () => {
    if (!live.isConnected) return clearInterval(timer);
    try {
      const r = await api('/api/webgame');
      live.fill(h('div', { class: 'tiles' }, tile('Joueurs connectés', n(r.players), null, 'accent'), tile('Parties ouvertes', n(r.rooms.length)), tile('Bots en jeu', n(r.bots))),
        r.rooms.length ? h('div', { class: 'table-wrap' }, h('table', null,
          h('thead', null, h('tr', null, h('th', null, 'Salle'), h('th', { class: 'num' }, 'Joueurs'), h('th', null, 'Pseudos'))),
          h('tbody', null, r.rooms.map((rm) => h('tr', null, h('td', null, h('code', null, rm.code)), h('td', { class: 'num' }, n(rm.players)), h('td', null, rm.names.join(', '))))))) : h('p', { class: 'muted small' }, 'Personne pour l’instant.'));
    } catch (e) { live.fill(h('div', { class: 'callout warn' }, '⚠️ ', e.message)); }
  };
  const timer = setInterval(refresh, 5000);
  refresh();
};

VIEWS.club = async (main) => {
  const cfg = state.config;
  const body = h('div');
  main.append(h('div', { class: 'page-head' }, h('div', null, h('h1', null, '⭐ Nugget Club'), h('div', { class: 'muted' }, `Abonnement Roblox · ${cfg.subscription.price} · revenus ×${String(cfg.subscription.incomeMult).replace('.', ',')}, +${cfg.subscription.extraSlots} emplacements, badge CLUB`))), body);
  if (!cfg.subscription.id) {
    main.insertBefore(h('div', { class: 'callout warn', style: 'margin-bottom:16px' },
      '⚠️ L’abonnement n’est pas encore branché : crée-le dans Creator Hub (Monétisation → Abonnements), puis colle son ID dans ',
      h('code', null, 'Config.Subscription.Id'), ' (src/shared/Config.luau). Voir Réglages.'), body);
  }
  loading(body);
  try {
    const r = await api('/api/club');
    const sm = r.summary;
    body.replaceChildren(
      h('div', { class: 'tiles' },
        tile('Abonnés actifs', n(sm.members), null, 'accent'),
        tile('Renouvellement auto', n(sm.renewing), sm.members ? `${Math.round((sm.renewing / sm.members) * 100)} % des abonnés` : ''),
        tile('Résiliés (fin de mois)', n(sm.cancelling), 'restent membres jusqu’à l’échéance'),
        tile('Revenu mensuel brut estimé', usd(sm.grossMonthlyUsd), `${n(sm.members)} × ${usd(sm.priceUsd)} · avant part Roblox et taxes`)),
      h('div', { class: 'card' }, h('h3', null, 'Abonnés'),
        r.members.length ? h('div', { class: 'table-wrap' }, h('table', null,
          h('thead', null, h('tr', null, h('th', null, 'Joueur'), h('th', null, 'Membre depuis'), h('th', null, 'Vu en jeu'), h('th', null, 'Statut'), h('th', null, ''))),
          h('tbody', null, r.members.map((m) => h('tr', null,
            h('td', null, h('b', null, m.name), ' ', h('span', { class: 'muted small' }, m.id)),
            h('td', null, fromTs(m.since)),
            h('td', null, ago(m.seen)),
            h('td', null, m.renewing ? h('span', { class: 'pill good' }, '↻ Renouvelle') : h('span', { class: 'pill warn' }, 'Résilié')),
            h('td', { class: 'num' }, h('a', { href: '#/players', onclick: () => sessionStorage.setItem('q', m.id) }, 'Voir'))))))) : h('p', { class: 'muted' }, 'Aucun abonné pour l’instant.'),
        h('p', { class: 'muted small' }, 'La liste vient du jeu : un joueur y apparaît quand il se connecte avec un abonnement actif. Les montants exacts sont dans Creator Hub → Analytique.')));
  } catch (e) {
    body.replaceChildren(h('div', { class: 'callout warn' }, '⚠️ ', e.message));
  }
};

VIEWS.audit = async (main) => {
  const body = h('div', { class: 'card' });
  main.append(h('div', { class: 'page-head' }, h('div', null, h('h1', null, 'Journal'), h('div', { class: 'muted' }, 'Toutes les actions faites depuis cette console'))), body);
  loading(body);
  try {
    const r = await api('/api/audit');
    body.replaceChildren(r.entries.length ? h('div', { class: 'table-wrap' }, h('table', null,
      h('thead', null, h('tr', null, h('th', null, 'Date'), h('th', null, 'Admin'), h('th', null, 'Action'), h('th', null, 'Détails'))),
      h('tbody', null, r.entries.map((e) => h('tr', null,
        h('td', { style: 'white-space:nowrap' }, new Date(e.at).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })),
        h('td', null, e.user), h('td', null, h('b', null, e.action)),
        h('td', { class: 'small muted' }, Object.entries(e.details || {}).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`).join(' · '))))))) : h('p', { class: 'muted' }, 'Aucune action pour l’instant.'));
  } catch (e) {
    body.replaceChildren(h('div', { class: 'callout warn' }, '⚠️ ', e.message));
  }
};

VIEWS.settings = (main) => {
  const c = state.config;
  const ok = (b) => h('span', { class: 'pill ' + (b ? 'good' : 'warn') }, b ? '✓ OK' : 'À faire');
  main.append(
    h('div', { class: 'page-head' }, h('div', null, h('h1', null, 'Réglages'), h('div', { class: 'muted' }, 'État de la connexion au jeu'))),
    h('div', { class: 'grid g2' },
      h('div', { class: 'card' }, h('h3', null, 'Connexion'),
        h('table', null, h('tbody', null,
          h('tr', null, h('td', null, 'Clé Open Cloud + Universe ID'), h('td', null, ok(!c.demo)), h('td', { class: 'small muted' }, c.demo ? 'mode démo' : c.universeId)),
          h('tr', null, h('td', null, 'Abonnement Nugget Club'), h('td', null, ok(!!c.subscription.id)), h('td', { class: 'small muted' }, c.subscription.id || 'Config.Subscription.Id vide')),
          h('tr', null, h('td', null, 'Config du jeu'), h('td', null, ok(c.configSource === 'Config.luau')), h('td', { class: 'small muted' }, `${c.nuggets.length} nuggets, ${c.events.length} événements`)),
          h('tr', null, h('td', null, 'DataStore joueurs'), h('td', null, h('code', null, c.dataStore)), h('td', null)),
          h('tr', null, h('td', null, 'DataStore admin'), h('td', null, h('code', null, c.adminDataStore)), h('td', null)),
          h('tr', null, h('td', null, 'Canal MessagingService'), h('td', null, h('code', null, c.topic)), h('td', null)))),
        c.placeId ? h('p', null, h('a', { href: `https://www.roblox.com/games/${c.placeId}`, target: '_blank', rel: 'noopener noreferrer' }, 'Ouvrir la page du jeu ↗')) : null),
      h('div', { class: 'card' }, h('h3', null, 'Brancher les vraies données'),
        h('ol', { class: 'steps' },
          h('li', null, 'Creator Hub → ', h('b', null, 'Open Cloud → API Keys'), ' → crée une clé limitée à ton expérience avec : DataStores (lecture, création, mise à jour), Messaging Service (publication), User Restrictions (lecture, écriture).'),
          h('li', null, 'Copie ', h('code', null, '.env.example'), ' en ', h('code', null, '.env'), ', remplis ', h('code', null, 'ROBLOX_API_KEY'), ' et ', h('code', null, 'UNIVERSE_ID'), '.'),
          h('li', null, 'Choisis ton mot de passe : ', h('code', null, 'npm run hash-password -- "…"'), ' → colle le résultat dans ', h('code', null, 'ADMIN_PASSWORD_HASH'), ', et mets une longue chaîne aléatoire dans ', h('code', null, 'SESSION_SECRET'), '.'),
          h('li', null, 'Dans Roblox Studio : ', h('b', null, 'Game Settings → Security → Enable Studio Access to API Services'), ', puis republie le jeu.'),
          h('li', null, 'Relance ', h('code', null, 'npm start'), '. Le bandeau démo disparaît.'))),
      h('div', { class: 'card' }, h('h3', null, 'Nugget Club (abonnement Roblox)'),
        h('ol', { class: 'steps' },
          h('li', null, 'Creator Hub → ton expérience → ', h('b', null, 'Monétisation → Abonnements'), ' → Créer.'),
          h('li', null, 'Nom « Nugget Club », type ', h('i', null, 'Durable'), ', prix ', h('b', null, '4,99 $ / mois'), ' (palier recommandé pour un simulateur).'),
          h('li', null, 'Copie l’ID (format ', h('code', null, 'EXP-…'), ') dans ', h('code', null, 'Config.Subscription.Id'), '.'),
          h('li', null, 'Les avantages s’appliquent seuls : revenus ×1,5, +2 emplacements, badge ⭐ CLUB.')),
        h('p', { class: 'muted small' }, 'Roblox exige un compte vérifié et une expérience éligible pour vendre des abonnements. Vérifie les conditions actuelles dans Creator Hub.')),
      h('div', { class: 'card' }, h('h3', null, 'Bon à savoir'),
        h('ul', { class: 'steps' },
          h('li', null, 'Les modifications de sauvegarde passent par le DataStore puis un message « reload » au serveur du joueur. Évite de modifier quelqu’un pendant une téléportation ou une déconnexion.'),
          h('li', null, 'Les bannissements utilisent le système officiel de Roblox (User Restrictions) : ils s’appliquent à tous les serveurs.'),
          h('li', null, 'Mets cette console derrière HTTPS (', h('code', null, 'COOKIE_SECURE=1'), ') si tu l’héberges en ligne.')))));
};

// Raccourci : « Voir » depuis le Club pré-remplit la recherche
const _players = VIEWS.players;
VIEWS.players = (main) => {
  _players(main);
  const q = sessionStorage.getItem('q');
  if (q) {
    sessionStorage.removeItem('q');
    const input = main.querySelector('input');
    input.value = q;
    main.querySelector('form').requestSubmit();
  }
};

boot();
