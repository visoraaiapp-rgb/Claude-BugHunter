// AURUM X4 — web-app iOS : affichage temps réel du robot et commandes.

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const num = (v, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : '—');
const sp = (v, d = 2) => (Number.isFinite(v) ? v.toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d }).replace(/,/g, '.').replace(/\u202f|\u00a0/g, ' ') : '—');
const sign = (v, d = 2) => (Number.isFinite(v) ? `${v >= 0 ? '+' : ''}${v.toFixed(d)}` : '—');
const hms = (t) => { const d = new Date(t); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
const ymd = (t) => { const d = new Date(t); return `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())}`; };
const LABEL = { GOLD: 'XAUUSD', BTCUSD: 'BTCUSD' };

let token = localStorage.getItem('aurum_token') || '';
let S = null;              // dernier état serveur
let feed = [];             // journal en direct
let epic = localStorage.getItem('aurum_epic') || 'GOLD';
let candles = { GOLD: [], BTCUSD: [] };
let es = null;
let sheetTab = null;

// ---------------- API ----------------
async function api(path, body) {
  const r = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== '/api/login') { showLogin(); throw new Error('Session expirée'); }
  if (!r.ok) throw new Error(j.error || `Erreur ${r.status}`);
  return j;
}

function toast(msg, err = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = `toast${err ? ' err' : ''}`;
  t.hidden = false;
  clearTimeout(toast.h);
  toast.h = setTimeout(() => { t.hidden = true; }, 3200);
}

function haptic() { try { navigator.vibrate?.(8); } catch { /* iOS ignore */ } }

// ---------------- connexion ----------------
function showLogin() {
  $('#login').hidden = false;
  es?.close();
  setTimeout(() => $('#pw').focus(), 100);
}
$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#loginErr').textContent = '';
  try {
    const j = await api('/api/login', { password: $('#pw').value });
    token = j.token || '';
    localStorage.setItem('aurum_token', token);
    $('#login').hidden = true;
    $('#pw').value = '';
    boot();
  } catch (err) { $('#loginErr').textContent = err.message; }
});

// ---------------- démarrage ----------------
async function boot() {
  try {
    const st = await api('/api/state');
    feed = st.feed || [];
    applyState(st);
    await loadCandles();
    connect();
  } catch (e) {
    if (!$('#login').hidden) return;
    setConn('err', 'HORS LIGNE');
    setTimeout(boot, 4000);
  }
}

function connect() {
  es?.close();
  es = new EventSource(`/api/stream${token ? `?token=${encodeURIComponent(token)}` : ''}`);
  es.addEventListener('state', (e) => applyState(JSON.parse(e.data)));
  es.addEventListener('feed', (e) => { feed.push(JSON.parse(e.data)); if (feed.length > 400) feed.splice(0, 100); renderFeed(); if (sheetTab === 'journal') renderSheet(); });
  es.onerror = () => setConn('err', 'RECONNEXION');
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && (token || S)) boot();
});

async function loadCandles() {
  try {
    const j = await api(`/api/candles/${epic}`);
    candles[epic] = j.candles || [];
    chart.dirty = true;
  } catch { /* garde l'existant */ }
}
setInterval(loadCandles, 10e3);

// ---------------- rendu ----------------
let raf = 0;
function applyState(st) {
  S = st;
  if (!raf) raf = requestAnimationFrame(() => { raf = 0; render(); });
}

function setConn(cls, txt) {
  const c = $('#conn');
  c.className = `conn ${cls}`;
  c.querySelector('span').textContent = txt;
}

function render() {
  if (!S) return;
  const sym = S.symbols[epic];
  const a = S.account;
  const envTxt = S.broker === 'sim' ? 'SIMULATION' : S.env === 'live' ? 'RÉEL' : 'DÉMO';
  const envCls = S.broker === 'sim' ? 'sim' : S.env === 'live' ? 'live' : 'demo';
  setConn(`${S.status === 'running' && !S.error ? 'ok' : 'err'} ${envCls}`, envTxt);

  // mise à jour de la bougie en cours
  const cs = candles[epic];
  if (cs.length && sym.quote) {
    const mid = (sym.quote.bid + sym.quote.ask) / 2;
    const last = cs[cs.length - 1];
    const minute = Math.floor(Date.now() / 60e3) * 60e3;
    if (minute > last.t) cs.push({ t: minute, o: last.c, h: mid, l: mid, c: mid });
    else { last.c = mid; last.h = Math.max(last.h, mid); last.l = Math.min(last.l, mid); }
  }

  const life = S.license?.plan === 'lifetime';
  $('#pVer').textContent = life ? 'LIFETIME v1.0' : 'FREE v1.0';
  $('#brandPlan').textContent = life ? 'AURUM X4 LIFETIME' : 'AURUM X4 FREE';
  document.querySelector('#symSeg [data-epic=BTCUSD]').textContent = life ? 'BTCUSD' : 'BTCUSD 🔒';
  $('#chartTitle').textContent = `${LABEL[epic]}, M1: ${sym.name}`;
  $('#pMeta').textContent = `${LABEL[epic]} • M1 • MAGIC ${S.magic} • HEDGING`;
  $('#vBal').textContent = `${num(a.balance)} ${a.currency || 'USD'}`;
  const eq = $('#vEq');
  eq.textContent = `${num(a.equity)} ${a.currency || 'USD'}`;
  eq.className = a.equity >= a.balance ? 'pos' : 'neg';
  const fl = sym.basket.floating;
  const vFl = $('#vFl');
  vFl.textContent = `${sign(fl)} ${a.currency || 'USD'}`;
  vFl.className = fl >= 0 ? 'pos' : 'neg';
  const n = sym.basket.layers.length;
  $('#vTp').textContent = `${sym.cfg.tpMode} +${num(sym.basket.target)} (${n} L)`;

  // couches
  const L = $('#layers');
  const max = sym.cfg.maxLayers;
  if (L.children.length !== max) L.innerHTML = '<i></i>'.repeat(max);
  [...L.children].forEach((el, i) => {
    const lay = sym.basket.layers[i];
    el.className = lay ? (lay.dir > 0 ? 'buy' : 'sell') : (sym.basket.pending && i === n ? 'next' : '');
  });

  const tv = $('#vToday');
  tv.textContent = `${sign(S.todayPnl)} ${a.currency || 'USD'}`;
  tv.className = `today-v ${S.todayPnl >= 0 ? 'pos' : 'neg'}`;
  $('#vDate').textContent = ymd(S.t);

  const g = $('#guardTag');
  const on = sym.enabled || n > 0;
  g.className = `guard${on ? '' : ' off'}`;
  g.innerHTML = `LAYER-GUARD <i>●</i> ${on ? 'ON' : 'OFF'} <small>fix ${sym.basket.fixes || 0}</small>`;

  renderCalendar();
  renderFeed();
  renderPositions();
  renderFab();

  $('#balLine').textContent = `⊕ Balance: ${sp(a.balance)} ${a.currency || 'USD'}  Equity: ${sp(a.equity)}  Margin: ${sp(a.margin)}  Free Margin: ${sp(a.available)}`;
  chart.dirty = true;
  if (sheetTab && sheetTab !== 'settings') renderSheet();
}

function renderFab() {
  const sym = S.symbols[epic];
  const f = $('#fab');
  f.classList.toggle('on', sym.enabled);
  $('#fabIco').textContent = sym.enabled ? '■' : '▶';
  $('#fabTxt').textContent = sym.enabled ? 'STOP' : 'START';
  $('#modeChip').textContent = sym.cfg.mode === 'auto' ? 'AUTO HEDGE' : 'VOLATILE MARKET';
}

function renderFeed() {
  const rows = feed.filter((e) => !e.epic || e.epic === epic).slice(-14).reverse();
  $('#feed').innerHTML = rows.map((e) => `<div class="fr ${esc(e.kind)}"><time>${hms(e.t)}</time><span>${esc(e.text)}</span></div>`).join('')
    || '<div class="fr info"><time>--:--:--</time><span>En attente du premier signal…</span></div>';
}

function renderCalendar() {
  const c = S.calendar;
  const cd = $('#calCd');
  if (c.block) {
    cd.className = 'cal-cd block';
    cd.textContent = `NEWS BLOCK ACTIVE · ${c.block.title}`;
  } else if (c.next) {
    const s = Math.max(0, Math.floor((c.next.time - Date.now()) / 1000));
    cd.className = 'cal-cd';
    cd.textContent = `Countdown News Block: ${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
  } else {
    cd.className = 'cal-cd';
    cd.textContent = c.error ? 'Countdown News Block: indisponible' : 'Countdown News Block: aucune annonce majeure';
  }
  const ev = c.events.filter((e) => e.time > Date.now() - 30 * 60e3).slice(0, 3);
  $('#calBody').innerHTML = ev.length
    ? ev.map((e) => `<tr class="${e.impact}"><td>${esc(e.title)}</td><td>${esc(e.prev || '-')}</td><td>${esc(e.fcst || '-')}</td><td>${esc(e.act || '-')}</td></tr>`).join('')
    : `<tr><td colspan="4" class="dim">${c.error ? esc(c.error) : 'Aucune annonce USD à venir'}</td></tr>`;
}
setInterval(() => { if (S) renderCalendar(); }, 1000);

function renderPositions() {
  const ps = [...S.positions].sort((x, y) => y.time - x.time);
  const robot = new Set(Object.values(S.symbols).flatMap((s) => s.basket.layers.map((l) => l.dealId)));
  const body = $('#posBody');
  if (!ps.length) { body.innerHTML = '<tr class="empty"><td colspan="11">Aucune position ouverte</td></tr>'; return; }
  body.innerHTML = ps.map((p) => {
    const t = new Date(p.time || Date.now());
    const cur = p.dir > 0 ? p.bid : p.ask;
    const q = S.symbols[p.epic]?.quote;
    const now = Number.isFinite(cur) ? cur : q ? (p.dir > 0 ? q.bid : q.ask) : NaN;
    return `<tr class="${p.dir > 0 ? 'buy' : 'sell'}">
      <td class="sym">${esc((LABEL[p.epic] || p.epic).toLowerCase())}${robot.has(p.dealId) ? '' : ' <span class="dim">·ext</span>'}</td>
      <td>${esc(String(p.dealId).slice(-8))}</td>
      <td>${ymd(t)} ${hms(t)}</td>
      <td>${p.dir > 0 ? 'buy' : 'sell'}</td>
      <td class="r">${p.size}</td>
      <td class="r">${num(p.level)}</td><td></td><td></td>
      <td class="r">${num(now)}</td>
      <td class="r ${p.upl >= 0 ? 'pos' : 'neg'}">${num(p.upl)}</td>
      <td class="x" data-close="${esc(p.dealId)}">✕</td></tr>`;
  }).join('');
}

$('#posBody').addEventListener('click', async (e) => {
  const id = e.target.closest('[data-close]')?.dataset.close;
  if (!id) return;
  if (!confirm(`Clôturer la position ${id} ?`)) return;
  try { await api(`/api/positions/${encodeURIComponent(id)}/close`, {}); toast('Position clôturée'); } catch (err) { toast(err.message, true); }
});

// ---------------- commandes ----------------
$('#symSeg').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-epic]');
  if (!b || b.dataset.epic === epic) return;
  haptic();
  epic = b.dataset.epic;
  localStorage.setItem('aurum_epic', epic);
  document.querySelectorAll('#symSeg button').forEach((x) => x.classList.toggle('on', x === b));
  chart.scroll = 0;
  loadCandles();
  render();
  if (sheetTab) renderSheet();
});
document.querySelectorAll('#symSeg button').forEach((x) => x.classList.toggle('on', x.dataset.epic === epic));

$('#fab').addEventListener('click', async () => {
  if (!S) return;
  haptic();
  const sym = S.symbols[epic];
  const start = !sym.enabled;
  if (start && S.license?.plan !== 'lifetime' && !S.license?.free.epics.includes(epic)) { toast(`${LABEL[epic]} : réservé à la version LIFETIME`, true); openSheet('settings'); return; }
  if (start && S.env === 'live') {
    if (!S.global.liveArmed) { toast('Compte RÉEL : arme d\'abord le trading réel dans Settings.', true); openSheet('settings'); return; }
    if (!confirm(`Démarrer le robot ${LABEL[epic]} sur ton compte RÉEL Capital.com ?\n\nMode : ${sym.cfg.mode === 'auto' ? 'Couverture auto' : 'Marché volatil'}\nLot de base : ${sym.cfg.baseLot} · ${sym.cfg.maxLayers} couches max.\nPerte max. par panier : ${sym.cfg.maxBasketLossUsd} USD`)) return;
  }
  try { await api(`/api/bot/${epic}/${start ? 'start' : 'stop'}`, {}); toast(start ? `Robot ${LABEL[epic]} démarré` : `Robot ${LABEL[epic]} arrêté`); } catch (err) { toast(err.message, true); }
});
$('#modeChip').addEventListener('click', () => openSheet('settings'));
$('#panelHead').addEventListener('click', () => { $('#panel').classList.toggle('min'); chart.dirty = true; });

// ---------------- feuilles ----------------
const TITLES = { exposure: 'Exposition', history: 'Historique', journal: 'Journal', calendar: 'Calendrier économique', settings: 'Réglages' };
$('#tabs').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-tab]');
  if (!b) return;
  haptic();
  if (b.dataset.tab === 'trade') closeSheet(); else openSheet(b.dataset.tab);
});
function setTab(t) { document.querySelectorAll('#tabs button').forEach((x) => x.classList.toggle('on', x.dataset.tab === t)); }
function openSheet(tab) {
  sheetTab = tab;
  setTab(tab);
  $('#sheetTitle').textContent = TITLES[tab];
  $('#sheet').hidden = false;
  $('#sheetBg').hidden = false;
  renderSheet();
}
function closeSheet() {
  sheetTab = null;
  setTab('trade');
  $('#sheet').hidden = true;
  $('#sheetBg').hidden = true;
}
$('#sheetClose').addEventListener('click', closeSheet);
$('#sheetBg').addEventListener('click', closeSheet);
// glisser vers le bas pour fermer
(() => {
  let y0 = null;
  const sh = $('#sheet');
  sh.addEventListener('touchstart', (e) => { if ($('#sheetBody').scrollTop <= 0) y0 = e.touches[0].clientY; }, { passive: true });
  sh.addEventListener('touchmove', (e) => { if (y0 !== null) { const dy = Math.max(0, e.touches[0].clientY - y0); sh.style.transform = `translateY(${dy}px)`; } }, { passive: true });
  sh.addEventListener('touchend', (e) => {
    if (y0 === null) return;
    const dy = e.changedTouches[0].clientY - y0;
    sh.style.transform = '';
    y0 = null;
    if (dy > 110) closeSheet();
  });
})();

function renderSheet() {
  if (!S || !sheetTab) return;
  const body = $('#sheetBody');
  const keep = body.scrollTop;
  if (sheetTab === 'settings' && document.activeElement?.id === 'licCode') return;
  body.innerHTML = ({ exposure: sheetExposure, history: sheetHistory, journal: sheetJournal, calendar: sheetCalendar, settings: sheetSettings })[sheetTab]();
  body.scrollTop = keep;
}

function sheetExposure() {
  return Object.values(S.symbols).map((s) => {
    const b = s.basket;
    const net = b.layers.reduce((a, l) => a + l.dir * l.size, 0);
    const phase = { idle: 'En veille', active: 'Panier actif', cooldown: 'Repos', opening: 'Ouverture…', closing: 'Clôture…' }[b.phase] || b.phase;
    const sig = b.signal ? (b.signal.dir > 0 ? 'BUY' : b.signal.dir < 0 ? 'SELL' : 'WAIT') : '—';
    return `<div class="grp"><h3>${LABEL[s.epic]} · ${s.enabled ? 'robot en marche' : 'robot arrêté'}</h3>
      <div class="kpis">
        <div class="kpi"><span>État</span><b>${phase}</b></div>
        <div class="kpi"><span>Flottant</span><b class="${b.floating >= 0 ? 'pos' : 'neg'}">${sign(b.floating)}</b></div>
        <div class="kpi"><span>Objectif</span><b class="amber">+${num(b.target)}</b></div>
        <div class="kpi"><span>Expo. nette</span><b>${sign(net, 2)}</b></div>
        <div class="kpi"><span>Zone</span><b>${b.zone ? num(b.zone) : '—'}</b></div>
        <div class="kpi"><span>Signal</span><b>${sig}</b></div>
        <div class="kpi"><span>ADX</span><b>${num(s.ind?.adx, 1)}</b></div>
        <div class="kpi"><span>DI+ / DI-</span><b>${num(s.ind?.pdi, 1)}/${num(s.ind?.ndi, 1)}</b></div>
        <div class="kpi"><span>ATR</span><b>${num(s.ind?.atr)}</b></div>
      </div>
      <div class="card list" style="margin-top:8px">
        ${b.layers.map((l) => `<div class="li"><div><b>L${l.layer} ${l.dir > 0 ? 'BUY' : 'SELL'} ${l.size}</b><div class="t">@ ${num(l.level)} · ${hms(l.time)}</div></div><div class="dim">#${esc(String(l.dealId).slice(-8))}</div></div>`).join('')}
        ${b.pending ? `<div class="li"><div><b class="amber">L${b.pending.layer} ${b.pending.dir > 0 ? 'BUY' : 'SELL'} STOP ${b.pending.size}</b><div class="t">en attente @ ${num(b.pending.level)}</div></div><div class="dim">Layer-Guard</div></div>` : ''}
        ${!b.layers.length && !b.pending ? '<div class="li"><div class="dim">Aucune couche ouverte</div></div>' : ''}
      </div>
      ${b.layers.length ? `<button class="btn red" style="margin-top:10px" data-act="closeall" data-epic="${s.epic}">Clôturer le panier ${LABEL[s.epic]}</button>` : ''}
    </div>`;
  }).join('');
}

function sheetHistory() {
  const h = S.history;
  const wins = h.filter((x) => x.profit > 0).length;
  const total = h.reduce((a, x) => a + x.profit, 0);
  return `<div class="kpis">
      <div class="kpi"><span>Paniers</span><b>${h.length}</b></div>
      <div class="kpi"><span>Gagnants</span><b>${h.length ? Math.round((wins / h.length) * 100) : 0}%</b></div>
      <div class="kpi"><span>Total</span><b class="${total >= 0 ? 'pos' : 'neg'}">${sign(total)}</b></div>
    </div>
    <div class="grp"><h3>Paniers clôturés</h3><div class="card list">
      ${h.map((x) => `<div class="li"><div><b>${LABEL[x.epic]} · ${x.layers} couche(s)</b><div class="t">${ymd(x.t)} ${hms(x.t)} · ${({ tp: 'objectif', maxloss: 'perte max.', manual: 'manuel' })[x.reason] || x.reason}</div></div><b class="${x.profit >= 0 ? 'pos' : 'neg'}">${sign(x.profit)}</b></div>`).join('') || '<div class="li dim">Aucun panier clôturé pour l\'instant</div>'}
    </div></div>`;
}

function sheetJournal() {
  return feed.slice(-200).reverse().map((e) => `<div class="jr"><time>${hms(e.t)}</time>${e.epic ? `<b>${LABEL[e.epic]}</b> ` : ''}${esc(e.text)}</div>`).join('') || '<div class="note">Journal vide.</div>';
}

function sheetCalendar() {
  const c = S.calendar;
  const fmt = (t) => new Date(t).toLocaleString('fr-FR', { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  return `${c.error ? `<div class="warnbox">${esc(c.error)}</div>` : ''}
    <div class="note">Le <b>High Impact Guard</b> bloque toute nouvelle entrée ${S.global.newsBefore} min avant et ${S.global.newsAfter} min après chaque annonce USD à fort impact (carré rouge). Les paniers déjà ouverts continuent d'être gérés.</div>
    <div class="card list">${c.events.map((e) => `<div class="li"><div><b>${e.impact === 'high' ? '🟥' : '🟧'} ${esc(e.title)}</b><div class="t">${fmt(e.time)} · préc. ${esc(e.prev || '-')} · prév. ${esc(e.fcst || '-')} · réel ${esc(e.act || '-')}</div></div></div>`).join('') || '<div class="li dim">Aucune annonce à venir</div>'}</div>`;
}

function field(k, label, v, step = 'any', hint = '') {
  return `<div class="it"><label>${label}${hint ? `<small>${hint}</small>` : ''}</label><input type="number" inputmode="decimal" step="${step}" data-cfg="${k}" value="${v}"></div>`;
}
function toggle(k, label, v, hint = '', attr = 'data-cfg') {
  return `<div class="it"><label>${label}${hint ? `<small>${hint}</small>` : ''}</label><label class="sw"><input type="checkbox" ${attr}="${k}" ${v ? 'checked' : ''}><span></span></label></div>`;
}

function sheetSettings() {
  const s = S.symbols[epic];
  const c = s.cfg;
  const g = S.global;
  const live = S.env === 'live';
  let acct = '';
  if (S.broker === 'sim') acct = '<div class="okbox"><b>Mode SIMULATION</b> : prix réels, ordres fictifs, solde virtuel. Pour relier ton compte Capital.com, renseigne les variables CAPITAL_* sur le serveur (voir README).</div>';
  else if (live) acct = `<div class="warnbox"><b>Compte RÉEL Capital.com</b> — les ordres engagent ton argent. Une stratégie de couverture à lots croissants peut perdre vite : garde la perte max. par panier et la perte journalière basses.<br><br>Trading réel : <b>${g.liveArmed ? 'ARMÉ' : 'désarmé'}</b></div>
    <button class="btn ${g.liveArmed ? 'ghost' : 'red'}" style="margin-top:8px" data-act="${g.liveArmed ? 'disarm' : 'arm'}">${g.liveArmed ? 'Désarmer le trading réel' : 'Armer le trading réel'}</button>`;
  else acct = '<div class="okbox"><b>Compte DÉMO Capital.com</b> : ordres réels sur argent fictif. Passe CAPITAL_ENV=live sur le serveur pour le compte réel.</div>';
  const life = S.license?.plan === 'lifetime';
  const lic = life
    ? `<div class="okbox"><b>◆ AURUM X4 LIFETIME</b> — licence à vie activée${S.license.activatedAt ? ` le ${new Date(S.license.activatedAt).toLocaleDateString('fr-FR')}` : ''}.<br>Toutes les fonctionnalités et stratégies (or + bitcoin, Couverture auto + Marché volatil, compte réel) sont débloquées.</div>`
    : `<div class="warnbox"><b>Version FREE</b> : XAUUSD en Couverture auto, simulation et démo uniquement.<br>Bloqué : robot BTCUSD, mode Marché volatil, trading sur compte réel.</div>
      <div class="card" style="margin-top:8px"><div class="it"><input type="text" id="licCode" placeholder="AURUM-LT-XXXX-XXXX-XXXX-XXXX" autocapitalize="characters" autocomplete="off" spellcheck="false" style="width:100%;text-align:left;font-size:13px;letter-spacing:.5px"></div></div>
      <button class="btn gold" style="margin-top:8px" data-act="activate">Activer la licence LIFETIME</button>`;
  return `
    <div class="grp"><h3>Licence</h3>${lic}</div>
    <div class="grp"><h3>Compte</h3>${acct}
      ${S.broker === 'capital' ? `<div class="card" style="margin-top:8px"><div class="it"><label>Mode couverture (hedging)<small>Obligatoire : positions achat et vente simultanées</small></label>${S.hedging ? '<b class="pos">Activé</b>' : '<button class="btn gold" style="width:auto;padding:8px 12px;font-size:13px" data-act="hedge">Activer</button>'}</div></div>` : ''}
    </div>

    <div class="grp"><h3>Stratégie ${LABEL[epic]}</h3><div class="card">
      <div class="it"><label>Mode</label><div class="seg" data-seg="mode">
        <button class="${c.mode === 'auto' ? 'on' : ''}" data-v="auto">Couverture auto</button>
        <button class="${c.mode === 'volatile' ? 'on' : ''}" data-v="volatile">Marché volatil${life ? '' : ' 🔒'}</button></div></div>
      <div class="it"><label>Objectif<small>FIXED : montant fixe · SCALED : × couches</small></label><div class="seg" data-seg="tpMode">
        <button class="${c.tpMode === 'FIXED' ? 'on' : ''}" data-v="FIXED">FIXED</button>
        <button class="${c.tpMode === 'SCALED' ? 'on' : ''}" data-v="SCALED">SCALED</button></div></div>
      ${field('tpUsd', 'Objectif du panier (USD)', c.tpUsd)}
      ${field('baseLot', 'Lot de base (L1)', c.baseLot, '0.01')}
      ${field('lotMult', 'Multiplicateur de lot', c.lotMult, '0.1', 'Lot couche n = lot × mult^(n-1)')}
      ${field('maxLayers', 'Couches max.', c.maxLayers, '1')}
      ${field('maxLot', 'Lot max. par couche', c.maxLot, '0.01')}
    </div></div>

    <div class="grp"><h3>Radar de signal & zone</h3><div class="card">
      ${field('adxMin', 'ADX minimum', c.adxMin, '0.5')}
      ${field('diGap', 'Écart DI+/DI- min.', c.diGap, '0.5')}
      ${toggle('emaFilter', 'Filtre EMA 50', c.emaFilter, 'Entrer seulement dans le sens de la tendance')}
      ${field('zoneAtr', 'Zone = ATR ×', c.zoneAtr, '0.1')}
      ${field('minZone', 'Zone min. (prix)', c.minZone)}
      ${field('maxZone', 'Zone max. (prix)', c.maxZone)}
      ${toggle('zoneAdaptive', 'Zone adaptative', c.zoneAdaptive, 'La couverture L2 suit la volatilité')}
      ${field('maxSpread', 'Spread max. à l\'entrée', c.maxSpread)}
      ${field('cooldownSec', 'Repos entre paniers (s)', c.cooldownSec, '1')}
    </div></div>

    <div class="grp"><h3>Protection</h3><div class="card">
      ${field('maxBasketLossUsd', 'Perte max. par panier (USD)', c.maxBasketLossUsd, '1', 'Clôture forcée de tout le panier')}
      ${toggle('newsGuard', 'High Impact Guard', c.newsGuard, 'Pas d\'entrée autour des annonces USD majeures')}
      <div class="it"><label>Perte journalière max. (USD)<small>Plus de nouveau panier ce jour-là</small></label><input type="number" inputmode="decimal" data-glob="dailyLossUsd" value="${g.dailyLossUsd}"></div>
      <div class="it"><label>Blocage avant annonce (min)</label><input type="number" inputmode="numeric" data-glob="newsBefore" value="${g.newsBefore}"></div>
      <div class="it"><label>Blocage après annonce (min)</label><input type="number" inputmode="numeric" data-glob="newsAfter" value="${g.newsAfter}"></div>
      ${g.halted ? '<div class="it"><label class="neg">Arrêt journalier actif</label><button class="btn ghost" style="width:auto;padding:8px 12px;font-size:13px" data-act="unhalt">Lever</button></div>' : ''}
    </div></div>

    <div class="grp">
      ${s.basket.layers.length ? `<button class="btn red" data-act="closeall" data-epic="${epic}">Clôturer le panier ${LABEL[epic]}</button>` : ''}
      ${token ? '<button class="btn ghost" data-act="logout">Se déconnecter</button>' : ''}
      <div class="note">Les gains passés ou affichés dans les vidéos ne garantissent rien. Ce robot peut perdre de l'argent ; teste-le d'abord en simulation puis en démo.</div>
    </div>`;
}

$('#sheetBody').addEventListener('change', async (e) => {
  const t = e.target;
  try {
    if (t.dataset.cfg) {
      const v = t.type === 'checkbox' ? t.checked : t.value;
      await api(`/api/bot/${epic}/config`, { [t.dataset.cfg]: v });
      toast('Réglage enregistré');
    } else if (t.dataset.glob) {
      await api('/api/global', { [t.dataset.glob]: t.value });
      toast('Réglage enregistré');
    }
  } catch (err) { toast(err.message, true); }
});

$('#sheetBody').addEventListener('click', async (e) => {
  const segBtn = e.target.closest('[data-seg] button');
  const act = e.target.closest('[data-act]');
  try {
    if (segBtn) {
      haptic();
      const k = segBtn.parentElement.dataset.seg;
      await api(`/api/bot/${epic}/config`, { [k]: segBtn.dataset.v });
      setTimeout(renderSheet, 150);
      toast(k === 'mode' ? `Mode ${segBtn.textContent}` : 'Réglage enregistré');
      return;
    }
    if (!act) return;
    haptic();
    const a = act.dataset.act;
    if (a === 'closeall') {
      if (!confirm(`Clôturer toutes les couches du panier ${LABEL[act.dataset.epic]} ?`)) return;
      await api(`/api/bot/${act.dataset.epic}/closeall`, {});
      toast('Panier clôturé');
    } else if (a === 'activate') {
      const code = $('#licCode').value.trim();
      if (!code) { toast('Entre ton code d\'activation', true); return; }
      await api('/api/license/activate', { code });
      toast('◆ Licence LIFETIME activée');
    } else if (a === 'arm') {
      const w = prompt('Trading RÉEL : les ordres utiliseront ton argent.\nTape REEL pour confirmer.');
      if (w === null) return;
      await api('/api/global', { liveArmed: true, confirm: w.trim().toUpperCase() });
      toast('Trading réel armé');
    } else if (a === 'disarm') {
      await api('/api/global', { liveArmed: false });
      toast('Trading réel désarmé');
    } else if (a === 'hedge') {
      if (!confirm('Activer le mode couverture (hedging) sur ton compte Capital.com ?')) return;
      await api('/api/hedging/enable', {});
      toast('Mode couverture activé');
    } else if (a === 'unhalt') {
      await api('/api/global', { resetHalt: true });
    } else if (a === 'logout') {
      localStorage.removeItem('aurum_token');
      token = '';
      closeSheet();
      showLogin();
      return;
    }
    setTimeout(renderSheet, 200);
  } catch (err) { toast(err.message, true); }
});

// ---------------- graphique (canvas haute définition) ----------------
const chart = {
  cv: $('#chart'), dirty: true, scroll: 0, spacing: 9,
  resize() {
    const r = this.cv.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    this.w = r.width; this.h = r.height; this.dpr = dpr;
    this.cv.width = Math.round(r.width * dpr);
    this.cv.height = Math.round(r.height * dpr);
    this.dirty = true;
  },
};
new ResizeObserver(() => chart.resize()).observe($('#chartWrap'));

function niceStep(range, target) {
  const raw = range / target;
  const p = 10 ** Math.floor(Math.log10(raw));
  const m = raw / p;
  return (m < 1.5 ? 1 : m < 3 ? 2 : m < 7 ? 5 : 10) * p;
}

function drawChart() {
  const { cv, w, h, dpr } = chart;
  if (!w || !S) return;
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const AX = 58, TB = 18, top = 18;
  const pw = w - AX, ph = h - TB - top;
  const sym = S.symbols[epic];
  const cs = candles[epic];
  const dec = 2;
  ctx.fillStyle = '#0a0d17';
  ctx.fillRect(0, 0, w, h);
  if (!cs.length) return;

  const sp = chart.spacing;
  const count = Math.floor((pw - sp * 4) / sp);
  const end = Math.max(1, cs.length - Math.round(chart.scroll));
  const vis = cs.slice(Math.max(0, end - count), end);
  let lo = Math.min(...vis.map((c) => c.l)), hi = Math.max(...vis.map((c) => c.h));
  const extra = [];
  const b = sym.basket;
  b.layers.forEach((l) => extra.push(l.level));
  if (b.pending) extra.push(b.pending.level);
  const span0 = hi - lo || 1;
  for (const v of extra) if (v > lo - span0 * 2 && v < hi + span0 * 2) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  const padP = (hi - lo || 1) * 0.1;
  lo -= padP; hi += padP;
  const Y = (p) => top + ((hi - p) / (hi - lo)) * ph;
  const X = (i) => pw - sp * 3 - (vis.length - 1 - i) * sp;

  // grille + axe des prix
  const step = niceStep(hi - lo, Math.max(4, ph / 52));
  ctx.font = '10px ui-monospace, Menlo, monospace';
  ctx.textBaseline = 'middle';
  for (let p = Math.ceil(lo / step) * step; p <= hi; p += step) {
    const y = Math.round(Y(p)) + 0.5;
    ctx.strokeStyle = 'rgba(120,140,180,.07)';
    ctx.setLineDash([2, 3]);
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(pw, y); ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = '#3a4560';
    ctx.beginPath(); ctx.moveTo(pw, y); ctx.lineTo(pw + 4, y); ctx.stroke();
    ctx.fillStyle = '#aab3c5';
    ctx.fillText(p.toFixed(step < 1 ? 2 : step < 10 ? 1 : 0).padStart(1), pw + 7, y);
  }
  // axe du temps
  ctx.strokeStyle = '#3a4560';
  ctx.beginPath(); ctx.moveTo(pw + 0.5, 0); ctx.lineTo(pw + 0.5, h - TB); ctx.lineTo(0, h - TB + 0.5); ctx.stroke();
  ctx.fillStyle = '#aab3c5';
  ctx.textBaseline = 'top';
  const every = [5, 10, 15, 30, 60, 120].find((m) => m * sp >= 96) || 240;
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  vis.forEach((c, i) => {
    const d = new Date(c.t);
    if ((d.getHours() * 60 + d.getMinutes()) % every) return;
    const x = X(i);
    ctx.strokeStyle = 'rgba(120,140,180,.05)';
    ctx.beginPath(); ctx.moveTo(x + 0.5, top); ctx.lineTo(x + 0.5, h - TB); ctx.stroke();
    ctx.fillText(`${d.getDate()} ${mon[d.getMonth()]} ${pad(d.getHours())}:${pad(d.getMinutes())}`, x - 30, h - TB + 4);
  });

  // zone de couverture
  if (b.anchors && b.layers.length) {
    const y1 = Y(b.anchors.buy), y2 = Y(b.anchors.sell);
    ctx.fillStyle = 'rgba(242,181,68,.05)';
    ctx.fillRect(0, Math.min(y1, y2), pw, Math.abs(y2 - y1));
  }

  // bougies
  const cw = Math.max(3, sp * 0.68);
  vis.forEach((c, i) => {
    const x = X(i);
    const up = c.c >= c.o;
    const col = up ? '#22c76f' : '#f0524f';
    ctx.strokeStyle = col;
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(Math.round(x) + 0.5, Y(c.h)); ctx.lineTo(Math.round(x) + 0.5, Y(c.l)); ctx.stroke();
    const yo = Y(c.o), yc = Y(c.c);
    ctx.fillStyle = col;
    ctx.fillRect(Math.round(x - cw / 2), Math.min(yo, yc), Math.round(cw), Math.max(1, Math.abs(yc - yo)));
  });

  const tag = (y, text, bg, fg) => {
    ctx.font = 'bold 10px ui-monospace, Menlo, monospace';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = bg;
    ctx.fillRect(pw + 1, y - 7.5, AX - 2, 15);
    ctx.fillStyle = fg;
    ctx.fillText(text, pw + 5, y + 0.5);
  };
  const hline = (y, color, dash) => {
    ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.setLineDash(dash);
    ctx.beginPath(); ctx.moveTo(0, Math.round(y) + 0.5); ctx.lineTo(pw, Math.round(y) + 0.5); ctx.stroke();
    ctx.setLineDash([]);
  };

  // positions du robot (étiquettes de gain comme sur MT5)
  const pos = S.positions.filter((p) => p.epic === epic);
  pos.forEach((p) => {
    const y = Y(p.level);
    if (y < top || y > h - TB) return;
    hline(y, p.dir > 0 ? 'rgba(47,210,122,.75)' : 'rgba(240,82,79,.75)', [5, 4]);
    ctx.font = 'bold 13px -apple-system, Inter, sans-serif';
    ctx.textBaseline = 'bottom';
    const txt = `${p.upl >= 0 ? '+' : '-'}$${Math.abs(p.upl).toFixed(2)}`;
    ctx.fillStyle = p.upl >= 0 ? '#2fd27a' : '#f0524f';
    ctx.fillText(txt, pw - ctx.measureText(txt).width - 6, y - 2);
  });
  // couverture en attente
  if (b.pending) {
    const y = Y(b.pending.level);
    if (y > top && y < h - TB) {
      hline(y, 'rgba(245,165,36,.9)', [2, 3]);
      ctx.font = '600 9.5px ui-monospace, Menlo, monospace';
      ctx.textBaseline = 'bottom';
      ctx.fillStyle = '#f5a524';
      const t = `L${b.pending.layer} ${b.pending.dir > 0 ? 'BUY' : 'SELL'} STOP`;
      ctx.textBaseline = 'top';
      ctx.fillText(t, pw - ctx.measureText(t).width - 6, y + 3);
      tag(y, b.pending.level.toFixed(dec), '#5a3c0c', '#ffd08a');
    }
  }
  // prix courant
  if (sym.quote) {
    const ya = Y(sym.quote.ask);
    hline(ya, 'rgba(240,82,79,.55)', []);
    const yb = Y(sym.quote.bid);
    hline(yb, 'rgba(242,181,68,.9)', []);
    tag(yb, sym.quote.bid.toFixed(dec), '#f2b544', '#1a1205');
  }
}

(function frame() {
  if (chart.dirty) { chart.dirty = false; drawChart(); }
  requestAnimationFrame(frame);
})();

// défilement horizontal du graphique
(() => {
  let x0 = null, s0 = 0;
  const cv = chart.cv;
  cv.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; s0 = chart.scroll; }, { passive: true });
  cv.addEventListener('touchmove', (e) => {
    if (x0 === null) return;
    const max = Math.max(0, candles[epic].length - 20);
    chart.scroll = Math.min(max, Math.max(0, s0 + (e.touches[0].clientX - x0) / chart.spacing));
    chart.dirty = true;
  }, { passive: true });
  cv.addEventListener('touchend', () => { x0 = null; });
  let last = 0;
  cv.addEventListener('click', () => { if (Date.now() - last < 320) { chart.scroll = 0; chart.dirty = true; } last = Date.now(); });
  cv.addEventListener('wheel', (e) => { chart.scroll = Math.max(0, chart.scroll + e.deltaX / chart.spacing + e.deltaY / chart.spacing); chart.dirty = true; }, { passive: true });
})();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
boot();
