// Steal a Nugget — version web (client). Rendu canvas 2D, multijoueur via WebSocket.
'use strict';
(() => { // portée isolée : art.js définit aussi des globales (LANG, ring…)

// ================================================================ outils
const $ = (sel, root = document) => root.querySelector(sel);
function el(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat(Infinity)) if (k != null && k !== false) e.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return e;
}
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
function money(n) {
  n = Math.floor(n || 0);
  const u = [[1e15, 'Qa'], [1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']];
  for (const [d, s] of u) if (n >= d) return '$' + (n / d).toFixed(n / d >= 100 ? 0 : 1).replace(/\.0$/, '') + s;
  return '$' + n;
}

// ================================================================ langues
const STR = {
  fr: {
    tag: 'Achète des nuggets, vole ceux des autres, deviens le plus riche !',
    name: 'Ton pseudo', play: 'JOUER', private: 'Partie privée entre amis', share: 'Partager', copy: 'Copier le lien', copied: 'Lien copié !',
    joinFriends: 'Tu rejoins la partie privée', privateInfo: 'Envoie ce lien à tes amis pour jouer dans la même partie :',
    install: 'Installer l’appli', iosInstall: 'iPhone : touche Partager puis « Sur l’écran d’accueil »',
    keys: 'Clavier : ZQSD / WASD / flèches pour bouger · E pour acheter, voler, vendre · Espace pour la batte',
    connecting: 'Connexion…', lost: 'Connexion perdue. Reconnexion…', full: 'Cette partie est pleine (8 joueurs). Réessaie plus tard.',
    perSec: '/s', rebirth: 'Renaissance', rebN: 'Renaissance', lock: 'Verrou', locked: 'Verrouillé', menu: 'Menu',
    buy: 'Acheter', sell: 'Vendre', steal: 'Voler', holdE: 'maintiens', yourBase: 'Ta base', full2: 'Base pleine',
    rebTitle: 'Renaissance', rebText: 'Tu repars de zéro (argent et nuggets) mais tu gagnes un bonus de revenus permanent et plus d’emplacements.',
    rebCost: 'Avoir', rebOwn: 'Posséder', rebBonus: 'Bonus total', slots: 'emplacements', doReb: 'RENAÎTRE', close: 'Fermer',
    sound: 'Son', music: 'Musique', lang: 'English', leave: 'Quitter', invite: 'Inviter des amis',
    admin: 'Outils de test (admin)', give: 'Donner', spawn: 'Faire apparaître', event: 'Lancer', noBots: 'Retirer les bots', resetMe: 'Réinitialiser ma partie',
    home: 'BASE', carrying: 'Ramène-le à ta base !', protectedS: 'protégé',
    n: {
      join: '{0} a rejoint la partie', leave: '{0} est parti', gone: 'Ce nugget est déjà parti !', tooFar: 'Trop loin !',
      carrying: 'Tu portes déjà un nugget !', noCash: 'Pas assez d’argent ({0})', full: 'Ta base est pleine ! Vends un nugget ou fais une renaissance.',
      bought: 'Tu as acheté {0} {1} !', boughtAll: '{0} a acheté {1} !', goHome: 'Retourne dans ta base pour ça.', sold: '{0} vendu pour {1}',
      lockCd: 'Verrou disponible dans {0} s', locked: 'Base verrouillée pendant {0} s !', baseLocked: 'Cette base est verrouillée !',
      protected: 'Ce nugget vient d’être volé : protégé encore {0} s', recovered: 'Tu as récupéré {0} !', dropped: 'BONK ! Tu as lâché le nugget !',
      hit: '{0} t’a frappé avec sa batte !', rebCost: 'Il te faut {0}', rebReq: 'Il te faut {0} nugget(s) {1} ou mieux',
      rebOk: 'Renaissance {0} ! Bonus de revenus +{1} %', rebAll: '{0} est passé Renaissance {1} !', eventStart: '{0}', unlocked: 'Ton verrou est terminé !',
      alarm: '⚠️ {0} VOLE TON {1} !', carryGo: 'Tu as {0} ! Cours à ta base !', stealOk: 'VOL RÉUSSI : {0} !', stolen: '{0} t’a volé {1}…',
      rareSpawn: '✨ {0} arrive sur le tapis !', admin: '📢 {0}', adminOk: 'Fait !',
    },
  },
  en: {
    tag: 'Buy nuggets, steal everyone else’s, become the richest!',
    name: 'Your nickname', play: 'PLAY', private: 'Private game with friends', share: 'Share', copy: 'Copy link', copied: 'Link copied!',
    joinFriends: 'You are joining the private game', privateInfo: 'Send this link to your friends to play in the same game:',
    install: 'Install the app', iosInstall: 'iPhone: tap Share then “Add to Home Screen”',
    keys: 'Keyboard: WASD / arrows to move · E to buy, steal, sell · Space to swing the bat',
    connecting: 'Connecting…', lost: 'Connection lost. Reconnecting…', full: 'This game is full (8 players). Try again later.',
    perSec: '/s', rebirth: 'Rebirth', rebN: 'Rebirth', lock: 'Lock', locked: 'Locked', menu: 'Menu',
    buy: 'Buy', sell: 'Sell', steal: 'Steal', holdE: 'hold', yourBase: 'Your base', full2: 'Base full',
    rebTitle: 'Rebirth', rebText: 'You start over (cash and nuggets) but get a permanent income bonus and more slots.',
    rebCost: 'Have', rebOwn: 'Own', rebBonus: 'Total bonus', slots: 'slots', doReb: 'REBIRTH', close: 'Close',
    sound: 'Sound', music: 'Music', lang: 'Français', leave: 'Leave', invite: 'Invite friends',
    admin: 'Test tools (admin)', give: 'Give', spawn: 'Spawn', event: 'Start', noBots: 'Remove bots', resetMe: 'Reset my game',
    home: 'BASE', carrying: 'Bring it back to your base!', protectedS: 'protected',
    n: {
      join: '{0} joined the game', leave: '{0} left', gone: 'That nugget is already gone!', tooFar: 'Too far!',
      carrying: 'You are already carrying a nugget!', noCash: 'Not enough cash ({0})', full: 'Your base is full! Sell a nugget or rebirth.',
      bought: 'You bought {0} {1}!', boughtAll: '{0} bought {1}!', goHome: 'Go back to your base for that.', sold: '{0} sold for {1}',
      lockCd: 'Lock available in {0}s', locked: 'Base locked for {0}s!', baseLocked: 'This base is locked!',
      protected: 'This nugget was just stolen: protected for {0}s', recovered: 'You got {0} back!', dropped: 'BONK! You dropped the nugget!',
      hit: '{0} hit you with their bat!', rebCost: 'You need {0}', rebReq: 'You need {0} {1} nugget(s) or better',
      rebOk: 'Rebirth {0}! Income bonus +{1}%', rebAll: '{0} reached Rebirth {1}!', eventStart: '{0}', unlocked: 'Your lock is over!',
      alarm: '⚠️ {0} IS STEALING YOUR {1}!', carryGo: 'You got {0}! Run to your base!', stealOk: 'STEAL SUCCESSFUL: {0}!', stolen: '{0} stole your {1}…',
      rareSpawn: '✨ {0} is coming down the belt!', admin: '📢 {0}', adminOk: 'Done!',
    },
  },
};
let LANG = localStorage.getItem('san-lang') || (navigator.language || 'fr').slice(0, 2);
if (!STR[LANG]) LANG = 'en';
const T = () => STR[LANG];

// ================================================================ apparence des nuggets
const RAR_COLOR = { Common: '#c8c8d2', Uncommon: '#55dc6e', Rare: '#46a0ff', Epic: '#b45aff', Legendary: '#ffc828', Mythic: '#ff3c46', Secret: '#ffffff' };
const MUT_COLOR = { Ketchup: '#eb3232', Mayo: '#fff5d7', BBQ: '#c86428', Gold: '#ffcd32', Rainbow: '#ff78dc', Glitch: '#aa3cff', Frost: '#a0e1ff' };
const LOOK = {
  Nature: { face: 'happy' }, Mini: { face: 'happy', scale: 0.8 }, Sleepy: { face: 'happy', acc: ['sweat'] }, Crispy: { face: 'happy', tint: '#c47a28' },
  Spicy: { face: 'smirk', tint: '#e15528' }, Sporty: { face: 'happy', tint: '#ffd9a0' }, Cheese: { face: 'happy', tint: '#ffd24a' }, Shades: { face: 'cool', acc: ['shades'] },
  Ninja: { face: 'smirk', acc: ['ninja'] }, Pirate: { face: 'smirk', tint: '#e0b080' }, DJ: { face: 'cool', acc: ['shades'], tint: '#ff9ad8' }, Knight: { face: 'smirk', tint: '#b4b8c8' },
  Wizard: { face: 'happy', acc: ['wizard'] }, Astronaut: { face: 'happy', tint: '#dce6ff' }, Vampire: { face: 'smirk', tint: '#ebcdaa' }, Robot: { face: 'shock', tint: '#a5aab6' },
  King: { face: 'happy', acc: ['crown'], skin: 'gold' }, Dragon: { face: 'smirk', tint: '#78be50' }, Ghost: { face: 'happy', tint: '#dcebff', alpha: 0.65 }, Titan: { face: 'smirk', tint: '#aa6423', scale: 1.15 },
  Cosmic: { face: 'happy', tint: '#7846ff', glow: '#b48cff' }, Phoenix: { face: 'smirk', tint: '#ff781e', glow: '#ffb050' }, Diamond: { face: 'happy', tint: '#96ebff', glow: '#e0fbff' }, Emperor: { face: 'cool', acc: ['crown', 'shades'], tint: '#c9a0ff' },
  BlackHole: { face: 'shock', tint: '#2a2238', glow: '#9b6bff' }, Glitch: { face: 'shock', skin: 'glitch', glow: '#d08cff' }, Original: { face: 'happy', tint: '#ffd778', acc: ['halo'], glow: '#fff3b0' }, Supreme: { face: 'cool', acc: ['crown', 'halo'], skin: 'gold', glow: '#fff1a0' },
};
const sprites = new Map();
function seedOf(s) { let h = 7; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % 97; }
// Nuggets en vraie 3D : images rendues depuis les modèles du jeu Roblox (assets/3d/NuggetKit.glb)
// par marketing/render-game-sprites.js -> /jeu/nuggets3d/<Id>-<Mutation>.webp (et avatar-<n>.webp).
// Image 320×320, centre du corps en (160, 190) : on la cale sur l'ancien cadrage (256, centre en 128, 137,6).
// Si une image manque, on retombe sur le nugget dessiné.
const S3D = { size: 320 / 256 * (62 / 97) / 0.64, cy: 190 / 320 };
function nuggetSprite(id, mut = 'None', extra, noRetry) {
  const key = id + '|' + mut + '|' + (extra || '');
  if (sprites.has(key)) return sprites.get(key);
  if (!noRetry && (LOOK[id] || id.startsWith('avatar-'))) {
    const entry = { ready: false, is3d: true, img: new Image() };
    entry.img.onload = () => { entry.ready = true; };
    entry.img.onerror = () => { sprites.delete(key); const flat = id.startsWith('avatar-') ? avatarFlat(Number(id.slice(7))) : nuggetSprite(id, mut, extra, true); sprites.set(key, flat); };
    entry.img.src = id.startsWith('avatar-') ? `/jeu/nuggets3d/${id}.webp` : `/jeu/nuggets3d/${id}-${mut || 'None'}.webp`;
    sprites.set(key, entry);
    return entry;
  }
  const look = LOOK[id] || { face: 'happy' };
  const opts = { x: 0, y: 0, s: 1, seed: extra ? Number(extra.split(':')[0]) : seedOf(id), face: look.face, acc: look.acc || [], skin: look.skin, glow: look.glow };
  if (extra) { const [, acc, face] = extra.split(':'); opts.acc = acc ? acc.split(',') : []; opts.face = face || 'happy'; opts.skin = undefined; opts.glow = undefined; }
  if (mut === 'Gold') opts.skin = 'gold';
  if (mut === 'Rainbow') opts.skin = 'rainbow';
  if (mut === 'Glitch') opts.skin = 'glitch';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="-200 -215 400 400">${nugget(opts)}</svg>`;
  const img = new Image();
  const entry = { ready: false, canvas: document.createElement('canvas') };
  entry.canvas.width = entry.canvas.height = 256;
  img.onload = () => {
    const c = entry.canvas.getContext('2d');
    c.drawImage(img, 0, 0);
    const tint = !opts.skin || opts.skin === 'normal' ? (mut === 'Frost' ? '#a0e1ff' : look.tint) : null;
    if (tint && !extra) {
      c.globalCompositeOperation = 'multiply'; c.fillStyle = tint; c.fillRect(0, 0, 256, 256);
      c.globalCompositeOperation = 'destination-in'; c.drawImage(img, 0, 0);
      c.globalCompositeOperation = 'source-over';
    }
    if (['Ketchup', 'Mayo', 'BBQ'].includes(mut)) {
      // sauce qui coule sur le dessus
      c.save();
      c.globalCompositeOperation = 'source-atop';
      c.fillStyle = MUT_COLOR[mut];
      c.beginPath(); c.ellipse(128, 92, 92, 34, 0, 0, Math.PI * 2); c.fill();
      for (const [x, h] of [[70, 40], [100, 26], [150, 46], [185, 30]]) { c.beginPath(); c.roundRect(x - 9, 92, 18, h, 9); c.fill(); }
      c.restore();
    }
    entry.ready = true;
  };
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  sprites.set(key, entry);
  return entry;
}
const AVATAR_ACC = [[], ['shades'], ['ninja'], ['wizard'], ['crown'], ['halo'], ['shades', 'crown']];
const AVATAR_FACE = ['happy', 'cool', 'smirk', 'happy', 'cool', 'happy', 'cool'];
function avatarFlat(seed) {
  const i = seed % AVATAR_ACC.length;
  return nuggetSprite('avatar', 'None', `${seed % 90}:${AVATAR_ACC[i].join(',')}:${AVATAR_FACE[i]}`, true);
}
function avatarSprite(seed) {
  return nuggetSprite('avatar-' + (seed % AVATAR_ACC.length), 'None');
}
const BASE_COLORS = ['#ff5f8f', '#3be07a', '#4fb2ff', '#ffb02e', '#b45aff', '#ff6a3d', '#2fd3c9', '#ffd34d'];

// ================================================================ sons
const SFX = ['pop', 'pophi', 'tick', 'ding', 'coin', 'cash', 'coins', 'sparkle', 'shimmer', 'boom', 'whoosh', 'bonk', 'boing', 'swoosh', 'glitch', 'slam'];
const audio = { on: localStorage.getItem('san-sound') !== '0', music: localStorage.getItem('san-music') !== '0', pool: {}, theme: null, last: {} };
function initAudio() {
  for (const s of SFX) audio.pool[s] = [0, 1, 2].map(() => { const a = new Audio(`/jeu/audio/${s}.mp3`); a.preload = 'auto'; a.volume = 0.55; return a; });
  audio.theme = new Audio('/jeu/audio/theme.mp3');
  audio.theme.loop = true;
  audio.theme.volume = 0.28;
  if (audio.music) audio.theme.play().catch(() => {});
}
function sfx(name, vol = 0.55) {
  if (!audio.on || !audio.pool[name]) return;
  const now = performance.now();
  if (now - (audio.last[name] || 0) < 60) return;
  audio.last[name] = now;
  const a = audio.pool[name].find((x) => x.paused || x.ended) || audio.pool[name][0];
  a.volume = vol;
  a.currentTime = 0;
  a.play().catch(() => {});
}

// ================================================================ état
const S = {
  ws: null, me: null, room: null, admin: false, layout: null, rules: null, data: null, nug: {}, mut: {}, ev: {}, rar: {},
  players: new Map(), bases: [], belt: [], event: null, global: { mult: 1, until: 0 }, offset: 0,
  x: 0, y: 0, stunUntil: 0, keys: new Set(), joy: { x: 0, y: 0 }, cam: { x: 0, y: 0, z: 1 },
  stats: null, holding: null, lastSend: 0, sentX: 0, sentY: 0, running: false, retry: 0, fx: [],
};
const serverNow = () => Date.now() + S.offset;
const nugName = (id) => (S.nug[id] ? (LANG === 'en' ? S.nug[id].nameEn : S.nug[id].name) : id);
const mutName = (id) => (id && id !== 'None' && S.mut[id] ? (LANG === 'en' ? S.mut[id].nameEn : S.mut[id].name) : '');
const rarName = (id) => (S.rar[id] ? (LANG === 'en' ? S.rar[id].nameEn : S.rar[id].name) : id);
const evName = (id) => (S.ev[id] ? (LANG === 'en' ? S.ev[id].nameEn : S.ev[id].name) : id);

function priceOf(n, m) { return Math.round(S.nug[n].price * ((S.mut[m] || {}).mult || 1)); }
function incomeOf(n, m) { return S.nug[n].income * ((S.mut[m] || {}).mult || 1); }

// ================================================================ notifications
function toast(text, kind = 'info') {
  const t = el('div', { class: 'toast ' + kind }, text);
  const box = $('#toasts');
  box.append(t);
  while (box.children.length > 4) box.firstChild.remove();
  setTimeout(() => t.remove(), kind === 'epic' ? 4500 : 3200);
}
function fmtNote(k, a) {
  let s = T().n[k] || k;
  const args = a.map((v) => {
    if (typeof v === 'number') return k === 'rebOk' || k === 'rebAll' || k === 'rebReq' || k === 'lockCd' || k === 'locked' || k === 'protected' ? v : money(v);
    if (S.nug[v]) return nugName(v);
    if (S.mut[v]) return mutName(v);
    if (S.rar[v]) return rarName(v);
    if (S.ev[v]) return `${evName(v)} — ${LANG === 'en' ? S.ev[v].descriptionEn : S.ev[v].description}`;
    return v;
  });
  if (k === 'admin') return s.replace('{0}', LANG === 'en' ? (a[1] || a[0]) : a[0]);
  return s.replace(/\{(\d)\}/g, (_, i) => args[i] ?? '');
}

// ================================================================ réseau
function connect(name, room) {
  const conn = el('div', { class: 'conn' }, T().connecting);
  document.body.append(conn);
  const ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/jeu/ws');
  S.ws = ws;
  ws.onopen = () => ws.send(JSON.stringify({ t: 'join', name, room, save: localStorage.getItem('san-save') }));
  ws.onmessage = (e) => handle(JSON.parse(e.data), conn);
  ws.onclose = () => {
    if (S.full) return;
    conn.remove();
    if (!S.running) return;
    const c = el('div', { class: 'conn' }, T().lost);
    document.body.append(c);
    setTimeout(() => { c.remove(); connect(name, room); }, Math.min(8000, 1000 * ++S.retry));
  };
}

function handle(m, conn) {
  switch (m.t) {
    case 'welcome': {
      conn.remove();
      S.retry = 0;
      Object.assign(S, { me: m.id, room: m.room, admin: m.admin, layout: m.layout, rules: m.rules, data: m.data, event: m.event, global: m.global });
      S.offset = m.now - Date.now();
      for (const n of m.data.nuggets) S.nug[n.id] = n;
      for (const x of m.data.mutations) S.mut[x.id] = x;
      for (const x of m.data.events) S.ev[x.id] = x;
      for (const x of m.data.rarities) S.rar[x.id] = x;
      S.belt = m.belt;
      S.players.clear();
      if (!S.running) startGame();
      renderEvent();
      break;
    }
    case 's': {
      S.offset = S.offset * 0.9 + (m.now - Date.now()) * 0.1;
      const seen = new Set();
      for (const a of m.p) {
        const [id, name, x, y, carry, carryM, stun, base, seed, bot, hold, reb] = a;
        seen.add(id);
        let p = S.players.get(id);
        if (!p) { p = { id, rx: x, ry: y }; S.players.set(id, p); }
        Object.assign(p, { name, tx: x, ty: y, carry, carryM, stun, base, seed, bot, hold, reb });
        if (id === S.me && S.x === 0 && S.y === 0) { S.x = x; S.y = y; }
      }
      for (const id of [...S.players.keys()]) if (!seen.has(id)) S.players.delete(id);
      S.stats = m.me;
      updateHud();
      break;
    }
    case 'b': S.bases = m.b; break;
    case 'ba': S.belt.push(m.i); break;
    case 'br': S.belt = S.belt.filter((b) => b.id !== m.id); break;
    case 'ev': S.event = m.e; renderEvent(); break;
    case 'gm': S.global = m.g; break;
    case 'tp': S.x = m.x; S.y = m.y; if (m.stun) S.stunUntil = performance.now() + m.stun; break;
    case 'n': toast(fmtNote(m.k, m.a), m.kind); if (m.sfx) sfx(m.sfx); break;
    case 'fx': {
      const p = S.players.get(m.id);
      if (p) S.fx.push({ k: m.k, x: p.rx, y: p.ry, t: performance.now() });
      if (m.k === 'swing' && p && Math.hypot(p.rx - S.x, p.ry - S.y) < 600) sfx('whoosh', 0.4);
      if (m.k === 'bonk' && p && Math.hypot(p.rx - S.x, p.ry - S.y) < 600) sfx('bonk', 0.7);
      break;
    }
    case 'save': localStorage.setItem('san-save', m.s); break;
    case 'full': S.full = true; conn.textContent = T().full; break;
  }
}
const sendMsg = (o) => { if (S.ws && S.ws.readyState === 1) S.ws.send(JSON.stringify(o)); };

// ================================================================ menu
function params() { return new URLSearchParams(location.search); }
function shareUrl(room) { return location.origin + '/jeu/' + (room && room !== 'public' ? '?salle=' + encodeURIComponent(room) : ''); }
function shareLink(url) {
  if (navigator.share) navigator.share({ title: 'Steal a Nugget', text: T().tag, url }).catch(() => {});
  else navigator.clipboard.writeText(url).then(() => toast(T().copied, 'success'));
}
let installEvent = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; $('#installBtn')?.classList.remove('hidden'); });

function showMenu() {
  const ui = $('#ui');
  ui.replaceChildren();
  const room = params().get('salle');
  const name = el('input', { maxlength: 16, placeholder: T().name, value: localStorage.getItem('san-name') || '', 'aria-label': T().name });
  const go = () => {
    const n = name.value.trim() || (LANG === 'en' ? 'Player' : 'Joueur') + Math.floor(Math.random() * 900 + 100);
    localStorage.setItem('san-name', n);
    initAudio();
    sfx('pop');
    ui.replaceChildren();
    S.running = false;
    connect(n, room || 'public');
  };
  const privBox = el('div', { class: 'room-box hidden' });
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) && !window.navigator.standalone;
  ui.append(el('div', { class: 'menu' }, el('div', { class: 'menu-card' },
    el('img', { class: 'menu-logo', src: '/jeu/logo.png', alt: 'Steal a Nugget' }),
    el('div', { class: 'tag' }, T().tag),
    room ? el('div', { class: 'room-box' }, `👥 ${T().joinFriends} « ${room} »`) : null,
    name,
    el('button', { class: 'btn green play', onclick: go }, T().play),
    el('div', { class: 'row' },
      room ? null : el('button', { class: 'btn purple small', onclick: () => {
        const code = Math.random().toString(36).slice(2, 7);
        const url = shareUrl(code);
        history.replaceState(null, '', '/jeu/?salle=' + code);
        privBox.classList.remove('hidden');
        privBox.replaceChildren(el('div', null, T().privateInfo), el('code', null, url),
          el('div', { class: 'row' }, el('button', { class: 'btn small', onclick: () => shareLink(url) }, '📤 ' + T().share),
            el('button', { class: 'btn small blue', onclick: () => navigator.clipboard.writeText(url).then(() => toast(T().copied, 'success')) }, '🔗 ' + T().copy)));
        showMenuRefreshRoom();
      } }, '👥 ' + T().private),
      el('button', { class: 'btn blue small', onclick: () => shareLink(shareUrl(room)) }, '📤 ' + T().share),
      el('button', { class: 'btn gray small', onclick: () => { LANG = LANG === 'fr' ? 'en' : 'fr'; localStorage.setItem('san-lang', LANG); document.documentElement.lang = LANG; showMenu(); } }, '🌐 ' + T().lang),
      el('button', { id: 'installBtn', class: 'btn small' + (installEvent ? '' : ' hidden'), onclick: async () => { if (installEvent) { installEvent.prompt(); installEvent = null; $('#installBtn').classList.add('hidden'); } } }, '📲 ' + T().install)),
    privBox,
    ios ? el('div', { class: 'hint' }, '📲 ' + T().iosInstall) : null,
    el('div', { class: 'hint' }, T().keys))));
  name.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  function showMenuRefreshRoom() { /* le prochain clic sur JOUER rejoint la salle privée */ }
}

// ================================================================ HUD
const H = {};
function startGame() {
  S.running = true;
  const ui = $('#ui');
  ui.replaceChildren();
  H.cash = el('div', { class: 'cash' }, '$0');
  H.ips = el('div', { class: 'ips' });
  H.reb = el('div', { class: 'reb' });
  H.lock = el('button', { class: 'btn blue small', onclick: () => { sendMsg({ t: 'lock' }); sfx('pop'); } }, '🔒 ' + T().lock);
  H.rebBtn = el('button', { class: 'btn purple small', onclick: openRebirth }, '🔁 ' + T().rebirth);
  H.menuBtn = el('button', { class: 'btn gray small', onclick: openMenu }, '☰');
  H.event = el('div', { class: 'event-banner hidden' });
  H.prompt = el('div', { class: 'prompt hidden' });
  ui.append(
    el('div', { class: 'hud-top' },
      el('div', { class: 'money' }, H.cash, H.ips, H.reb),
      el('div', { class: 'hud-right' },
        el('div', { class: 'row' }, S.admin ? el('button', { class: 'btn red small', onclick: openAdmin }, '🛠️') : null, H.menuBtn),
        el('div', { class: 'row' }, H.lock),
        el('div', { class: 'row' }, H.rebBtn))),
    H.event, H.prompt, touchControls());
  renderEvent();
  requestAnimationFrame(frame);
}

function updateHud() {
  const st = S.stats;
  if (!st || !H.cash) return;
  H.cash.textContent = money(st.cash);
  const boost = S.global.until > serverNow() && S.global.mult > 1 ? `  ⚡×${S.global.mult}` : '';
  H.ips.textContent = '+' + money(st.ips) + T().perSec + boost;
  H.reb.textContent = st.reb ? `🔁 ${T().rebN} ${st.reb}` : '';
  const now = serverNow();
  if (st.lockUntil > now) { H.lock.textContent = `🔒 ${Math.ceil((st.lockUntil - now) / 1000)} s`; H.lock.disabled = true; }
  else if (st.lockCd > now) { H.lock.textContent = `⏳ ${Math.ceil((st.lockCd - now) / 1000)} s`; H.lock.disabled = true; }
  else { H.lock.textContent = '🔒 ' + T().lock; H.lock.disabled = false; }
}

function renderEvent() {
  if (!H.event) return;
  if (S.event && S.event.until > serverNow()) {
    const e = S.ev[S.event.id];
    H.event.replaceChildren(evName(S.event.id), el('small', null, (LANG === 'en' ? e.descriptionEn : e.description) + ' · ' + Math.ceil((S.event.until - serverNow()) / 1000) + ' s'));
    H.event.classList.remove('hidden');
  } else H.event.classList.add('hidden');
}
setInterval(() => { renderEvent(); updateHud(); }, 500);

function modal(...kids) {
  const bg = el('div', { class: 'modal-bg', onclick: (e) => { if (e.target === bg) bg.remove(); } }, el('div', { class: 'modal' }, ...kids));
  document.body.append(bg);
  return bg;
}

function openRebirth() {
  sfx('pop');
  const st = S.stats;
  if (!st) return;
  const req = st.next;
  const order = S.rar[req.rarity].order;
  const me = S.bases[S.players.get(S.me)?.base];
  const have = me ? me.s.filter((x) => x && S.rar[S.nug[x[0]].rarity].order >= order).length : 0;
  const okCash = st.cash >= req.cost, okOwn = have >= req.count;
  const m = modal(
    el('h2', null, `🔁 ${T().rebTitle} ${st.reb + 1}`),
    el('p', null, T().rebText),
    el('div', { class: 'req' },
      el('div', { class: okCash ? 'ok' : 'ko' }, `${okCash ? '✅' : '❌'} ${T().rebCost} ${money(req.cost)}`),
      el('div', { class: okOwn ? 'ok' : 'ko' }, `${okOwn ? '✅' : '❌'} ${T().rebOwn} ${req.count} × ${rarName(req.rarity)}+ (${have}/${req.count})`),
      el('div', null, `🎁 ${T().rebBonus} : +${Math.round(req.totalBonus * 100)} % · ${req.slots} ${T().slots}`)),
    el('div', { class: 'row' },
      el('button', { class: 'btn green', disabled: !(okCash && okOwn), onclick: () => { sendMsg({ t: 'rebirth' }); m.remove(); } }, T().doReb),
      el('button', { class: 'btn gray', onclick: () => m.remove() }, T().close)));
}

function openMenu() {
  sfx('pop');
  const url = shareUrl(S.room);
  const m = modal(
    el('h2', null, 'STEAL A NUGGET'),
    el('p', null, S.room === 'public' || S.room.startsWith('public') ? '🌍 Partie publique' : `👥 Partie privée « ${S.room} »`),
    el('div', { class: 'row' },
      el('button', { class: 'btn', onclick: () => shareLink(url) }, '📤 ' + T().invite),
      el('button', { class: 'btn blue', onclick: () => navigator.clipboard.writeText(url).then(() => toast(T().copied, 'success')) }, '🔗 ' + T().copy)),
    el('div', { class: 'row' },
      el('button', { class: 'btn small ' + (audio.on ? 'green' : 'gray'), onclick: (e) => { audio.on = !audio.on; localStorage.setItem('san-sound', audio.on ? '1' : '0'); e.target.className = 'btn small ' + (audio.on ? 'green' : 'gray'); } }, '🔊 ' + T().sound),
      el('button', { class: 'btn small ' + (audio.music ? 'green' : 'gray'), onclick: (e) => { audio.music = !audio.music; localStorage.setItem('san-music', audio.music ? '1' : '0'); if (audio.music) audio.theme.play().catch(() => {}); else audio.theme.pause(); e.target.className = 'btn small ' + (audio.music ? 'green' : 'gray'); } }, '🎵 ' + T().music),
      el('button', { class: 'btn small gray', onclick: () => { LANG = LANG === 'fr' ? 'en' : 'fr'; localStorage.setItem('san-lang', LANG); m.remove(); startGame(); } }, '🌐 ' + T().lang)),
    el('p', { class: 'hint' }, T().keys),
    el('div', { class: 'row' },
      el('button', { class: 'btn red small', onclick: () => { S.running = false; S.ws.close(); location.reload(); } }, T().leave),
      el('button', { class: 'btn gray small', onclick: () => m.remove() }, T().close)));
}

function openAdmin() {
  const rar = el('select', null, Object.keys(S.rar).map((r) => el('option', { value: r }, rarName(r))));
  rar.value = 'Legendary';
  const ev = el('select', null, Object.keys(S.ev).map((e) => el('option', { value: e }, evName(e))));
  const a = (o) => sendMsg({ t: 'admin', ...o });
  const m = modal(
    el('h2', null, '🛠️ ' + T().admin),
    el('div', { class: 'row' },
      el('button', { class: 'btn green small', onclick: () => a({ a: 'cash', v: 1e6 }) }, '+$1M'),
      el('button', { class: 'btn green small', onclick: () => a({ a: 'cash', v: 1e9 }) }, '+$1B'),
      el('button', { class: 'btn green small', onclick: () => a({ a: 'cash', v: 1e12 }) }, '+$1T')),
    el('div', { class: 'row' }, rar, el('button', { class: 'btn small', onclick: () => a({ a: 'spawn', v: rar.value }) }, T().spawn)),
    el('div', { class: 'row' }, ev, el('button', { class: 'btn small purple', onclick: () => a({ a: 'event', v: ev.value }) }, T().event)),
    el('div', { class: 'row' },
      el('button', { class: 'btn small gray', onclick: () => a({ a: 'bots' }) }, '🤖 ' + T().noBots),
      el('button', { class: 'btn small red', onclick: () => { if (confirm(T().resetMe + ' ?')) a({ a: 'reset' }); } }, T().resetMe)),
    el('div', { class: 'row' }, el('button', { class: 'btn gray small', onclick: () => m.remove() }, T().close)));
}

// ================================================================ commandes
const KEYMAP = { KeyW: 'u', KeyZ: 'u', ArrowUp: 'u', KeyS: 'd', ArrowDown: 'd', KeyA: 'l', KeyQ: 'l', ArrowLeft: 'l', KeyD: 'r', ArrowRight: 'r' };
window.addEventListener('keydown', (e) => {
  if (!S.running || e.target.tagName === 'INPUT') return;
  if (KEYMAP[e.code]) { S.keys.add(KEYMAP[e.code]); e.preventDefault(); }
  if (e.code === 'KeyE' && !e.repeat) actionDown();
  if (e.code === 'Space' && !e.repeat) { swing(); e.preventDefault(); }
});
window.addEventListener('keyup', (e) => {
  if (KEYMAP[e.code]) S.keys.delete(KEYMAP[e.code]);
  if (e.code === 'KeyE') actionUp();
});
window.addEventListener('blur', () => { S.keys.clear(); actionUp(); });

function touchControls() {
  const knob = el('div', { class: 'knob' });
  const joy = el('div', { class: 'touch joy' }, knob);
  let id = null, cx = 0, cy = 0;
  joy.addEventListener('pointerdown', (e) => { id = e.pointerId; const r = joy.getBoundingClientRect(); cx = r.left + r.width / 2; cy = r.top + r.height / 2; joy.setPointerCapture(id); move(e); });
  const move = (e) => {
    if (e.pointerId !== id) return;
    let dx = e.clientX - cx, dy = e.clientY - cy;
    const d = Math.hypot(dx, dy), max = 55;
    if (d > max) { dx *= max / d; dy *= max / d; }
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
    S.joy = { x: dx / max, y: dy / max };
  };
  const end = (e) => { if (e.pointerId !== id) return; id = null; knob.style.transform = ''; S.joy = { x: 0, y: 0 }; };
  joy.addEventListener('pointermove', move);
  joy.addEventListener('pointerup', end);
  joy.addEventListener('pointercancel', end);
  const act = el('button', { class: 'btn act big green' }, 'E');
  act.addEventListener('pointerdown', (e) => { e.preventDefault(); actionDown(); });
  act.addEventListener('pointerup', actionUp);
  act.addEventListener('pointerleave', actionUp);
  const batBtn = el('button', { class: 'btn act red' }, '🏏');
  batBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); swing(); });
  return el('div', null, joy, el('div', { class: 'touch actions' }, batBtn, act));
}

let lastSwing = 0;
function swing() {
  const now = performance.now();
  if (now - lastSwing < 800) return;
  lastSwing = now;
  sendMsg({ t: 'bat' });
  S.fx.push({ k: 'swing', x: S.x, y: S.y, t: now, mine: true });
}

// cible d'interaction la plus proche
function currentTarget() {
  const L = S.layout;
  if (!L) return null;
  const me = S.players.get(S.me);
  if (!me) return null;
  const now = serverNow();
  if (me.carry) return { type: 'carry' };
  let best = null, bd = 1e9;
  // tapis
  for (const it of S.belt) {
    const x = L.belt.x0 + ((now - it.t0) / 1000 / S.rules.travel) * (L.belt.x1 - L.belt.x0);
    const d = Math.hypot(x - S.x, L.belt.y - S.y);
    if (d < 140 && d < bd) { bd = d; best = { type: 'buy', it, price: priceOf(it.n, it.m) }; }
  }
  // bases
  S.bases.forEach((b, bi) => {
    if (!b) return;
    const own = b.o === S.me;
    b.s.forEach((x, si) => {
      if (!x) return;
      const sp = L.bases[bi].slots[si];
      const d = Math.hypot(sp.x - S.x, sp.y - S.y);
      const range = own ? 70 : 95;
      if (d < range && d < bd) {
        bd = d;
        best = own ? { type: 'sell', slot: si, n: x[0], m: x[1] } : { type: 'steal', base: bi, slot: si, n: x[0], m: x[1], locked: b.lock > now, prot: x[2] > now ? x[2] : 0 };
      }
    });
  });
  return best;
}
function actionDown() {
  const t = currentTarget();
  if (!t) return;
  if (t.type === 'buy') { sendMsg({ t: 'buy', id: t.it.id }); }
  if (t.type === 'sell') { sendMsg({ t: 'sell', slot: t.slot }); }
  if (t.type === 'steal') { sendMsg({ t: 'steal', base: t.base, slot: t.slot }); S.holding = t; }
}
function actionUp() { if (S.holding) { sendMsg({ t: 'stealStop' }); S.holding = null; } }

// ================================================================ boucle de jeu
const canvas = $('#world');
const ctx = canvas.getContext('2d');
let lastT = performance.now();
function resize() {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.floor(innerWidth * dpr);
  canvas.height = Math.floor(innerHeight * dpr);
  S.dpr = dpr;
}
window.addEventListener('resize', resize);
resize();

function frame(t) {
  if (!S.running) return;
  const dt = Math.min(0.05, (t - lastT) / 1000);
  lastT = t;
  simulate(dt, t);
  draw(t);
  requestAnimationFrame(frame);
}

function simulate(dt, t) {
  const me = S.players.get(S.me);
  if (!me || !S.rules) return;
  let dx = (S.keys.has('r') ? 1 : 0) - (S.keys.has('l') ? 1 : 0) + S.joy.x;
  let dy = (S.keys.has('d') ? 1 : 0) - (S.keys.has('u') ? 1 : 0) + S.joy.y;
  const d = Math.hypot(dx, dy);
  if (d > 1) { dx /= d; dy /= d; }
  if (t < S.stunUntil) { dx = 0; dy = 0; }
  const sp = S.rules.speed * (me.carry ? S.rules.carryMult : 1);
  S.x = clamp(S.x + dx * sp * dt, 20, S.layout.W - 20);
  S.y = clamp(S.y + dy * sp * dt, 20, S.layout.H - 20);
  if (d > 0.05) S.facing = Math.atan2(dy, dx);
  // prédiction : on ne rentre pas dans une base verrouillée
  const now = serverNow();
  S.bases.forEach((b, i) => {
    if (!b || b.o === S.me || b.lock <= now) return;
    const L = S.layout.bases[i];
    if (S.x > L.x - 22 && S.x < L.x + L.w + 22 && S.y > L.y - 22 && S.y < L.y + L.h + 22) {
      const exitY = L.top ? L.y + L.h + 26 : L.y - 26;
      const opts = [[L.x - 26, S.y], [L.x + L.w + 26, S.y], [S.x, exitY]];
      opts.sort((a, c) => Math.hypot(a[0] - S.x, a[1] - S.y) - Math.hypot(c[0] - S.x, c[1] - S.y));
      [S.x, S.y] = opts[0];
    }
  });
  if (t - S.lastSend > 66 && (Math.abs(S.x - S.sentX) > 0.5 || Math.abs(S.y - S.sentY) > 0.5)) {
    S.lastSend = t; S.sentX = S.x; S.sentY = S.y;
    sendMsg({ t: 'pos', x: Math.round(S.x * 10) / 10, y: Math.round(S.y * 10) / 10 });
  }
  const k = 1 - Math.exp(-dt * 14);
  for (const p of S.players.values()) {
    if (p.id === S.me) { p.rx = S.x; p.ry = S.y; continue; }
    p.rx += (p.tx - p.rx) * k; p.ry += (p.ty - p.ry) * k;
  }
  // caméra
  const z = clamp(Math.min(innerWidth / 1300, innerHeight / 950), 0.56, 1.1);
  S.cam.z = z;
  S.cam.x += (S.x - S.cam.x) * Math.min(1, dt * 8);
  S.cam.y += (S.y - S.cam.y) * Math.min(1, dt * 8);
  // invite
  updatePrompt();
}

function updatePrompt() {
  const t = currentTarget();
  const P = H.prompt;
  if (!P) return;
  if (!t) { P.classList.add('hidden'); return; }
  P.classList.remove('hidden');
  const key = matchMedia('(hover: hover) and (pointer: fine)').matches ? el('span', { class: 'key' }, 'E') : null;
  const name = (n, m) => `${mutName(m) ? mutName(m) + ' ' : ''}${nugName(n)}`;
  if (t.type === 'carry') { P.replaceChildren(el('b', null, '🏃 ' + T().carrying)); return; }
  if (t.type === 'buy') {
    const ok = S.stats && S.stats.cash >= t.price;
    P.replaceChildren(el('div', null, name(t.it.n, t.it.m), ' · ', rarName(S.nug[t.it.n].rarity)), el('b', { class: ok ? 'ok' : 'ko' }, `${T().buy} ${money(t.price)}`), key);
  }
  if (t.type === 'sell') P.replaceChildren(el('div', null, name(t.n, t.m)), el('b', null, `${T().sell} +${money(priceOf(t.n, t.m) / 2)}`), key);
  if (t.type === 'steal') {
    const me = S.players.get(S.me);
    const bar = el('div', { class: 'bar' }, el('i'));
    bar.firstChild.style.width = Math.round((me?.hold || 0) * 100) + '%';
    const sub = t.locked ? '🔒 ' + T().locked : t.prot ? `🛡️ ${T().protectedS} ${Math.ceil((t.prot - serverNow()) / 1000)} s` : null;
    P.replaceChildren(el('div', null, name(t.n, t.m)), el('b', null, `${T().steal}`), key ? el('span', null, ' (', T().holdE, ' ', key, ')') : null, sub ? el('div', { class: 'ko' }, sub) : bar);
  }
}

// ================================================================ dessin
function draw(t) {
  const L = S.layout;
  const dpr = S.dpr, z = S.cam.z * dpr;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#2f7d3a';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (!L) return;
  ctx.setTransform(z, 0, 0, z, canvas.width / 2 - S.cam.x * z, canvas.height / 2 - S.cam.y * z);
  const now = serverNow();

  // herbe en damier
  for (let y = -200; y < L.H + 200; y += 100) for (let x = -200; x < L.W + 200; x += 100) {
    ctx.fillStyle = ((x + y) / 100) % 2 === 0 ? '#58c164' : '#4fb75b';
    ctx.fillRect(x, y, 100, 100);
  }
  ctx.strokeStyle = '#3d1d08'; ctx.lineWidth = 8; ctx.strokeRect(0, 0, L.W, L.H);

  // tapis roulant
  const B = L.belt;
  ctx.fillStyle = '#5a5470'; rr(B.x0 - 40, B.y - B.half - 14, B.x1 - B.x0 + 80, B.half * 2 + 28, 20); ctx.fill();
  ctx.fillStyle = '#2a2638'; ctx.fillRect(B.x0 - 30, B.y - B.half, B.x1 - B.x0 + 60, B.half * 2);
  ctx.strokeStyle = '#4a4560'; ctx.lineWidth = 10;
  const off = ((now / 1000) * ((B.x1 - B.x0) / S.rules.travel)) % 60;
  for (let x = B.x0 - 30 + off; x < B.x1 + 30; x += 60) { ctx.beginPath(); ctx.moveTo(x - 14, B.y - 30); ctx.lineTo(x + 8, B.y); ctx.lineTo(x - 14, B.y + 30); ctx.stroke(); }
  ctx.fillStyle = '#ffcf3f'; ctx.fillRect(B.x0 - 30, B.y - B.half - 4, B.x1 - B.x0 + 60, 6); ctx.fillRect(B.x0 - 30, B.y + B.half - 2, B.x1 - B.x0 + 60, 6);

  // bases
  S.bases.forEach((b, i) => drawBase(i, b, now, t));
  for (let i = S.bases.length; i < 8; i++) drawBase(i, null, now, t);

  // nuggets du tapis
  for (const it of S.belt) {
    const x = B.x0 + ((now - it.t0) / 1000 / S.rules.travel) * (B.x1 - B.x0);
    const r = S.nug[it.n] ? S.nug[it.n].rarity : 'Common';
    const bob = Math.sin(t / 220 + it.id) * 3;
    ring(x, B.y, 40, RAR_COLOR[r], S.rar[r]?.order >= 5);
    drawNugget(it.n, it.m, x, B.y - 6 + bob, 84 * ((LOOK[it.n] || {}).scale || 1), (LOOK[it.n] || {}).alpha);
    label(money(priceOf(it.n, it.m)), x, B.y + 50, 17, S.stats && S.stats.cash >= priceOf(it.n, it.m) ? '#7dff9e' : '#ffffff');
    if (it.m !== 'None') label(mutName(it.m), x, B.y - 56, 14, MUT_COLOR[it.m] || '#fff');
  }

  // joueurs (triés par y)
  const ps = [...S.players.values()].sort((a, b) => a.ry - b.ry);
  for (const p of ps) drawPlayer(p, t);

  // effets
  S.fx = S.fx.filter((f) => t - f.t < 500);
  for (const f of S.fx) {
    const k = (t - f.t) / 500;
    if (f.k === 'swing') { ctx.strokeStyle = `rgba(255,255,255,${0.8 - k})`; ctx.lineWidth = 10; ctx.beginPath(); ctx.arc(f.x, f.y, S.rules.batRange * (0.6 + k * 0.4), -Math.PI, Math.PI); ctx.stroke(); }
    if (f.k === 'bonk') { label('BONK!', f.x, f.y - 70 - k * 40, 34, '#ffe14d'); }
  }

  // flèche vers sa base quand elle est hors de l'écran
  const me = S.players.get(S.me);
  if (me && S.layout.bases[me.base]) {
    const hb = S.layout.bases[me.base];
    const hx = hb.x + hb.w / 2, hy = hb.y + hb.h / 2;
    const vw = canvas.width / z / 2 - 60, vh = canvas.height / z / 2 - 60;
    const dx = hx - S.cam.x, dy = hy - S.cam.y;
    if (Math.abs(dx) > vw + hb.w / 2 || Math.abs(dy) > vh + hb.h / 2) {
      const s = Math.min(vw / Math.abs(dx || 1), vh / Math.abs(dy || 1));
      const ax = S.cam.x + dx * s, ay = S.cam.y + dy * s, a = Math.atan2(dy, dx);
      ctx.save(); ctx.translate(ax, ay); ctx.rotate(a);
      ctx.fillStyle = me.carry ? '#3be07a' : BASE_COLORS[me.base]; ctx.strokeStyle = '#3d1d08'; ctx.lineWidth = 5;
      ctx.beginPath(); ctx.moveTo(30, 0); ctx.lineTo(-16, -22); ctx.lineTo(-6, 0); ctx.lineTo(-16, 22); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.restore();
      label(T().home, ax - Math.cos(a) * 48, ay - Math.sin(a) * 48 + 6, 18, '#fff');
    }
  }
}

function rr(x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }
function label(text, x, y, size, color = '#fff') {
  ctx.font = `${size}px "Luckiest Guy", system-ui`;
  ctx.textAlign = 'center';
  ctx.lineJoin = 'round';
  ctx.lineWidth = size * 0.28;
  ctx.strokeStyle = '#3d1d08';
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}
function sprite(entry, x, y, size, alpha) {
  if (!entry.ready) return;
  if (entry.is3d) { // la transparence (Fantôme…) est déjà dans l'image 3D
    const s2 = size * S3D.size, by = y + size * (137.6 / 256 - 0.5); // centre du corps, comme l'ancien dessin
    ctx.drawImage(entry.img, x - s2 / 2, by - s2 * S3D.cy, s2, s2);
    return;
  }
  if (alpha) ctx.globalAlpha = alpha;
  ctx.drawImage(entry.canvas, x - size / 2, y - size / 2, size, size);
  ctx.globalAlpha = 1;
}
// ---------- effets animés des nuggets (comme dans Roblox) : flammes (Fire) et étoiles (AuraStars) ----------
const NUG_FX = { Dragon: 'flame', Phoenix: 'flame', Cosmic: 'stars', Emperor: 'stars', Original: 'stars', Supreme: 'stars', Spicy: 'steam' };
const hash01 = (n) => { const v = Math.sin(n * 127.1 + 311.7) * 43758.5453; return v - Math.floor(v); };
function flameShape(cx, base, w, h, sway) {
  ctx.beginPath(); ctx.moveTo(cx - w, base);
  ctx.quadraticCurveTo(cx - w * 1.1, base - h * 0.55, cx + sway, base - h);
  ctx.quadraticCurveTo(cx + w * 1.1, base - h * 0.55, cx + w, base);
  ctx.quadraticCurveTo(cx, base + w * 0.7, cx - w, base); ctx.fill();
}
function flames(x, by, k, t, layer) {
  ctx.save();
  if (layer === 'back') { // grandes langues de feu derrière le nugget
    const n = 7;
    for (let i = 0; i < n; i++) {
      const off = (i - (n - 1) / 2) / ((n - 1) / 2);
      const flick = 0.78 + 0.22 * Math.sin(t / 90 + i * 1.7) + 0.1 * Math.sin(t / 37 + i * 3.1);
      const h = (52 + 28 * (1 - Math.abs(off))) * k * flick;
      const base = by - 10 * k + Math.abs(off) * 18 * k, cx = x + off * 32 * k;
      const g = ctx.createLinearGradient(0, base, 0, base - h);
      g.addColorStop(0, 'rgba(255,80,20,.95)'); g.addColorStop(0.55, 'rgba(255,165,40,.9)'); g.addColorStop(1, 'rgba(255,240,120,0)');
      ctx.fillStyle = g; flameShape(cx, base, 11 * k, h, Math.sin(t / 120 + i) * 7 * k);
    }
  } else { // braises qui montent devant
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 7; i++) {
      const life = 850 + hash01(i) * 300, ph = ((t + hash01(i + 1) * life) % life) / life;
      const ex = x + (hash01(i + 10) - 0.5) * 64 * k + Math.sin(t / 200 + i) * 6 * k, ey = by - 14 * k - ph * 72 * k;
      ctx.fillStyle = `rgba(255,${(150 + (1 - ph) * 90) | 0},40,${((1 - ph) * 0.9).toFixed(2)})`;
      ctx.beginPath(); ctx.arc(ex, ey, (3.6 * (1 - ph) + 1) * k, 0, Math.PI * 2); ctx.fill();
    }
  }
  ctx.restore();
}
function star4(cx, cy, r, rot) {
  ctx.beginPath();
  for (let j = 0; j < 8; j++) { const a = rot + j * Math.PI / 4, rr = j % 2 ? r * 0.3 : r; ctx.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr); }
  ctx.closePath(); ctx.fill();
}
function auraStars(x, by, k, t, layer) { // étoiles scintillantes en orbite, moitié devant, moitié derrière
  ctx.save(); ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 11; i++) {
    const life = 1300 + hash01(i) * 600, ph = ((t + hash01(i + 3) * life) % life) / life;
    const a = hash01(i + 7) * Math.PI * 2 + ph * 0.7;
    if ((layer === 'front') !== (Math.sin(a) > 0)) continue;
    const rad = (36 + ph * 30 + hash01(i + 5) * 10) * k;
    const sx = x + Math.cos(a) * rad, sy = by - 6 * k + Math.sin(a) * rad * 0.55 - ph * 16 * k;
    const fade = Math.sin(Math.PI * ph);
    const c = hash01(i + 11) < 0.5 ? '255,240,180' : '190,150,255';
    ctx.fillStyle = `rgba(${c},${(0.95 * fade).toFixed(2)})`;
    star4(sx, sy, 10 * fade * k * (0.7 + hash01(i + 9) * 0.6), t / 400 + i);
  }
  ctx.restore();
}
function steam(x, by, k, t, layer) { // volutes de vapeur qui s'échappent du haut de la tête
  if (layer !== 'front') return;
  ctx.save();
  for (let i = 0; i < 9; i++) {
    const life = 1500 + hash01(i + 20) * 500, ph = ((t + hash01(i + 21) * life) % life) / life;
    const lane = (i % 3) - 1;
    const sx = x + lane * 14 * k + Math.sin(ph * 5 + i) * 7 * k * ph, sy = by - 30 * k - ph * 50 * k;
    const r = (4 + ph * 11) * k, a = 0.55 * Math.sin(Math.PI * Math.min(1, ph * 1.3));
    ctx.fillStyle = `rgba(255,255,255,${a.toFixed(2)})`;
    ctx.beginPath(); ctx.arc(sx, sy, r, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}
function nuggetFx(id, x, y, size, layer) {
  const kind = NUG_FX[id];
  if (!kind) return;
  const t = performance.now(), k = size / 84, by = y + size * (137.6 / 256 - 0.5); // centre du corps
  if (kind === 'flame') flames(x, by, k, t, layer); else if (kind === 'steam') steam(x, by, k, t, layer); else auraStars(x, by, k, t, layer);
}
function drawNugget(id, mut, x, y, size, alpha) {
  nuggetFx(id, x, y, size, 'back');
  sprite(nuggetSprite(id, mut), x, y, size, alpha);
  nuggetFx(id, x, y, size, 'front');
}

function ring(x, y, r, color, glow) {
  if (glow) { ctx.fillStyle = color + '55'; ctx.beginPath(); ctx.arc(x, y, r + 14, 0, Math.PI * 2); ctx.fill(); }
  ctx.strokeStyle = color; ctx.lineWidth = 5; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
}

function drawBase(i, b, now, t) {
  const L = S.layout.bases[i];
  const col = BASE_COLORS[i];
  const mine = b && b.o === S.me;
  ctx.fillStyle = b ? col + '33' : '#00000018';
  rr(L.x, L.y, L.w, L.h, 26); ctx.fill();
  // murs sur 3 côtés, entrée côté tapis
  ctx.strokeStyle = b ? col : '#ffffff55'; ctx.lineWidth = 12; ctx.lineCap = 'round';
  ctx.beginPath();
  if (L.top) { ctx.moveTo(L.x, L.y + L.h); ctx.lineTo(L.x, L.y); ctx.lineTo(L.x + L.w, L.y); ctx.lineTo(L.x + L.w, L.y + L.h); }
  else { ctx.moveTo(L.x, L.y); ctx.lineTo(L.x, L.y + L.h); ctx.lineTo(L.x + L.w, L.y + L.h); ctx.lineTo(L.x + L.w, L.y); }
  ctx.stroke();
  // panneau avec le nom
  const signY = L.top ? L.y - 2 : L.y + L.h + 2;
  if (b) {
    ctx.fillStyle = '#1e0d03dd'; rr(L.x + L.w / 2 - 150, signY - 24, 300, 48, 16); ctx.fill();
    label((mine ? '⭐ ' : '') + b.name, L.x + L.w / 2, signY + 9, 24, mine ? '#ffe066' : '#fff');
  }
  // socles
  const max = b ? b.max : 8;
  L.slots.forEach((sp, si) => {
    if (si >= (b ? 20 : 8)) return;
    const usable = si < max;
    ctx.fillStyle = '#00000033'; ctx.beginPath(); ctx.ellipse(sp.x, sp.y + 22, 42, 14, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = usable ? '#f2f2f6' : '#ffffff30'; ctx.beginPath(); ctx.ellipse(sp.x, sp.y + 12, 38, 18, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = usable ? col : '#ffffff40'; ctx.lineWidth = 4; ctx.stroke();
    const x = b && b.s[si];
    if (x) {
      const bob = Math.sin(t / 300 + si) * 2.5;
      drawNugget(x[0], x[1], sp.x, sp.y - 14 + bob, 72 * ((LOOK[x[0]] || {}).scale || 1), (LOOK[x[0]] || {}).alpha);
      if (x[1] !== 'None') { ctx.fillStyle = MUT_COLOR[x[1]] || '#fff'; ctx.beginPath(); ctx.arc(sp.x + 30, sp.y - 34, 7, 0, Math.PI * 2); ctx.fill(); }
      if (x[2] > now) label('🛡️', sp.x - 30, sp.y - 30, 18);
      if (mine || Math.hypot(sp.x - S.x, sp.y - S.y) < 260) label('+' + money(incomeOf(x[0], x[1])) + '/s', sp.x, sp.y + 46, 13, '#ffe8a3');
    }
  });
  // laser de verrouillage
  if (b && b.lock > now) {
    const pulse = 0.35 + 0.2 * Math.sin(t / 120);
    ctx.fillStyle = `rgba(255,40,70,${pulse * 0.35})`;
    rr(L.x, L.y, L.w, L.h, 26); ctx.fill();
    ctx.strokeStyle = `rgba(255,60,90,${0.6 + pulse})`; ctx.lineWidth = 8;
    const ey = L.top ? L.y + L.h : L.y;
    for (let k = 0; k < 3; k++) { ctx.beginPath(); ctx.moveTo(L.x, ey + (L.top ? -k * 10 : k * 10)); ctx.lineTo(L.x + L.w, ey + (L.top ? -k * 10 : k * 10)); ctx.stroke(); }
    label(`🔒 ${Math.ceil((b.lock - now) / 1000)}`, L.x + L.w / 2, L.y + L.h / 2, 40, '#ff8a9b');
  }
  if (b && mine && b.s.filter(Boolean).length >= b.max) label(T().full2, L.x + L.w / 2, L.top ? L.y + L.h - 20 : L.y + 40, 20, '#ffb3bd');
}

function drawPlayer(p, t) {
  const x = p.rx, y = p.ry;
  const mine = p.id === S.me;
  ctx.fillStyle = '#00000040'; ctx.beginPath(); ctx.ellipse(x, y + 26, 30, 10, 0, 0, Math.PI * 2); ctx.fill();
  // pieds
  const step = Math.sin(t / 90) * (Math.hypot(p.tx - p.rx, p.ty - p.ry) > 1 || (mine && (S.keys.size || S.joy.x || S.joy.y)) ? 6 : 0);
  ctx.fillStyle = BASE_COLORS[p.base] || '#fff'; ctx.strokeStyle = '#3d1d08'; ctx.lineWidth = 3;
  for (const s of [-1, 1]) { ctx.beginPath(); ctx.ellipse(x + s * 13, y + 22 + s * step * 0.5, 10, 7, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
  // batte
  const a = (mine ? S.facing : 0) || 0;
  ctx.save(); ctx.translate(x + 26, y); ctx.rotate(a * 0.2 - 0.6);
  ctx.fillStyle = '#c98a4a'; ctx.strokeStyle = '#3d1d08'; ctx.lineWidth = 3; rr(-4, -34, 10, 40, 5); ctx.fill(); ctx.stroke();
  ctx.restore();
  const stun = p.stun ? Math.sin(t / 40) * 0.25 : 0;
  ctx.save(); ctx.translate(x, y); ctx.rotate(stun);
  sprite(avatarSprite(p.seed || 1), 0, -4, 66);
  ctx.restore();
  if (p.carry) {
    drawNugget(p.carry, p.carryM, x, y - 58, 56);
    label('🏃', x + 30, y - 70, 18);
  }
  if (p.hold > 0) {
    ctx.strokeStyle = '#ffcf3f'; ctx.lineWidth = 7; ctx.beginPath(); ctx.arc(x, y, 44, -Math.PI / 2, -Math.PI / 2 + p.hold * Math.PI * 2); ctx.stroke();
  }
  label(p.name + (p.reb ? ` 🔁${p.reb}` : ''), x, y - (p.carry ? 96 : 46), mine ? 20 : 17, mine ? '#ffe066' : '#ffffff');
  if (p.stun) label('💫', x, y - 30, 22);
}

// ================================================================ démarrage
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/jeu/sw.js', { scope: '/jeu/' }).catch(() => {});
document.documentElement.lang = LANG;
document.fonts.load('20px "Luckiest Guy"').finally(showMenu);
window.__SAN = S; // pour le débogage
})();
