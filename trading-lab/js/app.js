import { hlState, hlFills, isAddress, short, diffNew, formatAlert, fetchWalletEvents, sendTelegram } from './smartmoney.js';
import { simulateCopy, DEFAULT_COSTS } from './copysim.js';

/** Affichée en bas de page : permet de vérifier que la dernière version est chargée. */
const APP_VERSION = '2027-01-03 · thème HOLO, alertes Telegram, connexions sécurisées';

// ================================================================= utilitaires

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pct = (x, d = 1) => (Number.isFinite(x) ? `${(x * 100).toFixed(d)} %` : '—');
const sgn = (x) => (x > 0 ? 'pos' : x < 0 ? 'neg' : '');
const usd = (x, d = 0) => (Number.isFinite(x)
  ? `${x < 0 ? '−' : ''}$${Math.abs(x).toLocaleString('fr-FR', { maximumFractionDigits: d, minimumFractionDigits: d })}` : '—');
const compact = (x) => (Number.isFinite(x)
  ? `${x < 0 ? '−' : ''}$${Intl.NumberFormat('fr-FR', { notation: 'compact', maximumFractionDigits: 1 }).format(Math.abs(x))}` : '—');
const num = (x, d = 2) => (Number.isFinite(x) ? x.toLocaleString('fr-FR', { maximumFractionDigits: d }) : '—');
const fmtPx = (x) => (x >= 1000 ? num(x, 1) : x >= 1 ? num(x, 3) : num(x, 6));
const dt = (t) => new Date(t).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });

const store = {
  get(k, d) { try { const v = localStorage.getItem(`tl.${k}`); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(`tl.${k}`, JSON.stringify(v)); } catch { /* stockage indisponible */ } },
};

let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

function setStatus(sel, msg, err = false) {
  const el = $(sel);
  el.textContent = msg;
  el.classList.toggle('err', err);
}

async function busy(btn, fn) {
  btn.disabled = true;
  try { await fn(); } finally { btn.disabled = false; }
}

// ================================================================= onglets

function showTab(name) {
  if (!document.getElementById(`tab-${name}`)) name = 'home';
  for (const b of $$('.tabs button')) b.setAttribute('aria-selected', String(b.dataset.tab === name));
  for (const s of $$('.tab')) {
    const on = s.id === `tab-${name}`;
    s.hidden = !on;
    if (on) { s.classList.remove('enter'); void s.offsetWidth; s.classList.add('enter'); }
  }
  store.set('tab', name);
  moveInk();
  if (name === 'copy') renderCopyConfig();
  if (name === 'podium') loadPodium().catch(() => {});
  if (name === 'home') renderHome();
}

/** Indicateur lumineux qui glisse sous l'onglet actif. */
function moveInk() {
  const nav = $('.tabs');
  const b = nav.querySelector('[aria-selected="true"]');
  const ink = nav.querySelector('.tab-ink');
  if (!b || !ink) return;
  ink.style.width = `${b.offsetWidth}px`;
  ink.style.transform = `translateX(${b.offsetLeft}px)`;
  // garder l'onglet actif visible dans la barre, sans faire défiler la page
  const left = b.offsetLeft - 8;
  const right = b.offsetLeft + b.offsetWidth + 8 - nav.clientWidth;
  if (nav.scrollLeft > left) nav.scrollLeft = left;
  else if (nav.scrollLeft < right) nav.scrollLeft = right;
}
// iOS déclenche « resize » en continu pendant le défilement (barre d'adresse qui se replie) :
// on ne recalcule que si la largeur change, une fois par image
let inkW = window.innerWidth;
let inkRaf = 0;
window.addEventListener('resize', () => {
  if (window.innerWidth === inkW || inkRaf) return;
  inkRaf = requestAnimationFrame(() => { inkRaf = 0; inkW = window.innerWidth; moveInk(); });
}, { passive: true });
for (const b of $$('.tabs button')) b.addEventListener('click', () => showTab(b.dataset.tab));


function download(name, content, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const COPY_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>';

/** Cellule « portefeuille » : nom + adresse courte cliquable qui copie l'adresse complète. */
const addrCell = (addr, name) => `<div class="addr-cell">
  ${name ? `<span class="addr" title="${esc(addr)}">${esc(name)}</span>` : ''}
  <button type="button" class="copy-addr" data-copy="${esc(addr)}" title="Copier ${esc(addr)}" aria-label="Copier l'adresse ${esc(addr)}">${COPY_ICON}${esc(short(addr))}</button></div>`;

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // repli pour les navigateurs sans API presse-papiers (http, anciens iOS)
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  }
}

// un seul écouteur pour tous les boutons « copier », y compris ceux ajoutés plus tard
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-copy]');
  if (!b) return;
  e.preventDefault();
  const ok = await copyText(b.dataset.copy);
  toast(ok ? `Adresse copiée : ${short(b.dataset.copy)}` : 'Copie impossible : maintiens le doigt sur l\'adresse');
  if (ok) { b.classList.add('done'); setTimeout(() => b.classList.remove('done'), 1200); }
});

// ================================================================= SURVEILLANCE

const watch = {
  wallets: store.get('wallets', []),
  feed: [],
  seen: new Map(), // address -> Set(ids)
  lastCheck: new Map(), // address -> ms
  timer: null,
  running: false,
};

function saveWallets() { store.set('wallets', watch.wallets); renderWatchlist(); if (typeof renderCopyConfig === 'function') renderCopyConfig(); if (typeof markBgDirty === 'function') markBgDirty(); }

function follow(w) {
  const address = w.address.trim();
  if (!isAddress(address)) return toast('Adresse invalide');
  if (watch.wallets.some((x) => x.address.toLowerCase() === address.toLowerCase())) return toast('Déjà suivi');
  watch.wallets.push({ address, platform: w.platform, label: w.label || '' });
  saveWallets();
  toast(`${w.label || short(address)} ajouté à la surveillance`);
  if (watch.running) seedWallet(watch.wallets[watch.wallets.length - 1]);
}

function renderWatchlist() {
  $('#w-count').textContent = `(${watch.wallets.length})`;
  $('#w-table').innerHTML = watch.wallets.length
    ? `<thead><tr><th>Nom</th><th>Plateforme</th><th>Adresse</th><th>Dernier mouvement</th><th></th></tr></thead><tbody>
      ${watch.wallets.map((w, i) => `<tr>
        <td><input data-label="${i}" value="${esc(w.label)}" placeholder="Nom…" style="max-width:160px;padding:4px 7px"></td>
        <td>${w.platform === 'polymarket' ? 'Polymarket' : 'Hyperliquid'}</td>
        <td class="addr" title="${esc(w.address)}">${short(w.address)}</td>
        <td class="muted">${w.lastEvent ? dt(w.lastEvent) : '—'}</td>
        <td><a class="mini" href="${w.platform === 'polymarket' ? `https://polymarket.com/profile/${esc(w.address)}` : `https://app.hyperliquid.xyz/explorer/address/${esc(w.address)}`}" target="_blank" rel="noopener">Explorateur ↗</a> <button class="mini" data-rm="${i}" aria-label="Retirer">✕</button></td>
      </tr>`).join('')}</tbody>`
    : '<tbody><tr><td class="muted">Aucun portefeuille suivi. Ajoute une adresse ci-contre ou depuis le Podium.</td></tr></tbody>';
  for (const el of $$('#w-table [data-label]')) {
    el.addEventListener('change', () => { watch.wallets[+el.dataset.label].label = el.value.trim(); saveWallets(); });
  }
  for (const el of $$('#w-table [data-rm]')) {
    el.addEventListener('click', () => { watch.wallets.splice(+el.dataset.rm, 1); saveWallets(); });
  }
}

function pushFeed(text, time = Date.now()) {
  watch.feed.unshift({ text, time });
  watch.feed = watch.feed.slice(0, 300);
  $('#w-feed').innerHTML = watch.feed.map((f) => `<li><time>${dt(f.time)}</time>${esc(f.text)}</li>`).join('');
}

async function seedWallet(w) {
  // premier passage : on mémorise l'historique existant sans alerter
  const events = await fetchWalletEvents(w, Date.now() - 24 * 3600e3);
  watch.seen.set(w.address, new Set(events.map((e) => e.id)));
  watch.lastCheck.set(w.address, Date.now());
  if (events[0]) { w.lastEvent = events[0].time; store.set('wallets', watch.wallets); }
}

async function pollOnce() {
  const min = +$('#w-min').value || 0;
  const token = $('#w-tg-token').value.trim();
  const chat = $('#w-tg-chat').value.trim();
  let alerts = 0;
  for (const w of watch.wallets) {
    try {
      if (!watch.seen.has(w.address)) { await seedWallet(w); continue; }
      const since = (watch.lastCheck.get(w.address) || Date.now()) - 10 * 60e3;
      const events = await fetchWalletEvents(w, since);
      watch.lastCheck.set(w.address, Date.now());
      const seen = watch.seen.get(w.address);
      const fresh = diffNew(events, seen).sort((a, b) => a.time - b.time);
      for (const e of fresh) {
        seen.add(e.id);
        w.lastEvent = Math.max(w.lastEvent || 0, e.time);
        if (e.notional < min) continue;
        const text = formatAlert(w, e);
        pushFeed(text, e.time);
        alerts++;
        if ($('#w-notif').checked && 'Notification' in window && Notification.permission === 'granted') {
          new Notification('Trading Lab', { body: text });
        }
        sendTelegram(token, chat, text).catch(() => {});
      }
      if (seen.size > 5000) watch.seen.set(w.address, new Set([...seen].slice(-2000)));
    } catch (e) {
      pushFeed(`⚠️ ${w.label || short(w.address)} : ${e.message}`);
    }
  }
  store.set('wallets', watch.wallets);
  renderWatchlist();
  $('#watch-badge').hidden = !watch.running;
  setStatus('#w-status', `Dernière vérification : ${new Date().toLocaleTimeString('fr-FR')} · ${alerts} nouvelle(s) alerte(s).`);
}

function toggleWatch() {
  if (watch.running) {
    clearInterval(watch.timer);
    watch.running = false;
    $('#w-toggle').textContent = 'Démarrer la surveillance';
    $('#watch-badge').hidden = true;
    setStatus('#w-status', 'Surveillance arrêtée.');
    return;
  }
  if (!watch.wallets.length) { setStatus('#w-status', 'Ajoute d\'abord des portefeuilles à suivre.', true); return; }
  watch.running = true;
  $('#w-toggle').textContent = 'Arrêter la surveillance';
  const every = Math.max(15, +$('#w-interval').value || 60) * 1000;
  setStatus('#w-status', 'Initialisation…');
  pushFeed(`▶ Surveillance de ${watch.wallets.length} portefeuille(s), toutes les ${every / 1000} s.`);
  pollOnce();
  watch.timer = setInterval(pollOnce, every);
}

function initWatch() {
  const cfg = store.get('watchcfg', {});
  if (cfg.interval) $('#w-interval').value = cfg.interval;
  if (cfg.min !== undefined) $('#w-min').value = cfg.min;
  $('#w-notif').checked = !!cfg.notif;
  $('#w-tg-token').value = cfg.token || '';
  $('#w-tg-chat').value = cfg.chat || '';
  const save = () => store.set('watchcfg', {
    interval: +$('#w-interval').value, min: +$('#w-min').value, notif: $('#w-notif').checked,
    token: $('#w-tg-token').value.trim(), chat: $('#w-tg-chat').value.trim(),
  });
  for (const id of ['#w-interval', '#w-min', '#w-tg-token', '#w-tg-chat']) $(id).addEventListener('change', save);
  $('#w-notif').addEventListener('change', async (e) => {
    if (e.target.checked && 'Notification' in window && Notification.permission !== 'granted') {
      const p = await Notification.requestPermission();
      if (p !== 'granted') { e.target.checked = false; toast('Notifications refusées par le navigateur'); }
    }
    save();
  });
  $('#w-tg-test').addEventListener('click', async () => {
    const token = $('#w-tg-token').value.trim();
    const chat = $('#w-tg-chat').value.trim();
    if (!token || !chat) return toast('Renseigne le jeton et le chat ID');
    await sendTelegram(token, chat, '✅ Trading Lab : alertes Telegram configurées.').catch(() => {});
    toast('Message envoyé — vérifie Telegram');
  });
  $('#w-toggle').addEventListener('click', toggleWatch);
  $('#w-add').addEventListener('click', () => {
    const address = $('#w-add-addr').value.trim();
    if (!isAddress(address)) return toast('Adresse invalide (0x + 40 caractères)');
    follow({ address, platform: $('#w-add-plat').value, label: $('#w-add-label').value.trim() });
    $('#w-add-addr').value = '';
    $('#w-add-label').value = '';
  });
  $('#w-clear').addEventListener('click', () => { watch.feed = []; $('#w-feed').innerHTML = '<li class="muted">Aucun mouvement pour l\'instant.</li>'; });
  $('#w-export').addEventListener('click', () => {
    const data = {
      interval_seconds: +$('#w-interval').value || 60,
      min_notional_usd: +$('#w-min').value || 0,
      wallets: watch.wallets.map(({ address, platform, label }) => ({ address, platform, label })),
    };
    download('watchlist.json', JSON.stringify(data, null, 2), 'application/json');
  });
  $('#w-import').addEventListener('change', async (e) => {
    try {
      const data = JSON.parse(await e.target.files[0].text());
      let n = 0;
      for (const w of data.wallets || []) {
        if (isAddress(w.address) && !watch.wallets.some((x) => x.address.toLowerCase() === w.address.toLowerCase())) {
          watch.wallets.push({ address: w.address, platform: w.platform === 'polymarket' ? 'polymarket' : 'hyperliquid', label: w.label || '' });
          n++;
        }
      }
      saveWallets();
      toast(`${n} portefeuille(s) importé(s)`);
    } catch { toast('Fichier invalide'); }
    e.target.value = '';
  });
  renderWatchlist();
}

// ================================================================= THÈME

const THEMES = ['auto', 'light', 'dark'];
const THEME_LABEL = { auto: 'Thème : automatique', light: 'Thème : clair', dark: 'Thème : sombre' };

function applyTheme(mode, redraw = true) {
  const root = document.documentElement;
  if (mode === 'auto') delete root.dataset.theme; else root.dataset.theme = mode;
  root.dataset.themeMode = mode;
  const btn = $('#theme-toggle');
  btn.setAttribute('aria-label', THEME_LABEL[mode]);
  btn.title = THEME_LABEL[mode];
  store.set('theme', mode);
}

function initTheme() {
  applyTheme(store.get('theme', 'auto'), false);
  $('#theme-toggle').addEventListener('click', () => {
    const cur = store.get('theme', 'auto');
    const next = THEMES[(THEMES.indexOf(cur) + 1) % THEMES.length];
    applyTheme(next);
    toast(THEME_LABEL[next]);
  });
}

// ================================================================= COPY-TRADING

const CP_FIELDS = ['cp-enabled', 'cp-dry', 'cp-leaders', 'cp-minagree', 'cp-markets', 'cp-amount', 'cp-max', 'cp-fresh', 'cp-minlead', 'cp-join',
  'cp-sizing', 'cp-maxmult', 'cp-sl', 'cp-tp', 'cp-trailing', 'cp-stops', 'cp-passes', 'cp-be'];

function parseMarkets(text) {
  const out = {};
  for (const line of text.split(/[\n,;]+/)) {
    const [coin, epic] = line.split('=').map((s) => s && s.trim());
    if (coin && epic) out[coin] = epic.toUpperCase();
  }
  return out;
}

/** Adresses valides et uniques de la liste des leaders (20 au maximum). */
function parseLeaders(text) {
  const seen = new Set();
  return String(text || '').split(/[\s,;]+/).map((a) => a.trim())
    .filter((a) => isAddress(a) && !seen.has(a.toLowerCase()) && seen.add(a.toLowerCase())).slice(0, 20);
}

const leaderName = (addr) => {
  const w = watch.wallets.find((x) => x.address.toLowerCase() === String(addr).toLowerCase());
  return w?.label || short(addr);
};

function setLeaders(list) {
  $('#cp-leaders').value = list.join('\n');
  saveCopy();
}

function copySettings() {
  const auto = autoSettings();
  const manual = parseLeaders($('#cp-leaders').value);
  const leaders = auto.enabled ? (auto.team?.length ? auto.team.map((m) => m.address) : auto.leader ? [auto.leader] : []) : manual;
  return {
    enabled: $('#cp-enabled').checked,
    dryRun: $('#cp-dry').checked,
    auto,
    leader: leaders[0] || '',
    leaders,
    minAgree: Math.max(1, Math.floor(+$('#cp-minagree').value || 1)),
    markets: parseMarkets($('#cp-markets').value),
    amountUsd: +$('#cp-amount').value || 0,
    maxPositions: +$('#cp-max').value || 1,
    joinExisting: $('#cp-join').checked,
    freshMinutes: +$('#cp-fresh').value || 15,
    minLeaderNotional: +$('#cp-minlead').value || 0,
    capUsd: cap.value,
    sizing: $('#cp-sizing').value,
    maxMult: +$('#cp-maxmult').value || 3,
    slPct: Math.max(0, +$('#cp-sl').value || 0),
    tpPct: Math.max(0, +$('#cp-tp').value || 0),
    trailing: $('#cp-trailing').checked,
    stopsMode: $('#cp-stops').value,
    passes: Math.min(3, Math.max(1, +$('#cp-passes').value || 2)),
    breakevenPips: Math.max(0, +$('#cp-be').value || 0),
  };
}

function syncSizingUI() {
  const conv = $('#cp-sizing').value === 'conviction';
  $('#cp-maxmult-wrap').hidden = !conv;
  const a = +$('#cp-amount').value || 0;
  const m = +$('#cp-maxmult').value || 3;
  const sl = +$('#cp-sl').value || 0;
  const tp = +$('#cp-tp').value || 0;
  const sizing = $('#cp-sizing').value;
  const parts = [sizing === 'proportional'
    ? `Même lot que le leader, à l'échelle de ton capital : s'il engage 6 % de son compte, la position copiée vaut 6 % de ton capital Capital.com (jamais plus de ${Number(cap.value).toLocaleString('fr-FR')} $ par trade ; ${a} $ si le capital est illisible).`
    : conv
      ? `Le leader engage 10 % de son compte → ${a} $ ; 20 % → ${Math.min(a * 2, a * m)} $ ; jusqu'à ${a * m} $ (×${m}), jamais moins de ${a / 4} $, toujours sous le plafond.`
      : `${a} $ par trade, quelle que soit la taille de la position du leader.`];
  const be = +$('#cp-be').value || 0;
  const mode = $('#cp-stops').value;
  if (mode === 'leader') {
    parts.push('Chaque position copiée reprend le take-profit et le stop-loss posés par le leader (même distance au prix), et ils sont réalignés s\'il les déplace.'
      + (sl || tp ? ` Si le leader n'en a pas : ${[sl && `stop à ${sl} %`, tp && `objectif à +${tp} %`].filter(Boolean).join(', ')}.` : ' Si le leader n\'en a pas, la sortie suit sa clôture.'));
  } else if (mode === 'fixed') {
    parts.push(sl ? `Stop ${$('#cp-trailing').checked ? 'suiveur ' : ''}à ${sl} % de l'entrée.` : 'Aucun stop-loss : la sortie dépend uniquement du leader.');
    if (tp) parts.push(`Objectif à +${tp} %.`);
  } else parts.push('Aucun TP/SL : la position est fermée quand le leader clôture.');
  if (be > 0) parts.push(`Breakeven : dès ${be} pips de gain, le stop passe au prix d'entrée et n'est plus jamais relâché (1 pip = 0,0001 sous 10, 0,01 de 10 à 1 000, 1 au-delà : ${be} pips = ${be} $ sur BTC ou l'or, ${(be / 100).toFixed(2)} $ sur une action à 150 $, ${be} pips sur EUR/USD).`);
  parts.push('Une position n\'est fermée que si le leader clôture vraiment (ou se retourne), jamais à cause d\'une lecture manquée.');
  $('#cp-sizing-hint').textContent = parts.join(' ');
  $('#cp-trailing').disabled = !sl || mode === 'none';
  for (const id of ['#cp-sl', '#cp-tp']) $(id).disabled = mode === 'none';
}

// ---------------------------------------------------- plafond par trade

const CAPS = [100, 500, 1000, 5000, 10000, 25000, 50000, 100000];
const cap = { value: 100000 };

function renderCap() {
  $('#cp-cap').innerHTML = CAPS.map((v) => `<button type="button" class="chip ${v === cap.value ? 'on' : ''}" role="radio"
    aria-checked="${v === cap.value}" data-cap="${v}">${v.toLocaleString('fr-FR')} $</button>`).join('');
  const amount = +$('#cp-amount').value || 0;
  const over = amount > cap.value;
  $('#cp-amount').max = cap.value;
  $('#cp-amount').classList.toggle('invalid', over);
  const msg = $('#cp-cap-msg');
  msg.classList.toggle('err', over);
  msg.textContent = over
    ? `Montant de ${amount.toLocaleString('fr-FR')} $ au-dessus du plafond : le serveur refusera les ordres. Baisse le montant ou choisis un plafond plus haut.`
    : `Aucun ordre au-dessus de ${cap.value.toLocaleString('fr-FR')} $. Maximum absolu du serveur : 100 000 $.`;
}

function initCap() {
  const saved = +store.get('copy', {})?.capUsd;
  cap.value = CAPS.includes(saved) ? saved : 100000;
  $('#cp-cap').addEventListener('click', (e) => {
    const b = e.target.closest('[data-cap]');
    if (!b) return;
    cap.value = +b.dataset.cap;
    saveCopy();
    renderCap();
  });
  $('#cp-amount').addEventListener('input', renderCap);
  renderCap();
}

function renderCopyConfig() {
  const cfg = {
    alerts: {
      minNotional: +$('#w-min').value || 0,
      wallets: watch.wallets.map(({ address, platform, label }) => ({ address, platform, label })),
    },
    copy: copySettings(),
  };
  $('#cp-config').value = JSON.stringify(cfg);
  $('#cp-url').textContent = `${location.origin}/api/cron`;
  const picks = watch.wallets.filter((w) => w.platform !== 'polymarket');
  const cur = parseLeaders($('#cp-leaders').value);
  const has = (a) => cur.some((x) => x.toLowerCase() === a.toLowerCase());
  $('#cp-leader-picks').innerHTML = picks.map((w) =>
    `<button type="button" class="chip ${has(w.address) ? 'on' : ''}" data-addr="${esc(w.address)}" title="${has(w.address) ? 'Retirer' : 'Ajouter'}">${has(w.address) ? '✓ ' : '+ '}${esc(w.label || short(w.address))}</button>`).join('');
  for (const c of $$('#cp-leader-picks .chip')) {
    c.addEventListener('click', () => {
      const list = parseLeaders($('#cp-leaders').value);
      const i = list.findIndex((x) => x.toLowerCase() === c.dataset.addr.toLowerCase());
      if (i >= 0) list.splice(i, 1); else list.push(c.dataset.addr);
      setLeaders(list);
    });
  }
  renderLeaderList(cur);
  $('#cp-add-all').textContent = `Ajouter tous les portefeuilles suivis (${picks.length})`;
  $('#cp-add-all').disabled = !picks.length;
  const raw = $('#cp-leaders').value.split(/[\s,;]+/).filter(Boolean);
  const bad = raw.filter((a) => !isAddress(a)).length;
  $('#cp-leaders').classList.toggle('invalid', bad > 0);
  const n = cur.length;
  const agree = Math.min(Math.max(1, +$('#cp-minagree').value || 1), Math.max(1, n));
  $('#cp-minagree').max = Math.max(1, n);
  $('#cp-leaders-hint').textContent = (bad ? `${bad} adresse(s) invalide(s) ignorée(s). ` : '') + (n <= 1
    ? (n ? '1 leader copié.' : 'Aucun leader : ajoute au moins une adresse.')
    : `${n} leaders copiés en même temps. Sur chaque marché, ton compte suit la majorité des leaders positionnés`
      + (agree > 1 ? `, à condition qu'au moins ${agree} soient dans le même sens.` : '.')
      + ' En cas d\'égalité, rien n\'est ouvert et une position existante est conservée. Pense à relever « Positions max. ».');
}

// ------------------------------------------- suppression des leaders
const leaderSel = new Set(); // adresses cochées (minuscules)
let idleLeaders = new Set(store.get('idleLeaders', [])); // sans trade depuis 7 jours (dernier diagnostic)

function renderLeaderList(cur) {
  const keys = new Set(cur.map((a) => a.toLowerCase()));
  for (const k of [...leaderSel]) if (!keys.has(k)) leaderSel.delete(k);
  $('#cp-leader-list').innerHTML = cur.map((a) => {
    const k = a.toLowerCase();
    const name = leaderName(a);
    return `<li class="${leaderSel.has(k) ? 'sel' : ''}">
      <input type="checkbox" data-sel="${esc(a)}" ${leaderSel.has(k) ? 'checked' : ''} aria-label="Sélectionner ${esc(name)}">
      <span class="ln"><b>${esc(name)}</b><small title="${esc(a)}">${esc(a.slice(0, 10))}…${esc(a.slice(-6))}</small></span>
      ${idleLeaders.has(k) ? '<span class="idle">inactif 7 j</span>' : ''}
      <button type="button" class="mini danger" data-del="${esc(a)}" aria-label="Supprimer ${esc(name)}" title="Supprimer">🗑</button>
    </li>`;
  }).join('');
  for (const c of $$('#cp-leader-list [data-sel]')) {
    c.addEventListener('change', () => {
      const k = c.dataset.sel.toLowerCase();
      if (c.checked) leaderSel.add(k); else leaderSel.delete(k);
      c.closest('li').classList.toggle('sel', c.checked);
      syncLeaderBar(cur);
    });
  }
  for (const b of $$('#cp-leader-list [data-del]')) b.addEventListener('click', () => deleteLeaders([b.dataset.del]).catch((e) => toast(e.message)));
  syncLeaderBar(cur);
}

function syncLeaderBar(cur) {
  const n = leaderSel.size;
  $('#cp-del-sel').disabled = !n;
  $('#cp-del-sel').textContent = n ? `🗑 Supprimer la sélection (${n})` : '🗑 Supprimer la sélection';
  $('#cp-sel-all').checked = cur.length > 0 && n === cur.length;
  $('#cp-sel-all').indeterminate = n > 0 && n < cur.length;
  $('#cp-sel-all').disabled = !cur.length;
  const idle = cur.filter((a) => idleLeaders.has(a.toLowerCase())).length;
  $('#cp-sel-idle').hidden = !idle;
  $('#cp-sel-idle').textContent = `Sélectionner les inactifs (${idle})`;
}

/** Retire définitivement des leaders : liste du copy-trading, Surveillance (option) et tâche 24h/24. */
async function deleteLeaders(addrs) {
  if (!addrs.length) return;
  const names = addrs.map(leaderName);
  const alsoWatch = $('#cp-del-watch').checked;
  const more = names.length > 12 ? `\n… et ${names.length - 12} autre(s)` : '';
  if (!confirm(`Supprimer définitivement ${addrs.length > 1 ? `ces ${addrs.length} portefeuilles` : 'ce portefeuille'} du copy-trading ?\n\n${names.slice(0, 12).join('\n')}${more}`
    + `${alsoWatch ? '\n\nIls seront aussi retirés de la Surveillance.' : ''}\n\nTes positions déjà ouvertes sur Capital.com ne sont pas fermées.`)) return;
  const gone = new Set(addrs.map((a) => a.toLowerCase()));
  const list = parseLeaders($('#cp-leaders').value).filter((a) => !gone.has(a.toLowerCase()));
  for (const k of gone) { leaderSel.delete(k); idleLeaders.delete(k); }
  store.set('idleLeaders', [...idleLeaders]);
  if (alsoWatch) {
    const before = watch.wallets.length;
    watch.wallets = watch.wallets.filter((w) => !(w.platform !== 'polymarket' && gone.has(w.address.toLowerCase())));
    if (watch.wallets.length !== before) saveWallets();
  }
  setLeaders(list);
  // fonctionnement 24h/24 actif : la tâche reçoit tout de suite la nouvelle liste, sinon elle
  // continuerait à copier les portefeuilles supprimés (et les remettrait à la synchronisation)
  if (store.get('bgActive', false) && $('#bg-key').value.trim() && list.length) {
    try {
      await setupBg({ silent: true });
      toast(`${addrs.length} portefeuille(s) supprimé(s), tâche 24h/24 mise à jour`);
    } catch (e) {
      toast(`Supprimé(s) ici, mais la tâche 24h/24 n'a pas été mise à jour (${e.message}) : clique sur « Activer le fonctionnement 24h/24 ».`);
    }
  } else {
    toast(`${addrs.length} portefeuille(s) supprimé(s)${store.get('bgActive', false) ? ' · clique sur « Activer le fonctionnement 24h/24 » pour l\'envoyer au serveur' : ''}`);
  }
}

function saveCopy() {
  store.set('copy', copySettings());
  renderCopyConfig();
  if (typeof markBgDirty === 'function') markBgDirty();
}

async function serverCall(path, body) {
  const secret = $('#cp-secret').value.trim();
  if (!secret) { openSettings(); throw new Error('Ajoute ton CRON_SECRET dans Connexions ⚙ (en haut à droite).'); }
  store.set('cronSecret', secret);
  const init = { headers: { Authorization: `Bearer ${secret}` } };
  if (body) {
    init.method = 'POST';
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const r = await fetch(path, init);
  let j;
  try { j = await r.json(); } catch { throw new Error(r.status === 404 ? 'Fonction serveur introuvable : l\'application doit être déployée sur Vercel.' : `Réponse invalide (${r.status}).`); }
  if (!r.ok && j.error && !j.copy) throw new Error(j.error);
  return j;
}

function outCard(title, body, tone = '') {
  return `<div class="out ${tone}"><h4>${title}</h4>${body}</div>`;
}

async function checkStatus() {
  const out = $('#cp-out');
  out.innerHTML = '<div class="skeleton"></div>';
  try {
    const s = await serverCall('api/capital');
    renderMode(s);
    const flag = (ok, yes, no) => `<span class="pill ${ok ? 'ok' : 'off'}">${ok ? yes : no}</span>`;
    let html = `<div class="pills">${flag(s.configured, 'Capital.com configuré', 'Capital.com non configuré')}
      <span class="pill ${s.env === 'live' ? 'live' : 'ok'}">${s.env === 'live' ? 'Compte RÉEL' : 'Compte démo'}</span>
      ${flag(s.telegram, 'Telegram configuré', 'Telegram absent')}
      <span class="pill">Copy-trading : ${esc(s.copy?.mode || '—')}</span>
      <span class="pill">${s.alertWallets ?? 0} portefeuille(s) en alerte</span></div>`;
    if (s.error) html += outCard('Erreur', `<p>${esc(s.error)}</p>`, 'bad');
    if (s.accounts?.length) {
      html += outCard('Comptes', s.accounts.map((a) => `<div class="row-kv"><span>${esc(a.name)} ${a.preferred ? '★' : ''}</span>
        <b>${num(a.balance)} ${esc(a.currency)}</b><span class="muted">dispo ${num(a.available)} · PnL ${num(a.pnl)}</span></div>`).join(''));
    }
    if (s.positions) {
      html += outCard(`Positions ouvertes (${s.positions.length})`, s.positions.map((p) =>
        `<div class="row-kv"><span><span class="tag ${p.dir > 0 ? 'long' : 'short'}">${p.dir > 0 ? 'ACHAT' : 'VENTE'}</span> ${esc(p.epic)}</span>
        <b>${num(p.size, 4)}</b><span class="muted">@ ${num(p.level, 4)}</span></div>`).join('') || '<p class="muted">Aucune.</p>');
    }
    out.innerHTML = html;
  } catch (e) {
    out.innerHTML = outCard('Impossible de joindre le serveur', `<p>${esc(e.message)}</p>`, 'bad');
  }
}

const MODE_LABEL = { simulation: '🧪 SIMULATION', 'démo': '🎓 DÉMO', 'réel': '💶 RÉEL' };

/** Mode qu'aura l'exécution : dépend de la case simulation et de CAPITAL_ENV sur Vercel. */
function launchMode(settings, status) {
  if (settings.dryRun) return 'simulation';
  return status?.env === 'live' ? 'réel' : 'démo';
}

function renderMode(status) {
  const m = launchMode(copySettings(), status);
  const pill = $('#cp-mode');
  pill.textContent = status ? `Mode : ${MODE_LABEL[m]}` : (copySettings().dryRun ? `Mode : ${MODE_LABEL.simulation}` : 'Mode : démo ou réel');
  pill.className = `pill ${m === 'réel' ? 'live' : m === 'démo' ? 'ok' : ''}`;
}

/** Écarts entre les réglages de la page et TL_CONFIG (utilisé par la passe automatique). */
function configDiff(mine, server) {
  if (!server) return ['TL_CONFIG introuvable sur le serveur'];
  const out = [];
  if (!server.enabled) out.push('le copy-trading est désactivé dans TL_CONFIG');
  const norm = (l) => (l || []).map((a) => a.toLowerCase()).sort().join();
  if (norm(server.leaders?.length ? server.leaders : [server.leader].filter(Boolean)) !== norm(mine.leaders)) out.push('liste de leaders différente');
  if (server.dryRun !== mine.dryRun) out.push(server.dryRun ? 'TL_CONFIG est en simulation' : 'TL_CONFIG n\'est pas en simulation');
  if (+server.amountUsd !== mine.amountUsd) out.push(`montant ${server.amountUsd} $ sur le serveur`);
  if ((+server.capUsd || 100000) !== mine.capUsd) out.push(`plafond ${server.capUsd || 100000} $ sur le serveur`);
  if (+server.maxPositions !== mine.maxPositions) out.push(`positions max. ${server.maxPositions} sur le serveur`);
  const a = JSON.stringify(Object.entries(server.markets || {}).sort());
  const b = JSON.stringify(Object.entries(mine.markets).sort());
  if (a !== b) out.push('liste de marchés différente');
  return out;
}

function actionsHtml(c) {
  return (c.messages || []).map((m) => `<p>${esc(m)}</p>`).join('') || '<p class="muted">Rien à faire : tes positions sont déjà alignées sur le leader.</p>';
}

async function launchCopy() {
  const out = $('#cp-out');
  const settings = copySettings();
  if (!settings.leaders.length) { out.innerHTML = outCard('Réglage manquant', settings.auto.enabled ? '<p>Le pilote automatique n\'a pas encore choisi de trader : appuie sur « Rechercher le meilleur trader maintenant ».</p>' : '<p>Ajoute au moins un portefeuille leader (Hyperliquid).</p>', 'bad'); return; }
  if (settings.amountUsd > settings.capUsd) { out.innerHTML = outCard('Montant trop élevé', `<p>${settings.amountUsd} $ par trade dépasse le plafond choisi de ${settings.capUsd} $.</p>`, 'bad'); return; }
  if (!Object.keys(settings.markets).length) { out.innerHTML = outCard('Réglage manquant', '<p>Ajoute au moins un marché copié (ou utilise « Détecter tous les marchés compatibles »).</p>', 'bad'); return; }
  out.innerHTML = '<div class="skeleton"></div>';
  try {
    const status = await serverCall('api/capital');
    renderMode(status);
    if (!status.configured) throw new Error('Identifiants Capital.com absents sur Vercel (CAPITAL_API_KEY, CAPITAL_IDENTIFIER, CAPITAL_PASSWORD).');
    if (status.error) throw new Error(`Capital.com : ${status.error}`);
    const mode = launchMode(settings, status);
    const copy = { ...settings, enabled: true, joinExisting: $('#cp-launch-join').checked || settings.joinExisting };

    // 1) aperçu : aucun ordre envoyé
    const preview = await serverCall('api/cron', { copy, execute: false });
    if (preview.error) throw new Error(preview.error);
    const pc = preview.copy || {};
    if (pc.error) throw new Error(pc.error);
    const todo = (pc.actions || []).filter((a) => a.type !== 'skip' && !a.error);
    const diff = store.get('bgActive', false) ? [] : configDiff(settings, status.copy);
    const diffHtml = diff.length ? outCard('⚠️ Suivi automatique non synchronisé',
      `<p>La passe de chaque minute utilise <code>TL_CONFIG</code> sur Vercel : ${esc(diff.join(', '))}.</p>
       <p>Pour que les positions ouvertes ici soient ensuite suivies et fermées automatiquement, active
       l'<b>arrière-plan 24h/24</b> ci-dessous (ou copie le nouveau <code>TL_CONFIG</code> dans Vercel, puis <b>Redeploy</b>).</p>`, 'warn') : '';

    if (!todo.length) {
      out.innerHTML = `${diffHtml}${outCard(`Aperçu · ${MODE_LABEL[mode]}`, actionsHtml(pc))}`;
      return;
    }
    out.innerHTML = `${diffHtml}${outCard(`Aperçu · ${MODE_LABEL[mode]} · ${todo.length} ordre(s)`, actionsHtml(pc))}`;
    await new Promise((r) => setTimeout(r, 50));

    // 2) confirmation explicite
    const lines = todo.map((a) => `• ${a.type === 'open' ? (a.dir > 0 ? 'ACHAT' : 'VENTE') : 'CLÔTURE'} ${a.epic}${a.size ? ` ${a.size}` : ''}`).join('\n');
    const head = mode === 'réel'
      ? `⚠️ COMPTE RÉEL Capital.com — argent réel.\n${todo.length} ordre(s) vont être envoyés :`
      : mode === 'démo' ? `Compte DÉMO Capital.com (argent virtuel).\n${todo.length} ordre(s) :` : `Simulation : aucun ordre ne sera envoyé.\n${todo.length} action(s) :`;
    if (!confirm(`${head}\n${lines}\n\nConfirmer ?`)) {
      out.insertAdjacentHTML('afterbegin', '<p class="hint">Lancement annulé : aucun ordre envoyé.</p>');
      return;
    }

    // 3) exécution
    const run = await serverCall('api/cron', { copy, execute: true });
    if (run.error) throw new Error(run.error);
    const rc = run.copy || {};
    const failed = (rc.actions || []).filter((a) => a.error).length;
    out.innerHTML = `${diffHtml}${outCard(`${MODE_LABEL[rc.mode] || ''} · exécuté le ${dt(run.at || Date.now())}${failed ? ` · ${failed} échec(s)` : ''}`,
      actionsHtml(rc), failed || rc.error ? 'bad' : 'good')}`;
    if (store.get('bgActive', false) && $('#bg-key').value.trim()) {
      try {
        await setupBg({ silent: true });
        out.insertAdjacentHTML('beforeend', outCard('Arrière-plan 24h/24 synchronisé', '<p>La tâche de chaque minute utilise maintenant ces réglages.</p>', 'good'));
      } catch (e) {
        out.insertAdjacentHTML('beforeend', outCard('Arrière-plan non synchronisé', `<p>${esc(e.message)}</p>`, 'bad'));
      }
    }
    if (rc.mode !== 'simulation' && !$('#cp-enabled').checked) {
      // le TL_CONFIG généré doit garder le suivi automatique actif
      $('#cp-enabled').checked = true;
      saveCopy();
    }
    toast(rc.mode === 'simulation' ? 'Simulation terminée' : 'Copy-trading lancé');
  } catch (e) {
    out.innerHTML = outCard('Lancement impossible', `<p>${esc(e.message)}</p>`, 'bad');
  }
}

// ---------------------------------------------------- copiabilité d'un leader

function simCosts() {
  return { ...DEFAULT_COSTS, ...store.get('simCosts', {}) };
}

function simOptions(leaderAccount, onlyMine = true) {
  const s = copySettings();
  const keys = Object.keys(s.markets);
  return {
    ...simCosts(),
    amountUsd: s.amountUsd || 100,
    sizing: s.sizing,
    maxMult: s.maxMult,
    leaderAccount,
    markets: onlyMine && keys.length ? new Set(keys) : null,
  };
}

// ---------------------------------------------------- journal de performance

function sparkline(points) {
  if (points.length < 2) return '';
  const w = 600;
  const h = 90;
  const vs = points.map((p) => p.v);
  const lo = Math.min(0, ...vs);
  const hi = Math.max(0, ...vs);
  const x = (i) => (i / (points.length - 1)) * w;
  const y = (v) => h - 6 - ((v - lo) / (hi - lo || 1)) * (h - 12);
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join('');
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="Résultat cumulé">
    <line x1="0" x2="${w}" y1="${y(0)}" y2="${y(0)}"/>
    <path class="area" d="${line}L${w},${y(0)}L0,${y(0)}Z"/><path class="line" d="${line}"/></svg>`;
}

async function loadJournal() {
  const out = $('#jr-out');
  const days = +$('#jr-days').value || 30;
  out.innerHTML = '<div class="skeleton"></div>';
  try {
    const j = await serverCall(`api/capital?action=journal&days=${days}`);
    if (j.error) throw new Error(j.error);
    $('#jr-env').textContent = j.env === 'live' ? 'compte RÉEL' : 'compte démo';
    const cur = j.currency ? ` ${j.currency}` : '';
    const money = (v) => `${v >= 0 ? '+' : ''}${num(v)}${cur}`;
    let html = `<div class="stats">
      <div><b class="${sgn(j.net)}">${money(j.net)}</b><span>Résultat net</span></div>
      <div><b class="${sgn(j.realized)}">${money(j.realized)}</b><span>Gains et pertes réalisés</span></div>
      <div><b class="neg">${money(j.costs)}</b><span>Frais de nuit et commissions</span></div>
      <div><b>${j.trades}</b><span>Trades clôturés</span></div>
      <div><b>${pct(j.winRate, 0)}</b><span>Gagnants</span></div>
      <div><b>${money(j.best)} / ${money(j.worst)}</b><span>Meilleur / pire trade</span></div>
    </div>${sparkline(j.curve)}`;

    // comparaison avec la copie théorique du leader sur la même période
    const s = copySettings();
    if (s.leaders.length) {
      try {
        // somme des copies théoriques de chaque leader (approximation si plusieurs leaders se recouvrent)
        const sims = [];
        for (const addr of s.leaders) {
          const [fills, state] = await Promise.all([hlFills(addr, Date.now() - days * 864e5), hlState(addr)]);
          sims.push(simulateCopy(fills, simOptions(state.accountValue, true)));
        }
        const sim = { pnl: sims.reduce((a, x) => a + x.pnl, 0), n: sims.reduce((a, x) => a + x.n, 0) };
        const gap = j.net - sim.pnl;
        html += outCard('Réel comparé à la copie théorique',
          `<p>Copie théorique ${s.leaders.length > 1 ? `de tes ${s.leaders.length} leaders (somme, approximative)` : 'du leader'} sur ${days} jours : <b class="${sgn(sim.pnl)}">${usd(sim.pnl)}</b> (${sim.n} trades, coûts estimés inclus).
           Ton résultat réel : <b class="${sgn(j.net)}">${money(j.net)}</b>.</p>
           <p class="muted">${Math.abs(gap) < Math.max(5, Math.abs(sim.pnl) * 0.2)
            ? 'Écart faible : le copy-trading suit bien le leader.'
            : gap < 0 ? 'Tu fais moins bien que la copie théorique : trades manqués (fraîcheur, positions max., marché fermé), stops déclenchés, ou coûts plus élevés. Lance le diagnostic.'
              : 'Tu fais mieux que la copie théorique : tes stops ou objectifs ont probablement limité des pertes.'}</p>`, gap < 0 ? 'warn' : 'good');
      } catch { /* comparaison facultative */ }
    }

    html += j.markets.length ? `<div class="table-wrap"><table><thead><tr><th>Marché</th><th class="num">Trades</th><th class="num">Gagnants</th>
      <th class="num">Réalisé</th><th class="num">Frais</th><th class="num">Net</th></tr></thead><tbody>
      ${j.markets.map((m) => `<tr><td><b>${esc(m.name)}</b></td><td class="num">${m.trades}</td><td class="num">${m.trades ? pct(m.wins / m.trades, 0) : '—'}</td>
        <td class="num ${sgn(m.pnl)}">${num(m.pnl)}</td><td class="num neg">${num(m.costs)}</td><td class="num ${sgn(m.net)}"><b>${num(m.net)}</b></td></tr>`).join('')}
      </tbody></table></div>
      <p class="hint">Un marché qui perd régulièrement : décoche-le dans « Marchés copiables ». Des frais de nuit élevés : ajoute un take-profit ou un stop pour raccourcir la durée des positions.</p>`
      : '<p class="muted">Aucune transaction réalisée sur la période.</p>';
    out.innerHTML = html;
  } catch (e) {
    out.innerHTML = outCard('Journal indisponible', `<p>${esc(e.message)}</p>`, 'bad');
  }
}

// ---------------------------------------------------- diagnostic

const fmtAgo = (t) => {
  const m = Math.round((Date.now() - t) / 60e3);
  if (m < 60) return `il y a ${m} min`;
  if (m < 48 * 60) return `il y a ${Math.round(m / 60)} h`;
  return `il y a ${Math.round(m / 1440)} j`;
};

async function diagnose() {
  const out = $('#cp-out');
  out.innerHTML = '<div class="skeleton"></div>';
  const items = []; // [niveau, texte, détail] ; niveau : ok | warn | bad
  const add = (lvl, text, detail = '') => items.push([lvl, text, detail]);
  const settings = copySettings();
  const render = () => {
    const ic = { ok: '✅', warn: '⚠️', bad: '❌' };
    const blocking = items.filter((i) => i[0] === 'bad');
    const head = blocking.length
      ? `${blocking.length} problème(s) bloquant(s) : corrige d'abord les lignes ❌.`
      : items.some((i) => i[0] === 'warn') ? 'Rien de bloquant, mais lis les lignes ⚠️.' : 'Tout est en ordre : les trades seront copiés dès que le leader ouvrira une position sur un marché associé.';
    out.innerHTML = outCard(`Diagnostic · ${dt(Date.now())}`,
      `<p><b>${esc(head)}</b></p><ul class="diag">${items.map(([l, t, d]) => `<li><span class="ic">${ic[l]}</span><span>${t}${d ? `<small>${d}</small>` : ''}</span></li>`).join('')}</ul>`,
      blocking.length ? 'bad' : items.some((i) => i[0] === 'warn') ? 'warn' : 'good');
  };

  // 1. réglages de la page
  if (!settings.leaders.length) { add('bad', 'Aucun portefeuille leader valide.', 'Ajoute au moins une adresse Hyperliquid (0x…) dans les réglages.'); render(); return; }
  add('ok', `${settings.leaders.length} leader(s) copié(s)${settings.minAgree > 1 ? `, accord minimum : ${settings.minAgree}` : ''}.`);
  const nMk = Object.keys(settings.markets).length;
  add(nMk ? 'ok' : 'bad', `${nMk} marché(s) associé(s).`, nMk ? '' : 'Utilise « Détecter tous les marchés compatibles » puis coche des marchés.');
  if (settings.dryRun) add('bad', 'Mode simulation coché : aucun ordre n\'est jamais envoyé.', 'Décoche « Mode simulation », puis clique à nouveau sur « Activer le fonctionnement 24h/24 ».');
  if (settings.amountUsd > settings.capUsd) add('bad', `Montant (${settings.amountUsd} $) au-dessus du plafond choisi (${settings.capUsd} $).`, 'Baisse le montant ou choisis un plafond plus haut.');

  // 2. serveur et Capital.com
  let status;
  try {
    status = await serverCall('api/capital');
  } catch (e) {
    add('bad', 'Serveur injoignable.', esc(e.message));
    render();
    return;
  }
  if (!status.configured) add('bad', 'Identifiants Capital.com absents sur Vercel.', 'Ajoute CAPITAL_API_KEY, CAPITAL_IDENTIFIER et CAPITAL_PASSWORD, puis Redeploy.');
  else if (status.error) add('bad', 'Connexion à Capital.com refusée.', `${esc(status.error)} — vérifie la clé API et le mot de passe personnalisé de la clé (pas celui du compte).`);
  else add('ok', `Connexion à Capital.com réussie (${status.env === 'live' ? 'compte RÉEL' : 'compte démo'}).`);
  if (status.env !== 'live') add('bad', 'CAPITAL_ENV n\'est pas « live » : les ordres partent sur le compte DÉMO, pas sur ton compte réel.', 'Vercel → Settings → Environment Variables → CAPITAL_ENV = live, puis Redeploy.');
  add(status.telegram ? 'ok' : 'warn', status.telegram ? 'Telegram configuré.' : 'Telegram non configuré : les trades peuvent être copiés sans que tu sois prévenu.',
    status.telegram ? '' : 'Ajoute TELEGRAM_BOT_TOKEN et TELEGRAM_CHAT_ID sur Vercel, puis Redeploy.');

  // 3. fonctionnement en arrière-plan
  if (!$('#bg-key').value.trim()) {
    add('bad', 'Arrière-plan 24h/24 non activé depuis cette page : rien ne tourne quand l\'application est fermée.', 'Carte « Arrière-plan 24h/24 » : colle ta clé API cron-job.org et clique sur « Activer ».');
  } else {
    try {
      const r = await bgCall('status');
      if (!r.job) add('bad', 'Aucune tâche cron-job.org : le serveur n\'est jamais appelé.', 'Clique sur « Activer le fonctionnement 24h/24 ».');
      else if (!r.job.enabled) add('bad', 'La tâche cron-job.org est en pause (ou a été désactivée après trop d\'échecs).', 'Clique sur « Activer le fonctionnement 24h/24 ».');
      else {
        const h = r.history || [];
        const last = h[0];
        if (!last) add('warn', 'Tâche active mais pas encore exécutée.', 'Patiente une minute puis relance le diagnostic.');
        else if (last.ok) add('ok', `Tâche active : ${h.filter((x) => x.ok).length}/${h.length} dernières exécutions réussies (dernière ${fmtAgo(last.at)}).`);
        else add('bad', `Les dernières exécutions échouent (HTTP ${last.httpStatus ?? '—'}).`, esc(histHint(last)));
      }
      if (store.get('bgActive', false) && bg.dirty) add('warn', 'Des réglages ont changé depuis l\'activation : la tâche utilise encore les anciens.', 'Clique sur « Activer le fonctionnement 24h/24 » pour les envoyer.');
      if (!$('#bg-copy').checked) add('bad', 'La case « Copy-trading automatique » de l\'arrière-plan est décochée.', 'Coche-la puis clique sur « Activer ».');
    } catch (e) {
      add('bad', 'Impossible de lire la tâche cron-job.org.', esc(e.message));
    }
  }

  // 4. activité des leaders
  try {
    const since = Date.now() - 7 * 864e5;
    const all = [];
    const idle = [];
    for (const addr of settings.leaders) {
      const f = await hlFills(addr, since).catch(() => []);
      if (!f.length) idle.push(leaderName(addr));
      if (!f.length) idleLeaders.add(addr.toLowerCase()); else idleLeaders.delete(addr.toLowerCase());
      all.push(...f.map((x) => ({ ...x, leader: addr })));
    }
    store.set('idleLeaders', [...idleLeaders]);
    renderCopyConfig();
    all.sort((x, y) => y.time - x.time);
    if (!all.length) add('bad', 'Aucun de tes leaders n\'a tradé depuis 7 jours : il n\'y a rien à copier.', 'Choisis des portefeuilles plus actifs dans le Podium.');
    else {
      add('ok', `Leaders actifs : ${all.length} exécutions sur 7 jours, dernière ${fmtAgo(all[0].time)} (${esc(leaderName(all[0].leader))}).`);
      if (idle.length) add('warn', `${idle.length} leader(s) sans aucun trade depuis 7 jours.`, `${esc(idle.slice(0, 8).join(', '))}. Pour les retirer : « Sélectionner les inactifs » puis « Supprimer la sélection » dans les réglages.`);
      const opens = all.filter((f) => /open|>/i.test(f.dir));
      const onMk = opens.filter((f) => settings.markets[f.coin]);
      if (opens.length && !onMk.length) {
        const coins = [...new Set(opens.map((f) => f.coin))].slice(0, 12);
        add('bad', 'Tes leaders ouvrent des positions uniquement sur des marchés que tu n\'as pas associés.', `Leurs actifs : ${esc(coins.join(', '))}. Ajoute ceux qui existent sur Capital.com (détection ou recherche).`);
      } else if (onMk.length) {
        add('ok', `${onMk.length} ouverture(s) sur tes marchés en 7 jours (dernière ${fmtAgo(onMk[0].time)}).`);
      }
    }
  } catch (e) {
    add('warn', 'Historique des leaders illisible.', esc(e.message));
  }

  // 5. passe à blanc avec les réglages actuels (aucun ordre envoyé)
  try {
    const pv = await serverCall('api/cron', { copy: { ...settings, enabled: true }, execute: false });
    const c = pv.copy || {};
    const perr = pv.error || c.error;
    if (perr && /\(429\)|trop lente/.test(perr)) {
      add('warn', 'Hyperliquid limite temporairement le débit du serveur.', `${esc(perr)} La tâche automatique réessaie à la minute suivante ; relance le diagnostic dans 1 à 2 minutes.`);
    } else if (perr) add('bad', 'Le serveur refuse la passe de copy-trading.', esc(perr));
    const d = c.diag;
    if (d?.leaderErrors?.length) add('warn', `${d.leaderErrors.length} leader(s) illisible(s) sur Hyperliquid pendant ce test.`, 'Pendant un passage où un leader est illisible, aucune position n\'est fermée par précaution.');
    if (d) {
      const lp = d.leaderPositions;
      if (!lp.length) add('warn', 'Le leader n\'a aucune position ouverte en ce moment.', 'Le copy-trading attend sa prochaine ouverture.');
      for (const p of lp.slice(0, 12)) {
        const side = p.dir > 0 ? 'LONG' : 'SHORT';
        const label = `${esc(p.coin)} ${side} · ${compact(p.value)}${settings.leaders.length > 1 && p.leader ? ` · ${esc(leaderName(p.leader))}` : ''}`;
        if (!p.epic) add('warn', `${label} : marché non associé, ignoré.`, (mk.matches.find((m) => m.coin === p.coin) ? `Disponible sur Capital.com (${esc(mk.matches.find((m) => m.coin === p.coin).epic)}) : coche-le dans « Marchés copiables ».` : 'Cherche-le dans « Ajouter un marché à la main ».'));
        else if (p.value < settings.minLeaderNotional) add('warn', `${label} : sous ton seuil « Position leader min. » (${settings.minLeaderNotional} $).`);
        else {
          const mine = d.mine.find((m) => m.epic === p.epic);
          const act = (c.actions || []).find((a) => a.epic === p.epic && a.type !== 'close');
          const lst = [p.slRatio && `SL ${((p.slRatio - 1) * 100).toFixed(1)} %`, p.tpRatio && `TP ${((p.tpRatio - 1) * 100).toFixed(1)} %`].filter(Boolean).join(' · ');
          if (mine && mine.dir === p.dir) add('ok', `${label} → déjà copié sur ${esc(p.epic)}.`, lst ? `TP/SL du leader : ${lst}.` : '');
          else if (act?.type === 'skip') add('warn', `${label} → non copié : ${esc(act.reason)}.`, /plus de/.test(act.reason) ? 'Normal : seules les positions récentes sont copiées. Pour rattraper les positions déjà ouvertes, utilise « Lancer le copy-trading » avec la case « Copier dès maintenant… » cochée.' : '');
          else if (act?.error) add('bad', `${label} → ordre impossible : ${esc(act.error)}.`, /minimum/.test(act.error) ? 'Augmente le montant par trade.' : /fermé|CLOSED/i.test(act.error) ? 'Marché fermé (horaires de bourse) : l\'ordre partira à la réouverture si la position est encore récente.' : '');
          else if (act?.type === 'open') add('ok', `${label} → serait copié maintenant (${esc(p.epic)}${act.size ? `, taille ${act.size}` : ''}).`);
        }
      }
      for (const a of (c.actions || []).filter((x) => x.type === 'skip' && /conservée/.test(x.reason || ''))) {
        add('warn', `Ta position ${esc(a.epic)} est conservée : aucun leader n'y est en position, mais aucune clôture récente.`, 'Elle se fermera par son TP/SL, ou ferme-la à la main sur Capital.com si tu ne veux plus la garder.');
      }
    }
  } catch (e) {
    add('bad', 'Passe à blanc impossible.', esc(e.message));
  }
  render();
}

// ---------------------------------------------------- arrière-plan 24h/24

const bg = { dirty: false };

/** Configuration complète envoyée au serveur : stockée dans la tâche cron-job.org. */
function bgConfig() {
  return {
    alerts: {
      minNotional: +$('#w-min').value || 0,
      wallets: $('#bg-alerts').checked ? watch.wallets.map(({ address, platform, label }) => ({ address, platform, label })) : [],
    },
    copy: { ...copySettings(), enabled: $('#bg-copy').checked },
    notify: notifySettings(),
  };
}

// ================================================================= CONNEXIONS ET TELEGRAM

/** Préférences des alertes Telegram du serveur (+ bot de secours si Vercel n'en a pas). */
function notifySettings() {
  const token = $('#w-tg-token').value.trim();
  const chat = $('#w-tg-chat').value.trim();
  return {
    leaders: $('#tg-leaders').checked,
    signals: $('#tg-signals').checked,
    closes: $('#tg-closes').checked,
    ...(token && chat ? { tg: { token, chat } } : {}),
  };
}

function openSettings() {
  const d = $('#settings');
  if (!d || d.open) return;
  if (typeof d.showModal === 'function') d.showModal(); else d.setAttribute('open', '');
}

/** Pastille « connexion » : les clés ne sont plus affichées dans les pages, seulement leur état. */
function updateConn() {
  const secret = $('#cp-secret').value.trim();
  const key = $('#bg-key').value.trim();
  const tg = $('#w-tg-token').value.trim() && $('#w-tg-chat').value.trim();
  const ok = Boolean(secret && key);
  const el = $('#conn-state');
  if (el) el.className = `conn-dot ${ok ? 'ok' : 'warn'}`;
  const txt = $('#conn-text');
  if (txt) txt.textContent = ok ? `Serveur connecté · clés enregistrées${tg ? ' · Telegram prêt' : ''}` : 'Clés du serveur manquantes : ouvre Connexions';
  const dot = $('#settings-dot');
  if (dot) dot.hidden = ok;
  const det = $('#conn-detail');
  if (det) det.innerHTML = [secret ? '✓ CRON_SECRET' : '✗ CRON_SECRET', key ? '✓ clé cron-job.org' : '✗ clé cron-job.org', $('#bg-bypass').value.trim() ? '✓ contournement Vercel' : '· contournement Vercel (facultatif)'].join(' &nbsp; ');
}

function initSettings() {
  const d = $('#settings');
  const n = store.get('notify', {});
  for (const k of ['leaders', 'signals', 'closes']) {
    const el = $(`#tg-${k}`);
    el.checked = n[k] !== false;
    el.addEventListener('change', () => {
      store.set('notify', { leaders: $('#tg-leaders').checked, signals: $('#tg-signals').checked, closes: $('#tg-closes').checked });
      if (typeof markBgDirty === 'function') markBgDirty();
    });
  }
  $('#settings-open').addEventListener('click', openSettings);
  document.addEventListener('click', (e) => { if (e.target.closest('[data-open-settings]')) openSettings(); });
  for (const id of ['#cp-secret', '#bg-key', '#bg-bypass', '#w-tg-token', '#w-tg-chat']) {
    $(id).addEventListener('input', updateConn);
    $(id).addEventListener('change', () => {
      store.set('cronSecret', $('#cp-secret').value.trim());
      store.set('bgKey', $('#bg-key').value.trim());
      store.set('bgBypass', $('#bg-bypass').value.trim());
      if (id.startsWith('#w-tg') && typeof markBgDirty === 'function') markBgDirty();
    });
  }
  // clic sur le fond : fermeture
  d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
  d.addEventListener('close', () => { updateConn(); if (typeof renderHome === 'function') renderHome(); });
  $('#tg-server-test').addEventListener('click', (e) => busy(e.target, async () => {
    const out = $('#tg-out');
    try {
      const j = await serverCall('api/scheduler', { action: 'telegram', notify: notifySettings() });
      out.textContent = j.sent ? `✓ Message envoyé par le serveur (bot ${j.source === 'vercel' ? 'des variables Vercel' : 'de ces réglages'}). Vérifie Telegram.` : `✗ ${j.error || 'Telegram non configuré'}`;
      out.className = `hint ${j.sent ? 'ok-text' : 'err'}`;
    } catch (err) { out.textContent = `✗ ${err.message}`; out.className = 'hint err'; }
  }));
  updateConn();
}

async function bgCall(action, extra = {}) {
  const secret = $('#cp-secret').value.trim();
  const key = $('#bg-key').value.trim();
  if (!secret) { openSettings(); throw new Error('Ajoute ton CRON_SECRET dans Connexions ⚙ (en haut à droite).'); }
  if (!key) { openSettings(); throw new Error('Ajoute ta clé API cron-job.org dans Connexions ⚙ (cron-job.org → Settings → API).'); }
  store.set('cronSecret', secret);
  store.set('bgKey', key);
  const r = await fetch('api/scheduler', {
    method: 'POST',
    headers: { Authorization: `Bearer ${secret}`, 'x-cronjob-key': key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, ...extra }),
  });
  let j;
  try { j = await r.json(); } catch { throw new Error(r.status === 404 ? 'Fonction serveur introuvable : l\'application doit être déployée sur Vercel.' : `Réponse invalide (${r.status}).`); }
  if (!r.ok) throw new Error(j.error || `Serveur ${r.status}`);
  return j;
}

function setBgState(text, tone = '') {
  const p = $('#bg-state');
  p.textContent = text;
  p.className = `pill ${tone}`;
}

function bgWarnings(r) {
  const w = [];
  if (r.mode === 'simulation') w.push('Le copy-trading est en <b>simulation</b> : aucun ordre ne sera passé. Décoche « Mode simulation » dans les réglages, puis clique à nouveau sur « Activer ».');
  if ((r.mode === 'démo' || r.mode === 'réel') && r.env !== 'live') w.push('Les ordres partiront sur le compte <b>DÉMO</b>. Pour le compte réel : Vercel → Settings → Environment Variables → <code>CAPITAL_ENV</code> = <code>live</code>, puis <b>Redeploy</b>.');
  if (!r.telegram) w.push('Telegram n\'est pas configuré : ajoute ton bot dans <b>Connexions ⚙</b> (en haut à droite), puis clique à nouveau sur « Activer » pour être prévenu des leaders et des signaux copiés.');
  if (r.mode === 'désactivé' && !r.wallets) w.push('Ni copy-trading ni portefeuille surveillé : la tâche ne fera rien.');
  return w;
}

async function setupBg({ silent = false } = {}) {
  const out = $('#bg-out');
  const cfg = bgConfig();
  if (cfg.copy.enabled) {
    if (!cfg.copy.leaders.length && !cfg.copy.auto?.enabled) throw new Error('Ajoute au moins un portefeuille leader dans les réglages.');
    if (!Object.keys(cfg.copy.markets).length) throw new Error('Ajoute au moins un marché copié.');
    if (cfg.copy.amountUsd > cfg.copy.capUsd) throw new Error(`${cfg.copy.amountUsd} $ par trade dépasse le plafond choisi de ${cfg.copy.capUsd} $.`);
  }
  if (!silent && cfg.copy.enabled && !cfg.copy.dryRun && !confirm(
    `Le serveur va copier AUTOMATIQUEMENT, chaque minute, les trades de tes leaders sur ton compte Capital.com `
    + `(compte RÉEL si CAPITAL_ENV=live sur Vercel), ${cfg.copy.leaders.length} leader(s), ${cfg.copy.amountUsd} $ par trade (plafond ${cfg.copy.capUsd} $), ${cfg.copy.maxPositions} position(s) max., `
    + `${Object.keys(cfg.copy.markets).length} marché(s), même téléphone éteint.\n\nActiver ?`)) return null;
  if (!silent) out.innerHTML = '<div class="skeleton"></div>';
  const r = await bgCall('setup', { config: cfg, bypass: $('#bg-bypass').value.trim() });
  bg.dirty = false;
  store.set('bgDirty', false);
  store.set('bgActive', true);
  const modeTxt = { simulation: 'simulation', 'démo': 'compte démo', 'réel': r.env === 'live' ? 'compte RÉEL' : 'compte démo', 'désactivé': 'désactivé' }[r.mode] || r.mode;
  setBgState(`Actif · ${modeTxt}`, r.mode === 'réel' && r.env === 'live' ? 'live' : 'ok');
  const warns = bgWarnings(r);
  const html = outCard(`✅ ${r.created ? 'Tâche créée' : 'Tâche mise à jour'} : exécution chaque minute`,
    `<div class="pills"><span class="pill ${r.mode === 'réel' && r.env === 'live' ? 'live' : 'ok'}">Copy-trading : ${esc(modeTxt)}</span>
      <span class="pill">${r.markets} marché(s)</span><span class="pill">${r.wallets} portefeuille(s) surveillé(s)</span>
      <span class="pill ${r.telegram ? 'ok' : 'off'}">${r.telegram ? 'Telegram configuré' : 'Telegram absent'}</span></div>
     <p class="muted">Appelle <code>${esc(r.url)}</code> ${r.passes > 1 ? `avec ${r.passes} vérifications par minute` : 'chaque minute'}. Clique sur « Vérifier les exécutions » dans 1 à 2 minutes.</p>
     ${r.watchdog ? '<p>🛡 Gardien actif : si cron-job.org désactive la tâche après des échecs, elle est réactivée dans l\'heure, sans ouvrir l\'application. Fermer l\'application ou éteindre le téléphone n\'arrête rien.</p>' : ''}
     ${r.pausedDuplicates?.length ? `<p>⏸ ${r.pausedDuplicates.length} autre(s) tâche(s) qui appelai(en)t aussi le serveur avec d'autres réglages mise(s) en pause : ${r.pausedDuplicates.map(esc).join(', ')}.</p>` : ''}`, 'good')
    + (warns.length ? outCard('À vérifier', warns.map((x) => `<p>${x}</p>`).join(''), 'warn') : '');
  out.innerHTML = html;
  if (!silent) setTimeout(() => { if (!document.hidden) checkBg().catch(() => {}); }, 90e3);
  return r;
}

function histHint(h) {
  if (h.ok) return '';
  if (h.httpStatus === 302 || h.httpStatus === 307) return 'protection Vercel : renseigne la clé de contournement puis réactive';
  if (h.httpStatus === 401) return 'CRON_SECRET différent entre Vercel et la tâche : réactive après Redeploy';
  if (h.httpStatus === 500) return 'erreur serveur (voir Telegram ou les logs Vercel)';
  if (!h.httpStatus) return 'pas de réponse en 30 s (délai cron-job.org dépassé) : passe trop longue';
  return h.text || 'échec';
}

async function checkBg() {
  const out = $('#bg-out');
  out.innerHTML = '<div class="skeleton"></div>';
  const r = await bgCall('status');
  if (!r.job) {
    setBgState('inactif', 'off');
    out.innerHTML = outCard('Aucune tâche', '<p>Le fonctionnement 24h/24 n\'est pas activé. Clique sur « Activer le fonctionnement 24h/24 ».</p>');
    return;
  }
  const hist = r.history || [];
  const okCount = hist.filter((h) => h.ok).length;
  const lastOk = hist[0]?.ok;
  setBgState(r.job.enabled ? (lastOk === false ? 'Actif · en erreur' : 'Actif') : 'En pause', r.job.enabled ? (lastOk === false ? 'warn' : 'ok') : 'off');
  const off = !r.job.enabled && store.get('bgActive', false)
    ? outCard('⛔ La tâche a été désactivée', '<p>Tu ne l\'as pas mise en pause depuis l\'application : cron-job.org désactive une tâche après une série d\'échecs. Aucun trade n\'est copié tant qu\'elle est désactivée. Clique sur « Activer le fonctionnement 24h/24 ».</p>', 'bad')
    : '';
  out.innerHTML = off + runReport(r.report) + outCard(`Tâche ${r.job.enabled ? 'active' : 'en pause'} · ${okCount}/${hist.length} exécutions réussies`,
    `<div class="hist">${hist.map((h) => `<div class="row-kv"><span>${dt(h.at)}</span>
      <b class="${h.ok ? 'pos' : 'neg'}">${h.ok ? 'OK' : 'ÉCHEC'} · HTTP ${h.httpStatus ?? '—'}</b>
      <span class="muted">${esc(histHint(h) || `${h.duration ?? '—'} ms`)}</span></div>`).join('') || '<p class="muted">Pas encore d\'exécution : patiente une minute.</p>'}</div>
     ${r.duplicates?.length ? `<p class="neg">⚠️ ${r.duplicates.length} autre(s) tâche(s) active(s) appelle(nt) aussi le serveur (${r.duplicates.map(esc).join(', ')}) : leurs réglages peuvent fermer tes positions. Clique sur « Activer le fonctionnement 24h/24 » pour les mettre en pause.</p>` : ''}
     <p class="muted">Serveur : ${r.env === 'live' ? 'compte RÉEL' : 'compte démo'}${r.capital ? '' : ' · identifiants Capital.com absents'}${r.telegram ? '' : ' · Telegram absent'}.</p>`,
    lastOk === false ? 'bad' : 'good');
}

/** Ce que le serveur a réellement fait au dernier passage automatique. */
function runReport(rep) {
  if (!rep) return '';
  if (rep.raw) return outCard('Dernier passage du serveur', `<p class="muted">${esc(rep.raw)}</p>`);
  const when = rep.at ? dt(rep.at) : '';
  const p = [];
  if (rep.error) p.push(`<p class="neg">⚠️ ${esc(rep.error)}</p>`);
  if (rep.status === 'désactivé') p.push('<p class="neg">Le copy-trading est <b>désactivé</b> dans la tâche : coche « Copy-trading automatique sur Capital.com », puis réactive.</p>');
  if (rep.mode === 'simulation') p.push('<p class="neg">La tâche tourne en <b>simulation</b> : aucun ordre n\'est envoyé. Décoche « Mode simulation », puis réactive.</p>');
  if (rep.mode === 'démo') p.push('<p class="neg">Les ordres partent sur le compte <b>DÉMO</b> : mets <code>CAPITAL_ENV</code> = <code>live</code> sur Vercel, puis Redeploy.</p>');
  if (rep.leaders) {
    p.push(`<div class="pills"><span class="pill ${rep.mode === 'réel' ? 'live' : ''}">${esc(rep.mode || '—')}</span>
      <span class="pill ${rep.leaderErrors?.length ? 'warn' : 'ok'}">Leaders lisibles : ${esc(rep.leaders)}</span>
      <span class="pill">${rep.leaderPositions} position(s) leaders · ${rep.mapped} sur tes marchés · ${rep.fresh} récente(s)</span>
      <span class="pill">${rep.mine} position(s) chez toi</span>
      <span class="pill ${rep.opened ? 'ok' : ''}">${rep.opened} ouverte(s)</span><span class="pill">${rep.closed} fermée(s)</span>
      ${rep.stops ? `<span class="pill">${rep.stops} TP/SL alignés</span>` : ''}
      <span class="pill">${rep.passes} vérification(s) · ${esc((rep.ms || []).map((x) => `${Math.round(x / 1000)} s`).join(', '))}</span></div>`);
  }
  for (const e of rep.leaderErrors || []) p.push(`<p class="neg">Hyperliquid : ${esc(e)}</p>`);
  for (const f of rep.failed || []) p.push(`<p class="neg">Ordre refusé : ${esc(f)}</p>`);
  if ((rep.failed || []).some((f) => /guaranteed/i.test(f))) p.push('<p class="muted">Ton compte Capital.com exige un <b>stop garanti</b> : le serveur en pose un automatiquement (stop du leader, sinon ton stop-loss %, sinon 10 %). Pour l\'éviter, désactive « Stop garanti » dans les paramètres de ton compte Capital.com.</p>');
  if (rep.timing) p.push(`<p class="muted">Durée : lecture Hyperliquid ${Math.round(rep.timing.hyperliquid / 100) / 10} s · total ${Math.round(rep.timing.total / 100) / 10} s.</p>`);
  for (const k of rep.skips || []) p.push(`<p>⏭ ${k.n}× ${esc(k.reason)}${k.epics?.length ? ` <span class="muted">(${k.epics.map(esc).join(', ')})</span>` : ''}</p>`);
  if (rep.leaders && !rep.opened && !rep.failed?.length && !rep.fresh && !rep.mapped) p.push('<p class="muted">Aucun leader n\'a de position sur tes marchés copiés : coche plus de marchés dans « Marchés copiables ».</p>');
  else if (rep.leaders && !rep.opened && !rep.failed?.length && !rep.fresh) p.push('<p class="muted">Les leaders n\'ont rien ouvert de récent : seules les nouvelles positions sont copiées. Pour prendre leurs positions déjà ouvertes, coche « Rejoindre aussi les positions déjà ouvertes du leader » puis réactive.</p>');
  return outCard(`Dernier passage du serveur${when ? ` · ${when}` : ''}`, p.join('') || '<p class="muted">Rien à signaler.</p>', rep.error || rep.failed?.length ? 'bad' : '');
}

async function pauseBg() {
  if (!confirm('Mettre en pause le fonctionnement 24h/24 ? Plus aucune alerte ni copie de trade tant qu\'il n\'est pas réactivé. Les positions déjà ouvertes restent ouvertes.')) return;
  await bgCall('pause');
  store.set('bgActive', false);
  setBgState('En pause', 'off');
  $('#bg-out').innerHTML = outCard('En pause', '<p>La tâche est désactivée. Clique sur « Activer » pour la relancer.</p>');
}

/** Un réglage a changé : il faut le renvoyer à la tâche. */
function markBgDirty() {
  if (!store.get('bgActive', false) || bg.dirty || bg.restoring) return;
  bg.dirty = true;
  store.set('bgDirty', true);
  setBgState('Réglages à envoyer', 'warn');
}

const guard = (fn) => async () => {
  try { await fn(); } catch (e) { $('#bg-out').innerHTML = outCard('Erreur', `<p>${esc(e.message)}</p>`, 'bad'); }
};

function initBg() {
  $('#bg-key').value = store.get('bgKey', '');
  $('#bg-bypass').value = store.get('bgBypass', '');
  $('#bg-bypass').addEventListener('change', (e) => store.set('bgBypass', e.target.value.trim()));
  for (const id of ['#bg-alerts', '#bg-copy']) {
    $(id).checked = store.get(id, true);
    $(id).addEventListener('change', (e) => { store.set(id, e.target.checked); markBgDirty(); });
  }
  $('#bg-setup').addEventListener('click', (e) => busy(e.target, guard(() => setupBg())));
  $('#bg-check').addEventListener('click', (e) => busy(e.target, guard(checkBg)));
  $('#bg-pause').addEventListener('click', (e) => busy(e.target, guard(pauseBg)));
  if (store.get('bgActive', false)) setBgState('Actif (non vérifié)', 'ok');
  bg.dirty = store.get('bgDirty', false);
  // demande au navigateur de ne pas effacer les réglages (iOS vide sinon le stockage des sites)
  try { navigator.storage?.persist?.(); } catch { /* non pris en charge */ }
  syncFromServer().catch(() => {});
  document.addEventListener('visibilitychange', () => { if (!document.hidden) syncFromServer().catch(() => {}); });
}

/**
 * À l'ouverture de l'application : la tâche cron-job.org est la référence. On reprend ses
 * réglages dans le formulaire (jamais l'inverse : rouvrir l'app ne modifie jamais la tâche),
 * et on la réactive si cron-job.org l'a désactivée après des échecs.
 */
async function syncFromServer() {
  if (!$('#cp-secret').value.trim() || !$('#bg-key').value.trim()) return;
  const last = store.get('bgSyncAt', 0);
  if (Date.now() - last < 10 * 60e3) return; // l'API cron-job.org est limitée en nombre d'appels
  store.set('bgSyncAt', Date.now());
  const r = await bgCall('config', { resume: store.get('bgActive', false) });
  if (!r.jobId) {
    if (store.get('bgActive', false)) setBgState('Tâche introuvable : réactive', 'warn');
    return;
  }
  if (!r.enabled) {
    setBgState('En pause', 'off');
    store.set('bgActive', false);
    return;
  }
  store.set('bgActive', true);
  if (r.config?.copy && !bg.dirty) {
    bg.restoring = true;
    try {
      applyCopySettings(r.config.copy);
      $('#bg-copy').checked = r.config.copy.enabled !== false;
      store.set('#bg-copy', $('#bg-copy').checked);
      saveCopy();
      // portefeuilles surveillés effacés du téléphone : on reprend ceux de la tâche
      if (!watch.wallets.length && r.config.alerts?.wallets?.length) {
        watch.wallets = r.config.alerts.wallets;
        store.set('wallets', watch.wallets);
        renderWatchlist();
      }
      renderCap(); syncSizingUI(); renderMode(); renderMatches(); renderCopyConfig();
    } finally { bg.restoring = false; }
  }
  const modeTxt = { simulation: 'simulation', 'démo': 'compte démo', 'réel': r.env === 'live' ? 'compte RÉEL' : 'compte démo', 'désactivé': 'copy-trading désactivé' }[r.mode] || r.mode;
  setBgState(`${r.resumed ? 'Réactivé' : 'Actif'} · ${modeTxt}${bg.dirty ? ' · réglages à envoyer' : ''}`, bg.dirty ? 'warn' : r.mode === 'réel' && r.env === 'live' ? 'live' : 'ok');
  if (r.resumed) toast('Fonctionnement 24h/24 réactivé (cron-job.org l\'avait désactivé)');
}

// ---------------------------------------------------- marchés compatibles

const mk = { matches: store.get('cpMatches', []) };

function setMarketsText(markets) {
  $('#cp-markets').value = Object.entries(markets).map(([k, v]) => `${k}=${v}`).join('\n');
  saveCopy();
}

function renderMatches() {
  const list = $('#cp-mk-list');
  const has = mk.matches.length > 0;
  for (const id of ['#cp-all', '#cp-none', '#cp-filter']) $(id).hidden = !has;
  if (!has) { list.innerHTML = ''; $('#cp-mk-count').textContent = ''; return; }
  const cur = parseMarkets($('#cp-markets').value);
  const q = $('#cp-filter').value.trim().toLowerCase();
  const rows = mk.matches.filter((m) => !q || `${m.coin} ${m.epic} ${m.name}`.toLowerCase().includes(q));
  list.innerHTML = rows.map((m) => `<label class="mk-row"><input type="checkbox" data-coin="${esc(m.coin)}" data-epic="${esc(m.epic)}" ${cur[m.coin] ? 'checked' : ''}>
    <code>${esc(m.coin)}</code><span class="arrow">→</span><code>${esc(m.epic)}</code><span class="muted mk-name">${esc(m.name)}${m.type ? ` · ${esc(m.type)}` : ''}</span></label>`).join('');
  $('#cp-mk-count').textContent = `${Object.keys(cur).length} sélectionné(s) / ${mk.matches.length} compatibles`;
  for (const el of list.querySelectorAll('input')) {
    el.addEventListener('change', () => {
      const m = parseMarkets($('#cp-markets').value);
      if (el.checked) m[el.dataset.coin] = el.dataset.epic; else delete m[el.dataset.coin];
      setMarketsText(m);
      renderMatches();
    });
  }
}

async function detectMarkets() {
  const st = '#cp-detect-status';
  setStatus(st, 'Liste des perps Hyperliquid…');
  try {
    const { perps } = await serverCall('api/capital?action=perps');
    const coins = perps.map((p) => p.coin);
    const vol = new Map(perps.map((p) => [p.coin, p.volume]));
    const found = [];
    let partial = false;
    for (let i = 0; i < coins.length; i += 40) {
      setStatus(st, `Vérification sur Capital.com… ${Math.min(i + 40, coins.length)} / ${coins.length} actifs · ${found.length} compatibles`);
      const r = await serverCall(`api/capital?action=markets&coins=${encodeURIComponent(coins.slice(i, i + 40).join(','))}`);
      if (r.error) throw new Error(r.error);
      found.push(...r.matches);
      partial ||= r.partial;
    }
    found.sort((a, b) => (vol.get(b.coin) || 0) - (vol.get(a.coin) || 0));
    mk.matches = found;
    store.set('cpMatches', found);
    setStatus(st, `${found.length} marchés compatibles sur ${coins.length} perps Hyperliquid${partial ? ' (vérification partielle : relance pour compléter)' : ''}. Coche ceux à copier.`);
    renderMatches();
  } catch (e) {
    setStatus(st, e.message, true);
  }
}

async function searchMarkets() {
  const q = $('#cp-search').value.trim();
  const box = $('#cp-search-out');
  if (q.length < 2) return;
  box.innerHTML = '<div class="skeleton"></div>';
  try {
    const { results, error } = await serverCall(`api/capital?action=search&q=${encodeURIComponent(q)}`);
    if (error) throw new Error(error);
    box.innerHTML = results.length ? results.map((m, i) => `<div class="mk-row">
      <input class="mk-coin" data-i="${i}" value="${esc(m.epic.replace(/USD$/, ''))}" aria-label="Actif Hyperliquid" autocapitalize="off" spellcheck="false">
      <span class="arrow">→</span><code>${esc(m.epic)}</code><span class="muted mk-name">${esc(m.name)}${m.type ? ` · ${esc(m.type)}` : ''}</span>
      <button class="mini" data-add="${i}">Ajouter</button></div>`).join('')
      : '<p class="muted">Aucun marché trouvé.</p>';
    for (const b of box.querySelectorAll('[data-add]')) {
      b.addEventListener('click', () => {
        const coin = box.querySelector(`.mk-coin[data-i="${b.dataset.add}"]`).value.trim();
        if (!/^[A-Za-z0-9:_.-]{1,40}$/.test(coin)) { toast('Nom d\'actif Hyperliquid invalide'); return; }
        const m = parseMarkets($('#cp-markets').value);
        m[coin] = results[+b.dataset.add].epic;
        setMarketsText(m);
        renderMatches();
        toast(`${coin} → ${results[+b.dataset.add].epic} ajouté`);
      });
    }
    box.insertAdjacentHTML('afterbegin', '<p class="hint">À gauche, le nom exact de l\'actif sur Hyperliquid (ex. BTC, kPEPE, xyz:TSLA).</p>');
  } catch (e) {
    box.innerHTML = `<p class="status err">${esc(e.message)}</p>`;
  }
}

/** Remplit le formulaire du copy-trading avec des réglages (locaux ou ceux de la tâche). */
function applyCopySettings(saved) {
  $('#cp-enabled').checked = !!saved.enabled;
  $('#cp-dry').checked = saved.dryRun !== false;
  $('#cp-leaders').value = (saved.leaders?.length ? saved.leaders : [saved.leader].filter(Boolean)).join('\n');
  if (saved.minAgree) $('#cp-minagree').value = saved.minAgree;
  if (saved.markets && Object.keys(saved.markets).length) {
    $('#cp-markets').value = Object.entries(saved.markets).map(([k, v]) => `${k}=${v}`).join('\n');
  }
  for (const [id, k] of [['cp-amount', 'amountUsd'], ['cp-max', 'maxPositions'], ['cp-fresh', 'freshMinutes'], ['cp-minlead', 'minLeaderNotional']]) {
    if (saved[k] !== undefined) $(`#${id}`).value = saved[k];
  }
  $('#cp-join').checked = !!saved.joinExisting;
  if (saved.sizing) $('#cp-sizing').value = saved.sizing;
  if (saved.breakevenPips !== undefined) $('#cp-be').value = saved.breakevenPips;
  for (const [id, k] of [['cp-maxmult', 'maxMult'], ['cp-sl', 'slPct'], ['cp-tp', 'tpPct']]) if (saved[k] !== undefined) $(`#${id}`).value = saved[k];
  $('#cp-trailing').checked = !!saved.trailing;
  if (saved.stopsMode) $('#cp-stops').value = saved.stopsMode;
  if (saved.passes) $('#cp-passes').value = String(saved.passes);
  if (CAPS.includes(+saved.capUsd)) cap.value = +saved.capUsd;
  // pilote automatique : activé par défaut ; l'état (trader choisi) vient du serveur
  $('#cp-auto').checked = saved.auto ? saved.auto.enabled !== false : true;
  if (saved.auto?.minAccount !== undefined) $('#cp-auto-min').value = saved.auto.minAccount;
  if (saved.auto?.strategy) $('#cp-auto-strat').value = saved.auto.strategy;
  if (saved.auto?.count) $('#cp-auto-count').value = String(saved.auto.count);
  if (saved.auto?.inactiveH) $('#cp-auto-idle').value = saved.auto.inactiveH;
  if (!saved.auto?.strategy) {
    // réglages d'avant la stratégie « pro » : réglages recommandés (à envoyer avec « Activer le fonctionnement 24h/24 »)
    $('#cp-auto-strat').value = 'pro';
    $('#cp-auto-min').value = 100000;
    $('#cp-auto-idle').value = 24;
    $('#cp-sizing').value = 'proportional';
    $('#cp-stops').value = 'leader';
    $('#cp-be').value = 30;
  }
  if (typeof syncSizingUI === 'function') syncSizingUI();
  if (saved.auto && (saved.auto.leader || saved.auto.history?.length)) store.set('autoState', pickAutoState(saved.auto));
  if (typeof renderAuto === 'function') renderAuto();
}

function initCopy() {
  const saved = store.get('copy', null);
  if (saved) applyCopySettings(saved);
  $('#cp-secret').value = store.get('cronSecret', '');
  initCap();
  for (const id of CP_FIELDS) for (const ev of ['input', 'change']) $(`#${id}`).addEventListener(ev, saveCopy);
  initAutoPilot();
  $('#cp-dry').addEventListener('change', (e) => {
    if (!e.target.checked && !confirm('Désactiver la simulation : le serveur enverra de vrais ordres sur Capital.com (compte démo, ou réel si CAPITAL_ENV=live). Continuer ?')) {
      e.target.checked = true;
    }
    saveCopy();
  });
  $('#cp-copy').addEventListener('click', async () => {
    renderCopyConfig();
    try { await navigator.clipboard.writeText($('#cp-config').value); toast('TL_CONFIG copié'); } catch { $('#cp-config').select(); toast('Sélectionné : copie-le manuellement'); }
  });
  $('#cp-gen').addEventListener('click', async () => {
    const bytes = crypto.getRandomValues(new Uint8Array(24));
    const key = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
    $('#cp-secret').value = key;
    store.set('cronSecret', key);
    try { await navigator.clipboard.writeText(key); toast('Clé générée et copiée : colle-la dans CRON_SECRET'); } catch { toast('Clé générée dans le champ « Vérifier »'); }
  });
  $('#cp-status').addEventListener('click', (e) => busy(e.target, checkStatus));
  for (const id of ['cp-sizing', 'cp-maxmult', 'cp-sl', 'cp-tp', 'cp-trailing', 'cp-amount', 'cp-stops', 'cp-be']) $(`#${id}`).addEventListener('input', syncSizingUI);
  for (const id of ['cp-stops', 'cp-passes']) $(`#${id}`).addEventListener('change', () => { saveCopy(); syncSizingUI(); });
  $('#cp-sizing').addEventListener('change', () => { syncSizingUI(); saveCopy(); });
  $('#cp-trailing').addEventListener('change', saveCopy);
  syncSizingUI();
  $('#jr-load').addEventListener('click', (e) => busy(e.target, loadJournal));
  $('#cp-add-all').addEventListener('click', () => {
    const all = [...parseLeaders($('#cp-leaders').value), ...watch.wallets.filter((w) => w.platform !== 'polymarket').map((w) => w.address)];
    const list = parseLeaders(all.join('\n'));
    setLeaders(list);
    toast(`${list.length} leader(s) dans la liste${all.length > 20 ? ' (20 au maximum)' : ''}`);
  });
  $('#cp-clear-leaders').addEventListener('click', () => { if (confirm('Vider la liste des leaders ?')) setLeaders([]); });
  $('#cp-sel-all').addEventListener('change', (e) => {
    leaderSel.clear();
    if (e.target.checked) for (const a of parseLeaders($('#cp-leaders').value)) leaderSel.add(a.toLowerCase());
    renderLeaderList(parseLeaders($('#cp-leaders').value));
  });
  $('#cp-sel-idle').addEventListener('click', () => {
    for (const a of parseLeaders($('#cp-leaders').value)) if (idleLeaders.has(a.toLowerCase())) leaderSel.add(a.toLowerCase());
    renderLeaderList(parseLeaders($('#cp-leaders').value));
  });
  $('#cp-del-sel').addEventListener('click', () => {
    const sel = parseLeaders($('#cp-leaders').value).filter((a) => leaderSel.has(a.toLowerCase()));
    deleteLeaders(sel).catch((e) => toast(e.message));
  });
  $('#cp-launch').addEventListener('click', (e) => busy(e.target, launchCopy));
  $('#cp-diag').addEventListener('click', (e) => busy(e.target, diagnose));
  $('#cp-detect').addEventListener('click', (e) => busy(e.target, detectMarkets));
  $('#cp-all').addEventListener('click', () => {
    const m = parseMarkets($('#cp-markets').value);
    for (const x of mk.matches) m[x.coin] = x.epic;
    setMarketsText(m); renderMatches();
  });
  $('#cp-none').addEventListener('click', () => {
    const m = parseMarkets($('#cp-markets').value);
    for (const x of mk.matches) delete m[x.coin];
    setMarketsText(m); renderMatches();
  });
  $('#cp-filter').addEventListener('input', renderMatches);
  $('#cp-markets').addEventListener('change', renderMatches);
  $('#cp-search-go').addEventListener('click', (e) => busy(e.target, searchMarkets));
  $('#cp-search').addEventListener('keydown', (e) => { if (e.key === 'Enter') busy($('#cp-search-go'), searchMarkets); });
  $('#cp-dry').addEventListener('change', () => renderMode());
  renderCopyConfig();
  renderMatches();
  renderMode();
  initBg();
}

// ================================================================= animations

/** Les chiffres clés défilent jusqu'à leur valeur. */
function countUp(root) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  for (const el of root.querySelectorAll('.kpi .v')) {
    const final = el.textContent;
    const m = final.match(/-?[\d\s\u202f.,]+/);
    if (!m) continue;
    const target = parseFloat(m[0].replace(/[\s\u202f]/g, '').replace(',', '.'));
    if (!Number.isFinite(target)) continue;
    const decimals = (m[0].split(/[.,]/)[1] || '').length;
    const t0 = performance.now();
    const step = (now) => {
      const k = Math.min(1, (now - t0) / 700);
      const v = target * (1 - (1 - k) ** 3);
      el.textContent = final.replace(m[0], v.toLocaleString('fr-FR', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }));
      if (k < 1) requestAnimationFrame(step); else el.textContent = final;
    };
    requestAnimationFrame(step);
  }
}

// ================================================================= démarrage


// ================================================== pilote automatique

/** Champs d'état du pilote renvoyés par le serveur (trader choisi, historique). */
function pickAutoState(a = {}) {
  const k = ['leader', 'name', 'since', 'day', 'week', 'reason', 'prevLeader', 'changedAt', 'pnlDay', 'roiDay', 'roiMonth', 'roiWeek', 'accountValue', 'team', 'history'];
  return Object.fromEntries(k.filter((x) => a[x] !== undefined).map((x) => [x, a[x]]));
}

function autoSettings() {
  const st = store.get('autoState', {});
  return {
    ...st,
    enabled: $('#cp-auto').checked,
    strategy: $('#cp-auto-strat').value,
    count: +$('#cp-auto-count').value === 3 ? 3 : 1,
    inactiveH: Math.min(72, Math.max(1, +$('#cp-auto-idle').value || 24)),
    minAccount: Math.max(0, +$('#cp-auto-min').value || 0),
  };
}

const ago = (t) => {
  const m = Math.round((Date.now() - t) / 60e3);
  if (m < 1) return 'à l\'instant';
  if (m < 60) return `il y a ${m} min`;
  const h = Math.floor(m / 60);
  return h < 24 ? `il y a ${h} h ${String(m % 60).padStart(2, '0')}` : `le ${dt(t)}`;
};

const AUTO_RULES = {
  pro: (h, n) => [
    'Classement sur 30 jours : 60 % ROI 30 j + 25 % ROI 7 j + 15 % ROI depuis le début',
    'ROI positif sur 7 jours, 30 jours et depuis le début ; ROI 30 j entre +10 % et +150 % (au-delà : levier excessif)',
    'Nouvelle sélection chaque semaine ; le trader en place est gardé si personne ne fait 20 % de mieux',
    `Remplacé aussitôt si son ROI 7 jours devient négatif ou s'il ne trade plus pendant ${h} h ; jamais de scalpeur`,
    n === 3 ? '3 traders copiés : une position n\'est ouverte que si 2 d\'entre eux sont dans le même sens' : 'Toutes ses positions sont copiées, y compris celles déjà ouvertes',
  ],
  day: (h, n) => [
    'Le trader qui a le plus gagné sur les dernières 24 h ; nouvelle recherche chaque jour (heure de Paris)',
    'Nouvelle recherche après chaque trade perdant du trader copié (il peut être choisi à nouveau)',
    `Jamais un trader inactif depuis plus de ${h} h ; le trader copié inactif plus de ${h} h est retiré`,
    n === 3 ? '3 traders copiés : une position n\'est ouverte que si 2 d\'entre eux sont dans le même sens' : 'Toutes ses positions sont copiées, y compris celles déjà ouvertes',
  ],
};

function renderAuto() {
  const on = $('#cp-auto').checked;
  const st = store.get('autoState', {});
  const strat = $('#cp-auto-strat').value;
  $('#auto-rules').innerHTML = AUTO_RULES[strat](+$('#cp-auto-idle').value || 24, +$('#cp-auto-count').value)
    .map((t, i) => `<li><span>${String(i + 1).padStart(2, '0')}</span>${esc(t)}</li>`).join('');
  $('#cp-manual-leaders').hidden = on;
  $('#cp-auto-hint').hidden = !on;
  $('#auto-card').classList.toggle('off', !on);
  const pill = $('#auto-state');
  pill.className = `pill ${on ? (st.leader ? 'ok' : 'warn') : 'off'}`;
  pill.textContent = on ? (st.leader ? 'Actif' : 'En recherche') : 'Désactivé';
  if (!on) {
    $('#auto-trader').innerHTML = '<p class="muted">Pilote désactivé : ce sont les portefeuilles de la liste « Portefeuilles leaders » qui sont copiés.</p>';
    return;
  }
  if (!st.leader) {
    $('#auto-trader').innerHTML = `<div class="trader-card none"><div class="tc-rank">—</div><div><b>Aucun trader choisi pour l'instant</b>
      <p class="muted">Le serveur cherche le meilleur trader actif à chaque passage. Tu peux lancer la recherche maintenant.</p></div></div>`;
    return;
  }
  const team = st.team?.length ? st.team : [{ address: st.leader, name: st.name, since: st.since, pnlDay: st.pnlDay, roiDay: st.roiDay, accountValue: st.accountValue }];
  const pro = strat === 'pro';
  $('#auto-trader').innerHTML = team.map((m, i) => `<div class="trader-card">
    <div class="tc-medal m${i + 1}" aria-hidden="true">${i + 1}</div>
    <div class="tc-main">
      <span class="tc-label">${team.length > 1 ? `Trader copié ${i + 1} / ${team.length}` : 'Trader copié'} · ${pro ? 'régularité 30 jours' : 'meilleur du jour'}</span>
      ${addrCell(m.address, m.name)}
      <span class="muted">Copié ${m.since || st.since ? ago(m.since || st.since) : ''}${i === 0 && st.reason ? ` · ${esc(st.reason)}` : ''}</span>
    </div>
    <div class="tc-stats">
      ${pro && m.roiMonth !== undefined
        ? `<div><span>ROI 30 jours</span><b class="${sgn(m.roiMonth)}">${pct(m.roiMonth)}</b></div><div><span>ROI 7 jours</span><b class="${sgn(m.roiWeek)}">${pct(m.roiWeek)}</b></div>`
        : `<div><span>Gains du jour</span><b class="${sgn(m.pnlDay)}">${compact(m.pnlDay)}</b></div><div><span>ROI du jour</span><b class="${sgn(m.roiDay)}">${pct(m.roiDay)}</b></div>`}
      <div><span>Compte</span><b>${compact(m.accountValue)}</b></div>
    </div>
  </div>`).join('');
}

function setAutoState(a) {
  store.set('autoState', pickAutoState(a));
  renderAuto();
  renderCopyConfig();
  renderHome();
}

/** Recherche immédiate : enregistrée dans la tâche 24h/24 si elle est active, sinon locale. */
async function autoSearch() {
  const out = $('#auto-out');
  out.innerHTML = '<div class="skeleton"></div>';
  const settings = copySettings();
  if (!Object.keys(settings.markets).length) throw new Error('Ajoute d\'abord des marchés copiés (carte « Marchés copiables »).');
  let found;
  let saved = false;
  if (store.get('bgActive', false) && $('#bg-key').value.trim() && $('#cp-secret').value.trim() && !bg.dirty) {
    const r = await bgCall('autopilot');
    found = r.found;
    if (r.auto) { setAutoState(r.auto); saved = true; }
  } else {
    const a = settings.auto;
    const r = await fetch('api/hl-leaderboard?mode=best', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ markets: Object.keys(settings.markets), minAccount: a.minAccount, auto: { strategy: a.strategy, count: a.count, inactiveH: a.inactiveH } }),
    });
    found = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(found.error || `Serveur ${r.status}`);
    if (found.best) {
      const st = store.get('autoState', {});
      const now = Date.now();
      const before = new Map((st.team || (st.leader ? [{ address: st.leader, since: st.since }] : [])).map((m) => [m.address.toLowerCase(), m]));
      const picks = found.picks?.length ? found.picks : [found.best];
      const after = new Set(picks.map((p) => p.address.toLowerCase()));
      const history = (st.history || []).map((h) => ({ ...h, until: h.until || (after.has(h.address.toLowerCase()) ? 0 : now) }));
      const team = picks.map((p) => {
        const old = before.get(p.address.toLowerCase());
        if (!old) history.push({ address: p.address, name: p.name, since: now, until: 0, reason: 'recherche manuelle', pnlDay: p.pnlDay, roiDay: p.roiDay, roiMonth: p.roiMonth, roiWeek: p.roiWeek });
        return { ...p, since: old?.since || now };
      });
      const lead = team[0];
      const same = st.leader && st.leader.toLowerCase() === lead.address.toLowerCase();
      setAutoState({ ...st, team, leader: lead.address, name: lead.name, since: same ? st.since : now, reason: 'recherche manuelle',
        pnlDay: lead.pnlDay, roiDay: lead.roiDay, roiMonth: lead.roiMonth, roiWeek: lead.roiWeek, accountValue: lead.accountValue,
        prevLeader: same ? st.prevLeader : st.leader || '', changedAt: now, history: history.slice(-40) });
      saveCopy();
    }
  }
  const pro = found.strategy !== 'day';
  const checked = (found.checked || []).map((c) => `<li class="${c.ok ? 'ok' : ''}"><span>${c.ok ? '✓' : '×'}</span>${esc(c.name || short(c.address))} · ${pro ? `ROI 30 j ${pct(c.roiMonth)}` : compact(c.pnlDay)} <em>${esc(c.why)}</em></li>`).join('');
  if (!found.best) {
    out.innerHTML = outCard('Aucun trader valide', `<p>${found.total || 0} trader(s) passent les filtres du classement officiel, aucun n'est actif et copiable sur tes marchés Capital.com.</p><ul class="checklist">${checked}</ul>`, 'warn');
    return;
  }
  const b = found.best;
  const picks = found.picks?.length ? found.picks : [b];
  out.innerHTML = outCard(picks.length > 1 ? `Équipe retenue : ${picks.map((p) => esc(p.name || short(p.address))).join(', ')}` : `Trader retenu : ${esc(b.name || short(b.address))}`,
    `<p>${picks.map((p) => `Rang ${p.rank} (${pro ? `ROI 30 j ${pct(p.roiMonth)}, 7 j ${pct(p.roiWeek)}` : `gains du jour ${compact(p.pnlDay)}`}) · dernier trade ${ago(p.lastTrade)} · ${p.copiable.length} actif(s) copiable(s) : ${esc(p.copiable.slice(0, 6).join(', '))}`).join('<br>')}.</p>
     <p>${saved ? '✅ Enregistré dans la tâche 24h/24 : le serveur le copie dès la prochaine minute.' : store.get('bgActive', false) ? '⚠️ Réglages non envoyés : appuie sur « Activer le fonctionnement 24h/24 » pour que le serveur le copie.' : 'Active le fonctionnement 24h/24 pour que le serveur le copie en continu.'}</p>
     <ul class="checklist">${checked}</ul>`, 'good');
}

function initAutoPilot() {
  renderAuto();
  $('#cp-auto').addEventListener('change', () => { saveCopy(); renderAuto(); });
  $('#cp-auto-min').addEventListener('change', saveCopy);
  $('#cp-auto-strat').addEventListener('change', () => {
    const pro = $('#cp-auto-strat').value === 'pro';
    $('#cp-auto-min').value = pro ? 100000 : 10000;
    $('#cp-auto-idle').value = pro ? 24 : 2;
    saveCopy(); renderAuto();
  });
  for (const id of ['cp-auto-count', 'cp-auto-idle']) $(`#${id}`).addEventListener('change', () => { saveCopy(); renderAuto(); });
  $('#auto-search').addEventListener('click', (e) => busy(e.target, () => autoSearch().catch((err) => { $('#auto-out').innerHTML = outCard('Recherche impossible', `<p>${esc(err.message)}</p>`, 'bad'); })));
  $('#auto-podium').addEventListener('click', () => showTab('podium'));
}

// ================================================== podium

const podium = { period: 'week', cache: new Map() };
const PERIOD_LABEL = { day: 'jour', week: 'semaine', month: 'mois', allTime: 'depuis le début', avg: 'moyenne jour · semaine · mois' };

async function loadPodium(force = false) {
  const min = $('#pd-min').value;
  const key = `${podium.period}|${min}`;
  renderHistory();
  if (!force && podium.cache.has(key)) return renderPodium(podium.cache.get(key));
  $('#pd-stage').innerHTML = '<div class="skeleton tall"></div>';
  $('#pd-table').innerHTML = '';
  try {
    const r = await fetch(`api/hl-leaderboard?mode=podium&period=${podium.period}&minAccount=${min}&limit=10`);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `Serveur ${r.status}`);
    podium.cache.set(key, j);
    renderPodium(j);
  } catch (e) {
    $('#pd-stage').innerHTML = outCard('Podium indisponible', `<p>${esc(e.message)}</p>`, 'bad');
  }
}

function renderPodium(j) {
  const st = store.get('autoState', {});
  const team = new Set((st.team?.length ? st.team.map((m) => m.address) : [st.leader]).filter(Boolean).map((a) => a.toLowerCase()));
  const isCur = (a) => team.has(a.toLowerCase());
  const rows = j.rows || [];
  $('#pd-meta').textContent = `${rows.length ? `${j.total.toLocaleString('fr-FR')} comptes classés` : ''}`;
  const per = j.period;
  const pnlOf = (r) => (per === 'avg' ? r.perf.week?.pnl : r.perf[per]?.pnl);
  const roiOf = (r) => (per === 'avg' ? r.perf.week?.roi : r.perf[per]?.roi);
  const top = rows.slice(0, 3);
  const order = [top[1], top[0], top[2]].filter(Boolean); // 2 · 1 · 3
  $('#pd-stage').innerHTML = top.length ? order.map((r) => `
    <article class="pd-step p${r.rank}${isCur(r.address) ? ' current' : ''}">
      <div class="pd-medal" aria-label="Rang ${r.rank}">${r.rank}</div>
      ${isCur(r.address) ? '<span class="pd-badge">Copié</span>' : ''}
      <div class="pd-name">${addrCell(r.address, r.name)}</div>
      <div class="pd-score"><b class="pos">${compact(r.score)}</b><span>${per === 'allTime' ? 'gains depuis le début' : 'gain moyen / jour'}</span></div>
      <dl class="pd-kpis">
        <div><dt>Gains ${per === 'avg' ? 'semaine' : PERIOD_LABEL[per]}</dt><dd class="${sgn(pnlOf(r))}">${compact(pnlOf(r))}</dd></div>
        <div><dt>ROI</dt><dd class="${sgn(roiOf(r))}">${pct(roiOf(r))}</dd></div>
        <div><dt>Compte</dt><dd>${compact(r.accountValue)}</dd></div>
      </dl>
      <div class="pd-base" aria-hidden="true"></div>
    </article>`).join('') : '<p class="muted">Aucun trader ne correspond à ces critères.</p>';
  $('#pd-table').innerHTML = rows.length > 3 ? `<thead><tr><th>#</th><th>Trader</th><th>Gain moyen / jour</th><th>Jour</th><th>Semaine</th><th>Mois</th><th>Compte</th></tr></thead><tbody>
    ${rows.slice(3).map((r) => `<tr${isCur(r.address) ? ' class="current"' : ''}><td class="muted">${r.rank}</td><td>${addrCell(r.address, r.name)}</td>
      <td class="pos">${compact(r.score)}</td><td class="${sgn(r.perf.day?.pnl)}">${compact(r.perf.day?.pnl)}</td>
      <td class="${sgn(r.perf.week?.pnl)}">${compact(r.perf.week?.pnl)}</td><td class="${sgn(r.perf.month?.pnl)}">${compact(r.perf.month?.pnl)}</td>
      <td>${compact(r.accountValue)}</td></tr>`).join('')}</tbody>` : '';
}

function renderHistory() {
  const h = [...(store.get('autoState', {}).history || [])].reverse();
  $('#pd-hist-count').textContent = h.length ? `(${h.length})` : '';
  $('#pd-history').innerHTML = h.length ? h.map((x, i) => {
    const end = x.until || Date.now();
    const mins = Math.max(1, Math.round((end - x.since) / 60e3));
    const dur = mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)} h ${String(mins % 60).padStart(2, '0')}`;
    return `<div class="tl-item${i === 0 && !x.until ? ' live' : ''}">
      <span class="tl-dot" aria-hidden="true"></span>
      <div class="tl-body">${addrCell(x.address, x.name)}
        <span class="muted">${dt(x.since)} · ${x.until ? `copié ${dur}` : `en cours depuis ${dur}`} · ${esc(x.reason || '')}</span>
        <span>Au moment du choix : <b class="${sgn(x.pnlDay)}">${compact(x.pnlDay)}</b> de gains du jour, ROI ${pct(x.roiDay)}</span>
      </div></div>`;
  }).join('') : '<p class="muted">Aucun trader copié par le pilote pour l\'instant. L\'historique apparaît ici dès la première recherche (synchronisé avec la tâche 24h/24).</p>';
}

function initPodium() {
  for (const b of $$('#pd-period button')) {
    b.addEventListener('click', () => {
      podium.period = b.dataset.p;
      for (const x of $$('#pd-period button')) x.setAttribute('aria-checked', String(x === b));
      loadPodium().catch(() => {});
    });
  }
  $('#pd-min').addEventListener('change', () => loadPodium().catch(() => {}));
  $('#pd-load').addEventListener('click', (e) => busy(e.target, () => loadPodium(true)));
}

// ================================================== accueil (tableau de bord)

const SIZING_LABEL = { proportional: 'Lot proportionnel au capital', fixed: 'Montant fixe', conviction: 'Selon la conviction' };
const STOPS_LABEL = { leader: 'TP/SL du trader', fixed: 'TP/SL en %', none: 'sans TP/SL' };

function renderHome() {
  if (!$('#tab-home')) return;
  const s = copySettings();
  const a = s.auto;
  const st = store.get('autoState', {});
  const team = st.team?.length ? st.team : st.leader ? [{ address: st.leader, name: st.name, since: st.since, roiMonth: st.roiMonth, roiWeek: st.roiWeek, pnlDay: st.pnlDay, accountValue: st.accountValue }] : [];
  const bgOn = store.get('bgActive', false);
  const pro = a.strategy === 'pro';
  const tiles = [
    { k: 'Mode', v: s.dryRun ? 'Simulation' : 'Ordres réels', d: s.dryRun ? 'aucun ordre envoyé' : 'démo ou réel selon CAPITAL_ENV', c: s.dryRun ? 'warn' : 'live' },
    { k: 'Serveur 24h/24', v: bgOn ? 'Actif' : 'Inactif', d: bgOn ? (bg.dirty ? 'réglages à renvoyer' : 'chaque minute, téléphone éteint') : 'à activer (étape 3)', c: bgOn ? (bg.dirty ? 'warn' : 'ok') : 'off' },
    { k: 'Pilote', v: a.enabled ? (pro ? 'Pro · 30 jours' : 'Meilleur du jour') : 'Manuel', d: a.enabled ? `${a.count === 3 ? '3 traders · vote 2 sur 3' : '1 trader'} · retiré après ${a.inactiveH} h sans trade` : `${s.leaders.length} portefeuille(s) suivi(s)`, c: a.enabled ? 'ok' : 'off' },
    { k: 'Protection', v: SIZING_LABEL[s.sizing] || s.sizing, d: `${STOPS_LABEL[s.stopsMode] || ''}${s.breakevenPips > 0 ? ` · breakeven ${s.breakevenPips} pips` : ''} · max ${Number(s.capUsd).toLocaleString('fr-FR')} $/trade`, c: 'ok' },
  ];
  $('#home-kpis').innerHTML = tiles.map((t) => `<div class="hk ${t.c}"><span class="hk-k">${t.k}</span><b class="hk-v">${esc(t.v)}</b><span class="hk-d">${esc(t.d)}</span></div>`).join('');
  $('#home-sub').textContent = !s.enabled
    ? 'Le copy-trading est en pause. Active-le à l\'étape 2, puis lance le serveur 24h/24.'
    : team.length
      ? `${team.length > 1 ? `${team.length} traders copiés` : `${team[0].name || short(team[0].address)} est copié`} ${s.dryRun ? 'en simulation' : 'sur ton compte Capital.com'}${bgOn ? ', en continu sur le serveur.' : '.'}`
      : 'Le pilote cherche le meilleur trader à copier.';
  $('#home-team').innerHTML = team.length ? team.map((m, i) => `<div class="ht">
      <span class="tc-medal m${i + 1}">${i + 1}</span>
      <div class="ht-main">${addrCell(m.address, m.name)}<span class="muted">copié ${m.since ? ago(m.since) : ''}</span></div>
      <div class="ht-stat">${pro && m.roiMonth !== undefined ? `<b class="${sgn(m.roiMonth)}">${pct(m.roiMonth)}</b><span>ROI 30 j</span>` : `<b class="${sgn(m.pnlDay)}">${compact(m.pnlDay)}</b><span>jour</span>`}</div>
    </div>`).join('') : `<p class="muted">Aucun trader choisi pour l'instant.</p><button class="secondary" data-go="auto-search">Rechercher maintenant</button>`;
  const connOk = Boolean($('#cp-secret').value.trim() && $('#bg-key').value.trim());
  const steps = [
    { t: 'Connexions', d: 'clés du serveur et Telegram (⚙)', ok: connOk, go: 'settings' },
    { t: 'Choisir les traders', d: a.enabled ? 'pilote automatique' : 'portefeuilles manuels', ok: team.length > 0 || (!a.enabled && s.leaders.length > 0), go: 'auto-card' },
    { t: 'Activer le copy-trading', d: 'case « Activer le copy-trading »', ok: s.enabled, go: 'cp-settings' },
    { t: 'Serveur 24h/24', d: 'bouton « Activer le fonctionnement 24h/24 »', ok: bgOn && !bg.dirty, go: 'bg-card' },
    { t: 'Passer en réel', d: 'décocher la simulation (CAPITAL_ENV=live)', ok: !s.dryRun, go: 'cp-settings' },
  ];
  $('#home-progress').textContent = `${steps.filter((x) => x.ok).length} / ${steps.length}`;
  $('#home-steps').innerHTML = steps.map((x, i) => `<li class="${x.ok ? 'done' : ''}"><button data-go="${x.go}">
      <span class="cs-dot">${x.ok ? '✓' : i + 1}</span><span><b>${x.t}</b><small>${x.d}</small></span></button></li>`).join('');
}

/** Navigation : un onglet, une carte de l'onglet Copy-trading ou une action. */
function go(target) {
  if (target === 'settings') { openSettings(); return; }
  if (document.getElementById(`tab-${target}`)) { showTab(target); window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
  if (target === 'auto-search') {
    showTab('copy');
    requestAnimationFrame(() => { $('#auto-card').scrollIntoView({ behavior: 'smooth', block: 'start' }); $('#auto-search').click(); });
    return;
  }
  const el = document.getElementById(target) || document.querySelector(`.${target}`);
  if (!el) return;
  const tab = el.closest('.tab');
  if (tab && tab.hidden) showTab(tab.id.replace('tab-', ''));
  requestAnimationFrame(() => {
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
  });
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-go]');
  if (b) { e.preventDefault(); go(b.dataset.go); }
});

// étape visible de l'onglet Copy-trading, surlignée dans la barre d'étapes
if ('IntersectionObserver' in window) {
  const io = new IntersectionObserver((entries) => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      for (const b of $$('.stepnav button')) b.classList.toggle('on', b.dataset.go === en.target.id);
    }
  }, { rootMargin: '-35% 0px -55% 0px' });
  for (const id of ['auto-card', 'cp-settings', 'cp-activate', 'cp-follow']) { const el = document.getElementById(id); if (el) io.observe(el); }
}

initTheme();
initPodium();

initWatch();
initCopy();
initSettings();
showTab(store.get('tab', 'home'));
// Mise à jour automatique : on vérifie le service worker à chaque retour sur l'application
// (une PWA iOS reste souvent en mémoire des jours entiers) et on recharge une fois
// quand une nouvelle version prend la main.
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  const hadController = Boolean(navigator.serviceWorker.controller);
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloaded || watch.running) return;
    reloaded = true;
    location.reload();
  });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
    const check = () => reg.update().catch(() => {});
    document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
    setInterval(check, 30 * 60e3);
  }).catch(() => {});
}
$('#app-version').textContent = APP_VERSION;
window.addEventListener('beforeunload', (e) => { if (watch.running) e.preventDefault(); });
