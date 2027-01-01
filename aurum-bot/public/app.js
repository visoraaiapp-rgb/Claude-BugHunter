// AURUM X4 — web-app iPhone : tableau de bord du robot, positions, historique, journal, calendrier, réglages.

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const fin = Number.isFinite;
const nf = {};
const fmtN = (v, d = 2) => {
  if (!fin(v)) return '—';
  nf[d] ||= new Intl.NumberFormat('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d });
  return nf[d].format(v).replace(/\u202f/g, '\u00a0');
};
const cur = () => S?.account?.currency || 'USD';
const SYM = { EUR: '€', USD: '$', GBP: '£', CHF: 'CHF' };
const money = (v, d = 2) => (fin(v) ? `${fmtN(v, d)}\u00a0${SYM[cur()] || cur()}` : '—');
const smoney = (v, d = 2) => (fin(v) ? `${v > 0 ? '+' : v < 0 ? '−' : ''}${money(Math.abs(v), d)}` : '—');
const cls = (v) => (v > 0 ? 'pos' : v < 0 ? 'neg' : '');
const hm = (t) => { const d = new Date(t); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const hms = (t) => `${hm(t)}:${pad(new Date(t).getSeconds())}`;
const dmy = (t) => { const d = new Date(t); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`; };
const dayName = (t) => new Date(t).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
const haptic = () => { try { navigator.vibrate?.(8); } catch { /* iOS : sans effet */ } };

const MK = {
  GOLD: { name: 'Or', pair: 'XAU/USD', short: 'Or' },
  BTCUSD: { name: 'Bitcoin', pair: 'BTC/USD', short: 'BTC' },
};
const SIDE = (d) => (d > 0 ? 'ACHAT' : 'VENTE');
const PHASE = { idle: 'En veille', active: 'Panier actif', cooldown: 'Repos', opening: 'Ouverture…', closing: 'Clôture…' };
const MODE = { auto: 'Couverture auto', volatile: 'Marché volatil', trend: 'Tendance (Turtle)', gtrend: 'Tendance lente (EMA 50/200)' };
const TREND_EPICS = ['BTCUSD'];
const GT_EPICS = ['GOLD'];
const modeOpts = (k) => [['auto', 'Couverture auto'], ['volatile', 'Marché volatil'], ...(TREND_EPICS.includes(k) ? [['trend', 'Tendance']] : []), ...(GT_EPICS.includes(k) ? [['gtrend', 'Tendance lente']] : [])];
const isTrend = (s) => s.cfg.mode === 'trend';
const isGt = (s) => s.cfg.mode === 'gtrend';
const STRAT = { A: 'FVG H1 + Asian High (Tokyo) liquidé + IFVG M5', B: 'OTE H1 + IFVG M5' };
const TPM = { FIXED: 'Fixe', SCALED: 'Progressif' };
const REASON = { tp: 'objectif atteint', maxloss: 'perte max.', manual: 'clôture manuelle', 'trend-exit': 'sortie de tendance', 'trend-stop': 'stop de protection', 'trend-manual': 'clôture manuelle', 'ict-tp': 'TP Smart Money', 'ict-stop': 'stop Smart Money', 'ict-time': 'clôture de 20 h UTC', 'ict-manual': 'clôture manuelle', 'ict-be': 'sortie à l\'entrée', 'gt-exit': 'sortie de tendance', 'gt-rebal': 'ajustement de taille', 'gt-manual': 'clôture manuelle', 'gt-trail': 'stop suiveur', 'trend-trail': 'stop suiveur' };
const KIND = { order: 'ORDRE', tp: 'GAIN', stop: 'STOP', error: 'ERREUR', warn: 'ALERTE', news: 'ANNONCE', zone: 'ZONE', guard: 'GARDE', signal: 'SIGNAL', basket: 'PANIER', equity: 'COMPTE', info: 'INFO' };

// Annonces économiques (Forex Factory) : traduction des intitulés courants.
const EVT = {
  'Non-Farm Employment Change': 'Créations d\'emplois non agricoles (NFP)',
  'ADP Non-Farm Employment Change': 'Emplois privés ADP',
  'Unemployment Rate': 'Taux de chômage',
  'Unemployment Claims': 'Inscriptions hebdo. au chômage',
  'Average Hourly Earnings m/m': 'Salaire horaire moyen m/m',
  'CPI m/m': 'Inflation (IPC) m/m', 'CPI y/y': 'Inflation (IPC) a/a', 'Core CPI m/m': 'Inflation sous-jacente (IPC) m/m',
  'PPI m/m': 'Prix à la production m/m', 'Core PPI m/m': 'Prix à la production sous-jacents m/m',
  'Core PCE Price Index m/m': 'Indice PCE sous-jacent m/m', 'PCE Price Index m/m': 'Indice PCE m/m',
  'Federal Funds Rate': 'Taux directeur de la Fed', 'FOMC Statement': 'Communiqué du FOMC',
  'FOMC Press Conference': 'Conférence de presse du FOMC', 'FOMC Meeting Minutes': 'Compte rendu du FOMC',
  'FOMC Economic Projections': 'Projections économiques du FOMC',
  'Advance GDP q/q': 'PIB (estimation préliminaire) t/t', 'Prelim GDP q/q': 'PIB (2e estimation) t/t', 'Final GDP q/q': 'PIB (définitif) t/t',
  'Retail Sales m/m': 'Ventes au détail m/m', 'Core Retail Sales m/m': 'Ventes au détail hors auto m/m',
  'ISM Manufacturing PMI': 'Indice ISM manufacturier', 'ISM Services PMI': 'Indice ISM des services',
  'JOLTS Job Openings': 'Offres d\'emploi JOLTS', 'CB Consumer Confidence': 'Confiance des consommateurs (CB)',
  'Prelim UoM Consumer Sentiment': 'Moral des ménages Michigan (prélim.)', 'Revised UoM Consumer Sentiment': 'Moral des ménages Michigan (révisé)',
  'Durable Goods Orders m/m': 'Commandes de biens durables m/m', 'Core Durable Goods Orders m/m': 'Commandes de biens durables hors transport m/m',
  'Empire State Manufacturing Index': 'Indice manufacturier Empire State', 'Philly Fed Manufacturing Index': 'Indice manufacturier Fed de Philadelphie',
  'Crude Oil Inventories': 'Stocks de pétrole brut', 'Pending Home Sales m/m': 'Promesses de ventes de logements m/m',
  'Existing Home Sales': 'Ventes de logements anciens', 'New Home Sales': 'Ventes de logements neufs',
  'Building Permits': 'Permis de construire', 'Housing Starts': 'Mises en chantier', 'Trade Balance': 'Balance commerciale',
  'Bank Holiday': 'Jour férié (marchés US)', 'Treasury Currency Report': 'Rapport du Trésor sur les devises',
  'Flash Manufacturing PMI': 'PMI manufacturier (flash)', 'Flash Services PMI': 'PMI des services (flash)',
};
function evTitle(t) {
  if (EVT[t]) return EVT[t];
  const m = /^(.*) Speaks$/.exec(t);
  if (m) return `Discours : ${m[1].replace(/^Fed Chair /, 'président de la Fed ').replace(/^President /, 'président ').replace(/^FOMC Member /, 'membre du FOMC ')}`;
  return t.replace(/ m\/m$/, ' m/m').replace(/ y\/y$/, ' a/a').replace(/ q\/q$/, ' t/t');
}

let token = localStorage.getItem('aurum_token') || '';
let S = null;
let feed = [];
let epic = localStorage.getItem('aurum_epic') || 'GOLD';
let view = 'home';
const candles = { GOLD: [], BTCUSD: [] };
const ui = { posFilter: 'all', jFilter: 'all', posMore: false, pDay: null, pMk: 'all', pEx: 'all', pMore: false };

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
  toast.h = setTimeout(() => { t.hidden = true; }, 3400);
}

function showLogin() {
  $('#login').hidden = false;
  clearTimeout(pollTimer);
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

// ---------------- démarrage et interrogation ----------------
async function boot() {
  try {
    const st = await api('/api/state');
    feed = st.feed || [];
    applyState(st, true);
    if (location.hash === '#calendar') { history.replaceState(null, '', location.pathname); go('calendar'); }
    await loadCandles();
    poll();
  } catch {
    if (!$('#login').hidden) return;
    setConn('err', 'HORS LIGNE');
    setTimeout(boot, 4000);
  }
}

// Chaque interrogation fait aussi tourner un cycle du robot côté serveur.
let pollTimer = 0;
let pollFails = 0;
function poll() {
  clearTimeout(pollTimer);
  pollTimer = setTimeout(async () => {
    if (document.hidden || !$('#login').hidden) return;
    try {
      const st = await api('/api/state');
      pollFails = 0;
      feed = st.feed || feed;
      watchNews();
      applyState(st);
    } catch {
      if (++pollFails > 1) setConn('err', 'RECONNEXION');
    }
    poll();
  }, 2500);
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && (token || S)) boot(); });

async function loadCandles() {
  try {
    const j = await api(`/api/candles/${epic}`);
    candles[epic] = j.candles || [];
    chart.dirty = true;
  } catch { /* on garde l'existant */ }
}
setInterval(() => { if (view === 'home' && !document.hidden) loadCandles(); }, 10e3);

async function refresh(full = false) {
  try { const st = await api('/api/state'); feed = st.feed || feed; applyState(st, full); } catch { /* prochain cycle */ }
}

let raf = 0;
let forceSettings = false;
function applyState(st, full = false) {
  S = st;
  if (full) forceSettings = true;
  if (!raf) raf = requestAnimationFrame(() => { raf = 0; render(); });
}

function setConn(c, txt) {
  const el = $('#conn');
  el.className = `pill ${c}`;
  el.querySelector('span').textContent = txt;
}

// ---------------- rendu général ----------------
function render() {
  if (!S) return;
  const envTxt = S.broker === 'sim' ? 'SIMULATION' : S.env === 'live' ? 'RÉEL' : 'DÉMO';
  const envCls = S.broker === 'sim' ? 'sim' : S.env === 'live' ? 'live' : 'demo';
  setConn(`${S.status === 'running' && !S.error ? 'ok' : 'err'} ${envCls}`, envTxt);
  const n = S.positions.length;
  const b = $('#badgePos');
  b.hidden = !n;
  b.textContent = n > 99 ? '99+' : n;
  liveCandle();
  if (view === 'home') renderHome();
  else if (view === 'exposure') renderExposure();
  else if (view === 'predictions') renderPredictions();
  else if (view === 'history') renderHistory();
  else if (view === 'journal') renderJournal();
  else if (view === 'calendar') renderCalendar();
  else if (view === 'settings' && forceSettings) renderSettings();
  forceSettings = false;
}

function liveCandle() {
  const sym = S.symbols[epic];
  const cs = candles[epic];
  if (!cs.length || !sym.quote) return;
  const mid = (sym.quote.bid + sym.quote.ask) / 2;
  const last = cs[cs.length - 1];
  const minute = Math.floor(Date.now() / 60e3) * 60e3;
  if (minute > last.t && sym.quote.status === 'TRADEABLE') cs.push({ t: minute, o: last.c, h: mid, l: mid, c: mid });
  else if (minute <= last.t || sym.quote.status === 'TRADEABLE') { last.c = mid; last.h = Math.max(last.h, mid); last.l = Math.min(last.l, mid); }
  chart.dirty = true;
}

const robotIds = () => new Set(Object.values(S.symbols).flatMap((s) => [...s.basket.layers.map((l) => l.dealId), ...(s.trend?.pos ? [s.trend.pos.dealId] : []), ...(s.gt?.legs || []).map((l) => l.dealId)]));
const mktOpen = (q) => q?.status === 'TRADEABLE';

// ---------------- Accueil ----------------
function renderHome() {
  const a = S.account;
  // marchés
  $('#mkts').innerHTML = Object.values(S.symbols).map((s) => {
    const q = s.quote;
    const mid = q ? (q.bid + q.ask) / 2 : NaN;
    return `<button class="mkt${s.epic === epic ? ' on' : ''}" data-epic="${s.epic}">
      <div class="t"><b>${MK[s.epic].name}</b><span>${MK[s.epic].pair}</span></div>
      <div class="p num">${fmtN(mid, 2)}</div>
      <div class="s"><i class="dot ${s.enabled ? 'run' : mktOpen(q) ? 'on' : 'off'}"></i>${s.enabled ? 'Robot en marche' : mktOpen(q) ? 'Marché ouvert' : 'Marché fermé'}</div>
    </button>`;
  }).join('');

  // portefeuille
  const usedPct = a.equity > 0 ? (a.margin / a.equity) * 100 : 0;
  const warnMargin = a.available < 0 || usedPct > 80;
  $('#hero').innerHTML = `
    <div class="lbl">Capitaux · ${esc(a.name || 'Compte')}</div>
    <div class="big">${fmtN(a.equity, 2)}<small>${SYM[cur()] || cur()}</small></div>
    <span class="day ${S.todayPnl < 0 ? 'neg' : ''}"><span class="${cls(S.todayPnl)}">${smoney(S.todayPnl)}</span><span class="dim">aujourd'hui · ${S.todayBaskets || 0} panier(s)</span></span>
    <div class="stats">
      <div class="stat"><span>Solde</span><b>${money(a.balance)}</b></div>
      <div class="stat"><span>Flottant</span><b class="${cls(a.floating)}">${smoney(a.floating)}</b></div>
      <div class="stat"><span>Marge libre</span><b class="${a.available < 0 ? 'neg' : ''}">${money(a.available)}</b></div>
    </div>
    <div class="meter"><div class="mh"><span>Marge utilisée</span><span class="num ${warnMargin ? 'neg' : ''}">${money(a.margin)} · ${fmtN(usedPct, 0)} %</span></div>
      <div class="bar ${warnMargin ? 'warn' : ''}"><i style="width:${Math.min(100, usedPct)}%"></i></div></div>
    ${a.available < 0 ? '<div class="alert"><b>Marge libre négative.</b> Les positions ouvertes immobilisent plus que tes capitaux : risque d\'appel de marge, et le courtier refusera les nouveaux ordres.</div>' : ''}`;

  // graphique
  const sym = S.symbols[epic];
  const q = sym.quote;
  $('#chartH').innerHTML = `<div><b>${MK[epic].pair}</b><small>M1</small></div>
    <div class="chips">${q ? `<span class="chip b">${fmtN(q.bid, 2)}</span><span class="chip a">${fmtN(q.ask, 2)}</span><span class="chip">Δ ${fmtN(q.ask - q.bid, 2)}</span>` : ''}</div>`;

  renderRobot();
  renderRadar();
  renderNews();
  const rows = feed.filter((e) => !e.epic || e.epic === epic).slice(-6).reverse();
  $('#feedCard').innerHTML = `<div class="card-h"><h2>Flux en direct</h2><button class="link" data-go="journal">Tout voir</button></div>
    <div class="feed">${rows.map(feedRow).join('') || '<div class="empty">En attente du premier signal…</div>'}</div>`;
  chart.dirty = true;
}

function trendBody(s) {
  const t = s.trend || {};
  const p = t.pos;
  const sg = t.signal;
  const w = t.want;
  let st = 'En veille · attente d\'une cassure';
  if (p) st = `Position ${SIDE(p.dir)} ouverte`;
  else if (w && s.enabled) st = `Entrée ${SIDE(w.dir)} en cours`;
  return `<div class="kv">
      <div><span>État</span><b>${st}</b></div>
      <div><span>Flottant</span><b class="${cls(t.floating)}">${p ? smoney(t.floating) : '—'}</b></div>
      <div><span>${p ? 'Stop' : 'Canal 20 j'}</span><b class="amber">${p ? fmtN(p.stop, 0) : sg ? `${fmtN(sg.ll, 0)} – ${fmtN(sg.hh, 0)}` : '—'}</b></div>
    </div>
    ${p ? `<div class="hint">Entrée ${fmtN(p.level, 0)} · ${fmtN(p.size, 2)} BTC · sortie si la clôture casse le ${p.dir > 0 ? 'plus bas' : 'plus haut'} ${s.cfg.exitDays} j</div>` : ''}`;
}

function gtBody(s) {
  const g = s.gt || {};
  const sg = g.signal;
  const n = g.held || 0;
  const st = n ? `Acheteur · ${fmtN(n, 2)} oz` : sg ? (sg.on ? (s.enabled ? 'Entrée en attente' : 'Tendance haussière · robot arrêté') : 'À plat · tendance baissière') : 'En attente des bougies journalières';
  return `<div class="kv">
      <div><span>État</span><b>${st}</b></div>
      <div><span>Flottant</span><b class="${cls(g.floating)}">${n ? smoney(g.floating) : '—'}</b></div>
      <div><span>EMA ${s.cfg.fast} / ${s.cfg.slow}</span><b class="amber">${sg ? `${fmtN(sg.ef, 0)} / ${fmtN(sg.es, 0)}` : '—'}</b></div>
    </div>
    <div class="hint">Achat quand l'EMA ${s.cfg.fast} journalière passe au-dessus de l'EMA ${s.cfg.slow}, sortie quand elle repasse dessous · taille pour ${s.cfg.volTarget} % de volatilité${sg ? ` (volatilité actuelle ${fmtN(sg.vol * 100, 1)} %, taille visée ${fmtN(sg.target, 2)})` : ''} · évaluation chaque jour à 1 h (Paris)</div>`;
}


function renderRobot() {
  const s = S.symbols[epic];
  const b = s.basket;
  const c = s.cfg;
  const n = b.layers.length;
  const trend = isTrend(s) || isGt(s);
  const cells = trend ? '' : Array.from({ length: c.maxLayers }, (_, i) => {
    const l = b.layers[i];
    const k = l ? (l.dir > 0 ? 'buy' : 'sell') : b.pending && i === n ? 'next' : '';
    return `<i class="${k}">L${i + 1}</i>`;
  }).join('');
  const live = S.env === 'live' && S.broker === 'capital';
  let btn;
  let hint = '';
  if (s.enabled) {
    btn = '<button class="go stop" id="go">■ ARRÊTER LE ROBOT</button>';
    hint = 'Les positions déjà ouvertes resteront gérées jusqu\'à leur clôture.';
  } else if (S.broker === 'capital' && S.hedging === false) {
    btn = '<button class="go lock" id="go">Activer d\'abord le mode couverture</button>';
    hint = 'Obligatoire pour tenir achat et vente en même temps (Réglages).';
  } else if (live && !S.global.liveArmed) {
    btn = '<button class="go lock" id="go">Armer le trading réel pour démarrer</button>';
    hint = 'Sécurité : à faire une fois dans Réglages.';
  } else {
    btn = `<button class="go" id="go">▶ DÉMARRER ${MK[epic].name.toUpperCase()}</button>`;
    if (live) hint = 'Compte réel : les ordres engagent ton argent.';
  }
  $('#robot').innerHTML = `
    <div class="card-h"><h2>Robot ${MK[epic].name}</h2><span class="state ${s.enabled ? 'on' : ''}"><i class="dot ${s.enabled ? 'run' : ''}"></i>${s.enabled ? 'EN MARCHE' : 'ARRÊTÉ'}</span></div>
    <div class="seg" data-quick="mode">
      ${modeOpts(epic).map(([v, t]) => `<button class="${c.mode === v ? 'on' : ''}" data-v="${v}">${t}</button>`).join('')}
    </div>
    ${isGt(s) ? gtBody(s) : trend ? trendBody(s) : `<div class="layers">${cells}</div>
    <div class="kv">
      <div><span>État</span><b>${PHASE[b.phase] || esc(b.phase)}</b></div>
      <div><span>Flottant</span><b class="${cls(b.floating)}">${smoney(b.floating)}</b></div>
      <div><span>Objectif ${TPM[c.tpMode] || ''}</span><b class="amber">+${money(b.target)}</b></div>
    </div>`}
    ${btn}${hint ? `<div class="hint">${hint}</div>` : ''}`;
}

function renderRadar() {
  const s = S.symbols[epic];
  if (isGt(s)) {
    const sg = s.gt?.signal;
    const sig = sg ? (sg.on ? '<span class="pos">▲ TENDANCE HAUSSIÈRE</span>' : '<span class="dim">À PLAT</span>') : '<span class="dim">—</span>';
    const gap = sg ? ((sg.ef - sg.es) / sg.es) * 100 : NaN;
    $('#radar').innerHTML = `<h2>Tendance lente</h2><div class="sig">${sig}</div>
      <div class="gauge"><div class="gh"><span>EMA ${s.cfg.fast}</span><b>${fmtN(sg?.ef, 0)}</b></div></div>
      <div class="gauge"><div class="gh"><span>EMA ${s.cfg.slow}</span><b>${fmtN(sg?.es, 0)}</b></div></div>
      <div class="gauge"><div class="gh"><span>Écart</span><b class="${cls(gap)}">${fin(gap) ? `${gap > 0 ? '+' : ''}${fmtN(gap, 1)} %` : '—'}</b></div></div>
      <div class="gauge"><div class="gh"><span>Volatilité 30 j</span><b>${sg ? `${fmtN(sg.vol * 100, 1)} %` : '—'}</b></div></div>`;
    return;
  }
  if (isTrend(s)) {
    const sg = s.trend?.signal;
    const q = s.quote;
    const mid = q ? (q.bid + q.ask) / 2 : NaN;
    const d = sg?.dir;
    const sig = d > 0 ? '<span class="pos">▲ CASSURE</span>' : d < 0 ? '<span class="neg">▼ CASSURE</span>' : '<span class="dim">PAS DE CASSURE</span>';
    const pos = sg && sg.hh > sg.ll ? ((mid - sg.ll) / (sg.hh - sg.ll)) * 100 : NaN;
    $('#radar').innerHTML = `<h2>Canal ${s.cfg.entryDays} jours</h2><div class="sig">${sig}</div>
      <div class="gauge"><div class="gh"><span>Plus haut</span><b>${fmtN(sg?.hh, 0)}</b></div></div>
      <div class="gauge"><div class="gh"><span>Prix dans le canal</span><b>${fin(pos) ? `${fmtN(pos, 0)} %` : '—'}</b></div><div class="bar"><i style="width:${fin(pos) ? Math.min(100, Math.max(0, pos)) : 0}%"></i></div></div>
      <div class="gauge"><div class="gh"><span>Plus bas</span><b>${fmtN(sg?.ll, 0)}</b></div></div>
      <div class="gauge"><div class="gh"><span>ATR 20 j</span><b>${fmtN(sg?.atr, 0)}</b></div></div>`;
    return;
  }
  const i = s.ind || {};
  const dir = s.basket.signal?.dir;
  const sig = dir > 0 ? '<span class="pos">▲ ACHAT</span>' : dir < 0 ? '<span class="neg">▼ VENTE</span>' : '<span class="dim">ATTENTE</span>';
  const g = (label, v, max, d = 1) => `<div class="gauge"><div class="gh"><span>${label}</span><b>${fmtN(v, d)}</b></div><div class="bar"><i style="width:${fin(v) ? Math.min(100, (v / max) * 100) : 0}%"></i></div></div>`;
  $('#radar').innerHTML = `<h2>Radar</h2><div class="sig">${sig}</div>
    ${g(`ADX (min ${s.cfg.adxMin})`, i.adx, 60)}${g('DI+', i.pdi, 60)}${g('DI−', i.ndi, 60)}`;
}

function countdown(t) {
  const s = Math.max(0, Math.floor((t - Date.now()) / 1000));
  const d = Math.floor(s / 86400);
  const h = `${pad(Math.floor((s % 86400) / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
  return d ? `${d} j ${pad(Math.floor((s % 86400) / 3600))} h ${pad(Math.floor((s % 3600) / 60))}` : h;
}
function renderNews() {
  const c = S.calendar;
  const guard = S.symbols[epic].cfg.newsGuard;
  let body;
  if (c.block) body = `<div class="cd blk">BLOQUÉ</div><p>${esc(evTitle(c.block.title))}</p>`;
  else if (c.next) body = `<div class="cd" data-cd="${c.next.time}">${countdown(c.next.time)}</div><p>${esc(evTitle(c.next.title))}</p>`;
  else body = `<div class="cd dim">—</div><p>${c.error ? 'Calendrier indisponible' : 'Aucune annonce majeure à venir cette semaine'}</p>`;
  $('#news').innerHTML = `<h2>Annonces ${guard ? '<span class="cyan" title="Garde active">●</span>' : '<span class="dim">· off</span>'}</h2>${body}`;
}
setInterval(() => { $$('[data-cd]').forEach((el) => { el.textContent = countdown(+el.dataset.cd); }); }, 1000);

function feedRow(e) {
  return `<div class="fr ${esc(e.kind)}"><time>${hms(e.t)}</time><span>${e.epic ? `<i class="tag">${MK[e.epic]?.short || e.epic}</i>` : ''}${esc(e.text)}</span></div>`;
}

// ---------------- Exposition ----------------
function renderExposure() {
  const ids = robotIds();
  const all = [...S.positions].sort((x, y) => (y.time || 0) - (x.time || 0));
  const list = all.filter((p) => ui.posFilter === 'all' || (ui.posFilter === 'bot' ? ids.has(p.dealId) : !ids.has(p.dealId)));
  const nBot = all.filter((p) => ids.has(p.dealId)).length;
  const byMk = Object.keys(MK).map((k) => {
    const ps = all.filter((p) => p.epic === k);
    const net = ps.reduce((a, p) => a + p.dir * p.size, 0);
    const pl = ps.reduce((a, p) => a + p.upl, 0);
    return `<div class="stat"><span>${MK[k].name} · ${ps.length} pos.</span><b class="${cls(pl)}">${smoney(pl)}</b><span>net ${net >= 0 ? '+' : ''}${fmtN(net, 2)}</span></div>`;
  }).join('');
  const pl = all.reduce((a, p) => a + p.upl, 0);
  const shown = ui.posMore ? list : list.slice(0, 30);
  const baskets = Object.values(S.symbols).map(basketCard).join('');
  $('#v-exposure').innerHTML = `
    <div class="vh"><h1>Exposition</h1><span>${all.length} position(s)</span></div>
    <div class="kpis"><div class="stat"><span>Total flottant</span><b class="${cls(pl)}">${smoney(pl)}</b></div>${byMk}</div>
    <div class="sec">Paniers du robot</div>
    ${baskets}
    <div class="sec">Positions du compte</div>
    <div class="filters" data-f="pos">
      <button data-v="all" class="${ui.posFilter === 'all' ? 'on' : ''}">Toutes (${all.length})</button>
      <button data-v="bot" class="${ui.posFilter === 'bot' ? 'on' : ''}">Robot (${nBot})</button>
      <button data-v="ext" class="${ui.posFilter === 'ext' ? 'on' : ''}">Externes (${all.length - nBot})</button>
    </div>
    ${(() => {
      const nWin = list.filter((p) => p.upl > 0).length;
      const gain = list.filter((p) => p.upl > 0).reduce((a, p) => a + p.upl, 0);
      const tot = list.reduce((a, p) => a + p.upl, 0);
      const lab = { all: '', bot: 'du robot', ext: 'externes' }[ui.posFilter];
      return list.length ? `<div class="closebar">
        <button class="btn win" data-act="bulk" data-which="win" ${nWin ? '' : 'disabled'}><b>Clôturer les gains</b><small>${nWin} position(s) ${lab} · ${smoney(gain)}</small></button>
        <button class="btn danger" data-act="bulk" data-which="all"><b>Tout clôturer</b><small>${list.length} position(s) ${lab} · ${smoney(tot)}</small></button>
      </div>` : '';
    })()}
    ${all.length - nBot > 0 ? '<div class="alert gold">Les positions <b>externes</b> n\'ont pas été ouvertes par AURUM X4 (autre robot ou trade manuel). Le robot ne les gère pas.</div>' : ''}
    <div class="card"><div class="list">${shown.map((p) => posCard(p, ids.has(p.dealId))).join('') || '<div class="empty">Aucune position</div>'}</div>
      ${list.length > shown.length ? `<button class="more" data-act="more">Afficher les ${list.length - shown.length} autres</button>` : ''}</div>`;
}

function basketCard(s) {
  if (isGt(s)) {
    const g = s.gt || {};
    const avg = g.legs?.length ? g.legs.reduce((a, l) => a + l.level * l.size, 0) / g.held : NaN;
    return `<div class="card">
    <div class="card-h"><h2>${MK[s.epic].name} · Tendance lente</h2><span class="state ${s.enabled ? 'on' : ''}">${s.enabled ? 'EN MARCHE' : 'ARRÊTÉ'}</span></div>
    ${g.held ? `<div class="kv" style="margin-top:0">
      <div><span>Sens</span><b>ACHAT</b></div>
      <div><span>Taille</span><b>${fmtN(g.held, 2)}</b></div>
      <div><span>Flottant</span><b class="${cls(g.floating)}">${smoney(g.floating)}</b></div>
      <div><span>Prix moyen</span><b>${fmtN(avg, 2)}</b></div>
      <div><span>Positions</span><b>${g.legs.length}</b></div>
      <div><span>Stop</span><b class="${g.legs.some((l) => l.trailed) ? 'amber' : ''}">${g.legs.some((l) => l.trailed) ? `suiveur ${fmtN(Math.max(...g.legs.filter((l) => l.trailed).map((l) => l.stop)), 2)}` : 'sortie sur croisement'}</b></div>
    </div>
    <button class="btn red" style="margin-top:12px" data-act="closeall" data-epic="${s.epic}">Clôturer la position ${MK[s.epic].name}</button>` : `<div class="empty" style="padding:8px 0 2px">Aucune position · ${g.signal?.on ? 'tendance haussière' : 'attente du croisement haussier EMA 50 / 200'}</div>`}
  </div>`;
  }
  if (isTrend(s)) {
    const p = s.trend?.pos;
    return `<div class="card">
    <div class="card-h"><h2>${MK[s.epic].name} · Tendance</h2><span class="state ${s.enabled ? 'on' : ''}">${s.enabled ? 'EN MARCHE' : 'ARRÊTÉ'}</span></div>
    ${p ? `<div class="kv" style="margin-top:0">
      <div><span>Sens</span><b>${SIDE(p.dir)}</b></div>
      <div><span>Taille</span><b>${fmtN(p.size, 2)}</b></div>
      <div><span>Flottant</span><b class="${cls(s.trend.floating)}">${smoney(s.trend.floating)}</b></div>
      <div><span>Entrée</span><b>${fmtN(p.level, 0)}</b></div>
      <div><span>Stop</span><b class="amber">${fmtN(p.stop, 0)}</b></div>
      <div><span>Stop</span><b>${p.brokerStop ? 'chez le courtier' : 'virtuel'}</b></div>
    </div>
    <button class="btn red" style="margin-top:12px" data-act="closeall" data-epic="${s.epic}">Clôturer la position ${MK[s.epic].name}</button>` : '<div class="empty" style="padding:8px 0 2px">Aucune position · attente d\'une cassure du canal</div>'}
  </div>`;
  }
  const b = s.basket;
  const net = b.layers.reduce((a, l) => a + l.dir * l.size, 0);
  return `<div class="card">
    <div class="card-h"><h2>${MK[s.epic].name} · ${PHASE[b.phase] || esc(b.phase)}</h2><span class="state ${s.enabled ? 'on' : ''}">${s.enabled ? 'EN MARCHE' : 'ARRÊTÉ'}</span></div>
    <div class="kv" style="margin-top:0">
      <div><span>Flottant</span><b class="${cls(b.floating)}">${smoney(b.floating)}</b></div>
      <div><span>Objectif</span><b class="amber">+${money(b.target)}</b></div>
      <div><span>Expo. nette</span><b>${net >= 0 ? '+' : ''}${fmtN(net, 2)}</b></div>
      <div><span>Zone</span><b>${b.zone ? fmtN(b.zone, 2) : '—'}</b></div>
      <div><span>Couches</span><b>${b.layers.length} / ${s.cfg.maxLayers}</b></div>
      <div><span>Corrections</span><b>${b.fixes || 0}</b></div>
    </div>
    <div class="list">
      ${b.layers.map((l) => `<div class="li"><div class="m"><b>L${l.layer} <span class="badge ${l.dir > 0 ? 'buy' : 'sell'}">${SIDE(l.dir)}</span> ${fmtN(l.size, l.size < 1 ? 2 : 0)}</b><small>à ${fmtN(l.level, 2)} · ${hms(l.time)}</small></div><div class="v dim">#${esc(String(l.dealId).slice(-6))}</div></div>`).join('')}
      ${b.pending ? `<div class="li"><div class="m"><b class="amber">L${b.pending.layer} ${SIDE(b.pending.dir)} STOP ${fmtN(b.pending.size, b.pending.size < 1 ? 2 : 0)}</b><small>en attente à ${fmtN(b.pending.level, 2)}${b.pending.orderId ? ' · ordre chez le courtier' : ' · surveillance virtuelle'}</small></div><div class="v dim">Garde</div></div>` : ''}
      ${!b.layers.length && !b.pending ? '<div class="empty" style="padding:8px 0 2px">Aucune couche ouverte</div>' : ''}
    </div>
    ${b.layers.length ? `<button class="btn red" style="margin-top:12px" data-act="closeall" data-epic="${s.epic}">Clôturer le panier ${MK[s.epic].name}</button>` : ''}
  </div>`;
}

function posCard(p, mine) {
  const q = S.symbols[p.epic]?.quote;
  const now = fin(p.dir > 0 ? p.bid : p.ask) ? (p.dir > 0 ? p.bid : p.ask) : q ? (p.dir > 0 ? q.bid : q.ask) : NaN;
  return `<div class="pcard">
    <i class="side ${p.dir > 0 ? '' : 'sell'}"></i>
    <div class="m" style="flex:1;min-width:0"><b>${MK[p.epic]?.name || esc(p.epic)} <span class="badge ${p.dir > 0 ? 'buy' : 'sell'}">${SIDE(p.dir)}</span> ${fmtN(p.size, p.size < 1 ? 2 : 0)} <span class="badge ${mine ? 'bot' : 'ext'}">${mine ? 'ROBOT' : 'EXTERNE'}</span></b>
      <small class="num">${fmtN(p.level, 2)} → ${fmtN(now, 2)} · ${p.time ? `${dmy(p.time)} ${hm(p.time)}` : ''}</small></div>
    <div class="v ${cls(p.upl)}">${smoney(p.upl)}</div>
    <button class="xbtn" data-close="${esc(p.dealId)}" aria-label="Clôturer">✕</button>
  </div>`;
}

// ---------------- Prédictions ----------------
const EXEC = {
  executed: ['EXÉCUTÉ', 'ok'], margin: ['BLOQUÉ · MARGE', 'mrg'], refused: ['REFUSÉ', 'mrg'],
  off: ['ROBOT ARRÊTÉ', 'off'], halted: ['ARRÊT JOURNALIER', 'warn'], missed: ['NON SUIVI', 'warn'],
};
const EXEC_WHY = {
  executed: 'Ordre passé en réel par AURUM X4.',
  margin: 'Ordre impossible : marge trop serrée sur le compte Capital.com.',
  refused: 'Ordre refusé par Capital.com.',
  off: 'Non lancé en réel : robot arrêté.',
  halted: 'Non lancé : perte journalière maximale atteinte.',
  missed: 'Signal vu par le robot fantôme mais pas lancé en réel au même moment.',
};
const CLOSE = { tp: 'objectif atteint', maxloss: 'perte max. du panier', exit: 'sortie de tendance', stop: 'stop touché', abandon: 'abandonnée (changement de mode)', time: 'clôture de 20 h UTC', be: 'stop à l\'entrée' };
const EXF = { all: () => true, executed: (p) => p.exec === 'executed', margin: (p) => p.exec === 'margin' || p.marginShort, skipped: (p) => ['off', 'halted', 'missed', 'refused'].includes(p.exec) };
const usd = (v, d = 2) => (fin(v) ? `${v > 0 ? '+' : v < 0 ? '−' : ''}${fmtN(Math.abs(v), d)}\u00a0$` : '—');
const dkey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const dur = (ms) => { const m = Math.round(ms / 60e3); return m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h ${pad(m % 60)}` : `${Math.floor(m / 1440)} j ${Math.floor((m % 1440) / 60)} h`; };
const rate = (list) => { const c = list.filter((p) => p.closedAt && fin(p.profit)); return c.length ? (c.filter((p) => p.profit > 0).length / c.length) * 100 : NaN; };
const tone = (pct) => (!fin(pct) ? 'none' : pct >= 60 ? 'pos' : pct >= 45 ? 'mid' : 'neg');

function dial(pct, label) {
  const R0 = 92, C = 2 * Math.PI * R0, span = 0.75; // arc de 270°
  const off = C * (1 - span * (fin(pct) ? pct / 100 : 0));
  const ticks = Array.from({ length: 11 }, (_, i) => {
    const a = (135 + i * 27) * Math.PI / 180;
    return `<line class="tick" x1="${115 + Math.cos(a) * 106}" y1="${115 + Math.sin(a) * 106}" x2="${115 + Math.cos(a) * (i % 5 ? 110 : 114)}" y2="${115 + Math.sin(a) * (i % 5 ? 110 : 114)}"/>`;
  }).join('');
  return `<div class="dial ${tone(pct)}"><svg viewBox="0 0 230 230">
    <defs>
      <linearGradient id="gPos" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#3de0ff"/><stop offset="1" stop-color="#2ef2a0"/></linearGradient>
      <linearGradient id="gMid" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#ff9f43"/><stop offset="1" stop-color="#f5c056"/></linearGradient>
      <linearGradient id="gNeg" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#8b6cff"/><stop offset="1" stop-color="#ff4d6d"/></linearGradient>
    </defs>
    ${ticks}
    <circle class="trk" cx="115" cy="115" r="${R0}" stroke-dasharray="${C * span} ${C}" transform="rotate(135 115 115)"/>
    <circle class="arc" cx="115" cy="115" r="${R0}" stroke-dasharray="${C} ${C}" stroke-dashoffset="${off}" transform="rotate(135 115 115)"/>
  </svg><div class="c"><b>${fin(pct) ? Math.round(pct) : '—'}${fin(pct) ? '<small>%</small>' : ''}</b><span>${label}</span></div></div>`;
}

function predCard(p) {
  const [lab, c] = EXEC[p.exec] || [p.exec, 'off'];
  const open = !p.closedAt;
  const v = open ? p.floating : p.profit;
  const basket = !['trend', 'gtrend'].includes(p.mode);
  const why = [EXEC_WHY[p.exec]];
  if (p.note && p.exec !== 'executed' || p.note && p.marginShort) why.push(p.note);
  if (fin(p.marginFree)) why.push(`Marge libre au signal ${fmtN(p.marginFree, 2)} · requise ≈ ${fmtN(p.marginNeed, 2)}${p.marginShort ? ' → insuffisante' : ' → suffisante'}`);
  return `<div class="prd">
    <div class="r1"><div><b>${MK[p.epic]?.name || esc(p.epic)} <span class="badge ${p.dir > 0 ? 'buy' : 'sell'}">${SIDE(p.dir)}</span> <span class="badge ${open ? 'run' : c}">${open ? 'EN COURS' : lab}</span></b>
      <div class="meta">${MODE[p.mode] || esc(p.mode)} · ${fmtN(p.size, p.size < 1 ? 2 : 0)}${basket ? ` · ${p.layers} couche(s)` : ''}${p.strat ? ` · setup ${p.strat} (${STRAT[p.strat]}) · ${p.layers} TP` : ''}<br>
      ${dmy(p.openedAt)} ${hm(p.openedAt)} → ${open ? 'en cours' : `${dmy(p.closedAt)} ${hm(p.closedAt)}`} (${dur((p.closedAt || Date.now()) - p.openedAt)})<br>
      Entrée ${fmtN(p.entry, 2)}${open ? '' : ` → sortie ${fmtN(p.exit, 2)} · ${CLOSE[p.closeReason] || esc(p.closeReason || '')}`}</div></div>
      <div class="v ${cls(v)}">${usd(v)}<small>${open ? 'flottant' : 'résultat'}</small></div></div>
    ${open ? `<div class="meta">Statut réel : <b class="${c === 'mrg' ? 'neg' : ''}">${lab}</b></div>` : ''}
    <div class="why ${p.exec === 'margin' || p.marginShort ? 'neg' : ''}">${why.map(esc).join('<br>')}</div>
  </div>`;
}

function renderPredictions() {
  const all = (S.preds || []).filter((p) => ui.pMk === 'all' || p.epic === ui.pMk);
  const todayK = dkey(Date.now());
  const byDay = {};
  for (const p of all) (byDay[dkey(p.closedAt || p.openedAt)] ||= []).push(p);
  const keys = [...new Set([todayK, ...Object.keys(byDay)])].sort().reverse().slice(0, 30);
  if (!ui.pDay || !keys.includes(ui.pDay)) ui.pDay = todayK;
  const dayList = byDay[ui.pDay] || [];
  const closed = dayList.filter((p) => p.closedAt && fin(p.profit));
  const wins = closed.filter((p) => p.profit > 0);
  const pnl = closed.reduce((a, p) => a + p.profit, 0);
  const openN = all.filter((p) => !p.closedAt).length;
  const mrg = dayList.filter(EXF.margin);
  const mrgPnl = mrg.filter((p) => p.closedAt && fin(p.profit)).reduce((a, p) => a + p.profit, 0);
  const pct = rate(dayList);
  // depuis le début
  const allC = all.filter((p) => p.closedAt && fin(p.profit));
  const allM = all.filter(EXF.margin);
  const allMp = allM.filter((p) => p.closedAt && fin(p.profit)).reduce((a, p) => a + p.profit, 0);
  const list = dayList.filter(EXF[ui.pEx]).sort((x, y) => (y.closedAt || y.openedAt) - (x.closedAt || x.openedAt));
  const shown = ui.pMore ? list : list.slice(0, 40);
  const dayLab = (k) => (k === todayK ? 'Aujourd\'hui' : new Date(`${k}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric' }));
  const f = (grp, k, t) => `<button data-v="${k}" class="${ui[grp] === k ? 'on' : ''}">${t}</button>`;
  $('#v-predictions').innerHTML = `
    <div class="vh"><h1>Prédictions</h1><span>robot fantôme</span></div>
    <div class="filters" data-f="pMk">${f('pMk', 'all', 'Or + Bitcoin')}${f('pMk', 'GOLD', 'Or')}${f('pMk', 'BTCUSD', 'Bitcoin')}</div>
    <div class="days" data-days>${keys.map((k) => { const r = rate(byDay[k] || []); return `<button data-day="${k}" class="${k === ui.pDay ? 'on' : ''}"><small>${dayLab(k)}</small><b class="${tone(r) === 'mid' ? 'gold' : tone(r)}">${fin(r) ? `${Math.round(r)} %` : '—'}</b></button>`; }).join('')}</div>
    <div class="card">
      ${dial(pct, ui.pDay === todayK ? 'réussite du jour' : 'réussite')}
      <div class="kpis">
        <div class="stat"><span>Clôturés</span><b>${closed.length}</b></div>
        <div class="stat"><span>Gagnants</span><b class="pos">${wins.length}</b></div>
        <div class="stat"><span>Perdants</span><b class="neg">${closed.length - wins.length}</b></div>
      </div>
      <div class="kpis" style="margin-top:8px">
        <div class="stat"><span>Résultat</span><b class="${cls(pnl)}">${usd(pnl)}</b></div>
        <div class="stat"><span>Bloqués marge</span><b class="${mrg.length ? 'neg' : ''}">${mrg.length}</b></div>
        <div class="stat"><span>En cours</span><b class="cyan">${openN}</b></div>
      </div>
      ${mrg.length ? `<div class="alert" style="margin-top:12px"><b>${mrg.length} trade(s) bloqué(s) ou menacé(s) par la marge</b> ce jour : résultat ${usd(mrgPnl)} ${mrgPnl >= 0 ? 'manqué' : 'évité'}.</div>` : ''}
    </div>
    <div class="sec">Depuis le début</div>
    <div class="kpis">
      <div class="stat"><span>Trades</span><b>${allC.length}</b><span>réussite ${fin(rate(all)) ? `${Math.round(rate(all))} %` : '—'}</span></div>
      <div class="stat"><span>Résultat</span><b class="${cls(allC.reduce((a, p) => a + p.profit, 0))}">${usd(allC.reduce((a, p) => a + p.profit, 0), 0)}</b></div>
      <div class="stat"><span>Marge</span><b class="${allM.length ? 'neg' : ''}">${allM.length}</b><span>${allM.length ? `${usd(allMp, 0)} ${allMp >= 0 ? 'manqués' : 'évités'}` : 'aucun blocage'}</span></div>
    </div>
    <div class="sec">Trades ${ui.pDay === todayK ? 'du jour' : `du ${dayLab(ui.pDay)}`}</div>
    <div class="filters" data-f="pEx">${f('pEx', 'all', 'Tous')}${f('pEx', 'executed', 'Exécutés')}${f('pEx', 'margin', 'Bloqués marge')}${f('pEx', 'skipped', 'Non lancés')}</div>
    <div class="card"><div class="list">${shown.map(predCard).join('') || '<div class="empty">Aucun trade prédit pour ce jour.<br>Le robot fantôme suit les signaux de la stratégie de chaque marché, même robot arrêté.</div>'}</div>
      ${list.length > shown.length ? `<button class="more" data-act="pmore">Afficher les ${list.length - shown.length} autres</button>` : ''}</div>
    <div class="note">Robot fantôme : mêmes stratégies et réglages que tes robots, rejoués sur les prix réels Capital.com avec des ordres virtuels, qu'ils soient en marche ou non. Résultats en dollars (unités de prix × taille), écart achat/vente inclus, sans glissement ni frais de financement. Marge requise estimée : or 5 %, bitcoin 50 % de la valeur. Une prédiction n'est pas une garantie.</div>`;
}

// ---------------- Historique ----------------
function renderHistory() {
  const h = S.history;
  const wins = h.filter((x) => x.profit > 0).length;
  const total = h.reduce((a, x) => a + x.profit, 0);
  const best = h.length ? Math.max(...h.map((x) => x.profit)) : NaN;
  $('#v-history').innerHTML = `
    <div class="vh"><h1>Historique</h1><span>paniers clôturés</span></div>
    <div class="kpis">
      <div class="stat"><span>Paniers</span><b>${h.length}</b></div>
      <div class="stat"><span>Réussite</span><b>${h.length ? Math.round((wins / h.length) * 100) : 0} %</b></div>
      <div class="stat"><span>Résultat</span><b class="${cls(total)}">${smoney(total)}</b></div>
    </div>
    <div class="kpis">
      <div class="stat"><span>Aujourd'hui</span><b class="${cls(S.todayPnl)}">${smoney(S.todayPnl)}</b></div>
      <div class="stat"><span>Gagnants</span><b class="pos">${wins}</b></div>
      <div class="stat"><span>Meilleur</span><b class="pos">${fin(best) ? smoney(best) : '—'}</b></div>
    </div>
    <div class="card"><div class="list">
      ${[...h].reverse().map((x) => `<div class="li"><div class="m"><b>${MK[x.epic]?.name || esc(x.epic)} · ${x.layers} couche(s)</b><small>${dmy(x.t)} ${hm(x.t)} · ${REASON[x.reason] || esc(x.reason)}</small></div><div class="v ${cls(x.profit)}">${smoney(x.profit)}</div></div>`).join('')
        || '<div class="empty">Aucun panier clôturé pour l\'instant.<br>Les résultats du robot s\'afficheront ici.</div>'}
    </div></div>`;
}

// ---------------- Journal ----------------
const JF = { all: () => true, GOLD: (e) => e.epic === 'GOLD', BTCUSD: (e) => e.epic === 'BTCUSD', order: (e) => ['order', 'tp', 'stop', 'zone', 'guard'].includes(e.kind), alert: (e) => ['warn', 'error', 'news', 'stop'].includes(e.kind) };
function renderJournal() {
  const rows = feed.filter(JF[ui.jFilter]).slice(-200).reverse();
  const f = (k, t) => `<button data-v="${k}" class="${ui.jFilter === k ? 'on' : ''}">${t}</button>`;
  $('#v-journal').innerHTML = `
    <div class="vh"><h1>Journal</h1><span>${feed.length} évènement(s)</span></div>
    <div class="filters" data-f="j">${f('all', 'Tout')}${f('GOLD', 'Or')}${f('BTCUSD', 'Bitcoin')}${f('order', 'Ordres')}${f('alert', 'Alertes')}</div>
    <div class="card"><div class="feed">${rows.map(feedRow).join('') || '<div class="empty">Rien à afficher</div>'}</div></div>`;
}

// ---------------- Calendrier ----------------
const pushable = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const standalone = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
let pushHere = null; // cet appareil est-il abonné ? (vérifié une fois)
async function checkPushHere() {
  if (!pushable()) return (pushHere = false);
  try { const reg = await navigator.serviceWorker.ready; pushHere = !!(await reg.pushManager.getSubscription()) && Notification.permission === 'granted'; } catch { pushHere = false; }
  render();
}
function evRow(e, now) {
  const past = e.time <= now;
  const left = past ? Math.max(0, e.time + 48 * 3600e3 - now) : 0;
  return `<div class="li ev${past ? ' past' : ''}${e.impact === 'high' && !past && e.time - now < 3600e3 ? ' soon' : ''}"><span class="ev-time">${hm(e.time)}</span><div class="m"><b>${esc(evTitle(e.title))} <span class="badge ${e.impact === 'high' ? 'hi' : 'md'}">${e.impact === 'high' ? 'FORT' : 'MOYEN'}</span></b>
    <small>précédent ${esc(e.prev || '—')} · prévu ${esc(e.fcst || '—')}${e.act ? ` · réel ${esc(e.act)}` : ''}${past ? ` · s'efface dans ${Math.ceil(left / 3600e3)} h` : ''}</small></div></div>`;
}
function evList(list, now) {
  let last = '';
  return list.map((e) => {
    const d = dayName(e.time);
    const head = d !== last ? `<div class="day-h">${d}</div>` : '';
    last = d;
    return head + evRow(e, now);
  }).join('');
}
function renderCalendar() {
  const c = S.calendar;
  const g = S.global;
  const now = Date.now();
  const all = c.all || c.events;
  const next = all.filter((e) => e.time > now);
  const past = all.filter((e) => e.time <= now && e.time > now - 48 * 3600e3).reverse();
  if (pushHere === null) { pushHere = false; checkPushHere(); }
  const canPush = pushable();
  const devHint = !canPush
    ? (/iPhone|iPad/.test(navigator.userAgent) && !standalone()
      ? 'Sur iPhone, les notifications ne marchent que depuis l\'icône de l\'écran d\'accueil : Safari → Partager → « Sur l\'écran d\'accueil », puis ouvre AURUM X4 depuis l\'icône.'
      : 'Ce navigateur ne gère pas les notifications push.')
    : pushHere ? 'Cet appareil reçoit les alertes.' : 'Cet appareil ne reçoit pas encore les alertes.';
  $('#v-calendar').innerHTML = `
    <div class="vh"><h1>Calendrier</h1><span>annonces USD</span></div>
    <div class="card mini" style="padding:16px">
      <h2>${c.block ? 'Entrées bloquées' : 'Prochaine annonce majeure'}</h2>
      ${c.block ? `<div class="cd blk">BLOQUÉ</div><p>${esc(evTitle(c.block.title))}</p>` : c.next ? `<div class="cd" data-cd="${c.next.time}">${countdown(c.next.time)}</div><p>${esc(evTitle(c.next.title))} · ${dayName(c.next.time)} à ${hm(c.next.time)}</p>` : '<div class="cd dim">—</div><p>Aucune annonce à fort impact d\'ici la fin de la semaine.</p>'}
    </div>
    <div class="sec">Alertes des annonces majeures</div>
    <div class="card set">
      <div class="it"><label>Alertes instantanées<small>Notification à la minute officielle de publication de chaque annonce USD à FORT impact</small></label><label class="sw"><input type="checkbox" data-news="1" ${g.newsAlerts ? 'checked' : ''}><span></span></label></div>
      <div class="it"><label>Cet appareil<small>${devHint} ${c.devices ? `· ${c.devices} appareil(s) abonné(s)` : ''}</small></label></div>
      <div class="it"><label>Chiffre réel dans l'alerte<small>Lu à la source officielle dès la publication : inflation CPI, PPI, emplois NFP, chômage, salaires, JOLTS (BLS) et taux de la Fed. ${c.src ? `Sources : BLS ${c.src.bls === 'ok' ? '✓' : '✗'}${c.src.key ? ' (clé)' : ''} · FRED ${c.src.fred === 'ok' ? '✓' : '✗'} · Fed ${c.src.fed === 'ok' ? '✓' : '✗'}` : 'Vérification des sources au prochain cycle.'}</small></label></div>
      ${canPush ? `<div class="pushbar">
        <button class="btn ${pushHere ? '' : 'glow'}" data-act="push-on">${pushHere ? 'Réactiver sur cet appareil' : 'Activer les notifications'}</button>
        <button class="btn" data-act="push-test" ${c.devices ? '' : 'disabled'}>Envoyer un test</button>
      </div>` : ''}
    </div>
    ${c.error ? `<div class="alert">Calendrier indisponible : ${esc(c.error)}</div>` : ''}
    <div class="alert info">La <b>garde des annonces</b> bloque toute nouvelle entrée ${g.newsBefore} min avant et ${g.newsAfter} min après chaque annonce USD à <b>fort</b> impact. Les paniers déjà ouverts restent gérés.</div>
    <div class="sec">À venir</div>
    <div class="card"><div class="list">${evList(next, now) || '<div class="empty">Aucune annonce à venir cette semaine</div>'}</div></div>
    <div class="sec">Déjà publiées · effacées après 48 h</div>
    <div class="card"><div class="list">${evList(past, now) || '<div class="empty">Aucune annonce publiée ces dernières 48 h</div>'}</div></div>`;
}

async function pushOn() {
  if (!pushable()) return toast('Notifications indisponibles sur ce navigateur', true);
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return toast('Notifications refusées : autorise-les dans Réglages iPhone → Notifications → AURUM X4', true);
  const { publicKey } = await api('/api/push/key');
  const raw = Uint8Array.from(atob(publicKey.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - publicKey.length % 4) % 4)), (ch) => ch.charCodeAt(0));
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (sub && btoa(String.fromCharCode(...new Uint8Array(sub.options?.applicationServerKey || []))) !== btoa(String.fromCharCode(...raw))) { await sub.unsubscribe(); sub = null; }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw });
  await api('/api/push/subscribe', { subscription: sub.toJSON() });
  if (!S.global.newsAlerts) await api('/api/global', { newsAlerts: true });
  pushHere = true;
  toast('Notifications activées sur cet appareil');
  refresh();
}

// alerte visible aussi quand l'app est ouverte
let lastNews = 0;
function watchNews() {
  const n = feed.filter((e) => e.kind === 'news').pop();
  if (!n) return;
  if (lastNews && n.t > lastNews) { toast(n.text); haptic(); }
  lastNews = Math.max(lastNews, n.t);
}
navigator.serviceWorker?.addEventListener('message', (e) => { if (e.data?.go) go(e.data.go); });

// ---------------- Réglages ----------------
function field(k, label, v, step = 'any', hint = '', attr = 'data-cfg') {
  return `<div class="it"><label>${label}${hint ? `<small>${hint}</small>` : ''}</label><input type="number" inputmode="decimal" step="${step}" ${attr}="${k}" value="${esc(v)}"></div>`;
}
function toggle(k, label, v, hint = '') {
  return `<div class="it"><label>${label}${hint ? `<small>${hint}</small>` : ''}</label><label class="sw"><input type="checkbox" data-cfg="${k}" ${v ? 'checked' : ''}><span></span></label></div>`;
}
function seg(k, opts, v) {
  return `<div class="seg" data-seg="${k}">${opts.map(([val, t]) => `<button class="${v === val ? 'on' : ''}" data-v="${val}">${t}</button>`).join('')}</div>`;
}

function renderSettings() {
  const s = S.symbols[epic];
  const c = s.cfg;
  const g = S.global;
  const live = S.env === 'live';
  const C = cur();
  let acct;
  if (S.broker === 'sim') acct = '<div class="alert gold"><b>Mode simulation</b> : prix réels, ordres fictifs, solde virtuel. Renseigne les variables CAPITAL_* sur Vercel pour relier ton compte Capital.com.</div>';
  else if (live) acct = `<div class="alert"><b>Compte RÉEL Capital.com</b> — les ordres engagent ton argent. Une stratégie de couverture à lots croissants peut perdre vite : garde des pertes max. basses.</div>`;
  else acct = '<div class="alert info"><b>Compte DÉMO Capital.com</b> : vrais ordres, argent fictif.</div>';
  $('#v-settings').innerHTML = `
    <div class="vh"><h1>Réglages</h1><span>${MK[epic].name}</span></div>
    <div class="mkts">${Object.keys(MK).map((k) => `<button class="mkt${k === epic ? ' on' : ''}" data-epic="${k}"><div class="t"><b>${MK[k].name}</b><span>${MK[k].pair}</span></div><div class="s">${MODE[S.symbols[k].cfg.mode]}</div></button>`).join('')}</div>

    <div class="sec">Compte</div>
    ${acct}
    <div class="card set">
      <div class="it"><label>Compte<small>${esc(S.account.name || '—')} · ${esc(C)}</small></label><b class="${S.broker === 'sim' ? 'gold' : live ? 'neg' : 'cyan'}">${S.broker === 'sim' ? 'SIMULATION' : live ? 'RÉEL' : 'DÉMO'}</b></div>
      ${S.broker === 'capital' ? `<div class="it"><label>Mode couverture<small>Achat et vente simultanés sur un même marché</small></label>${S.hedging ? '<b class="pos">Activé</b>' : '<button class="btn glow sm" data-act="hedge">Activer</button>'}</div>` : ''}
      ${live ? `<div class="it"><label>Trading réel<small>${g.liveArmed ? 'Le robot peut passer des ordres réels' : 'Sécurité : aucun ordre réel tant que désarmé'}</small></label>${g.liveArmed ? '<button class="btn sm" data-act="disarm">Désarmer</button>' : '<button class="btn red sm" data-act="arm">Armer</button>'}</div>` : ''}
      <div class="it"><label>Édition<small>Toutes les fonctions et stratégies débloquées</small></label><b class="gold">À VIE</b></div>
    </div>

    <div class="sec">Stratégie ${MK[epic].name}</div>
    <div class="card set">
      <div class="it col"><label>Mode</label>${seg('mode', modeOpts(epic), c.mode)}</div>
    </div>
    ${isGt(s) ? `<div class="alert info"><b>Tendance lente</b> : chaque jour à la clôture (1 h, heure de Paris), achat si l'EMA ${c.fast} des clôtures journalières est au-dessus de l'EMA ${c.slow}, sinon à plat (jamais de vente). Taille calculée pour ${c.volTarget} % de volatilité annuelle (levier max. ${c.maxLev}×), ajustée seulement si l'écart dépasse ${c.rebalPct} %. Pas de stop : la sortie se fait au croisement inverse. Environ 1 à 2 entrées par an.</div>
    <div class="alert gold"><b>Backtest or 2020-2026</b> : +6 à +15 %/an selon les réglages (18 variantes sur 18 positives), financement nocturne compris ; baisse max. 14 à 38 %. Surtout gagné en 2024-2025 (+29 %, +62 %) ; 2021 −13 %, 2026 −5 %. Une position longue sur CFD paie des frais de nuit chaque jour.</div>
    <div class="card set">
      ${field('volTarget', 'Volatilité cible (% par an)', c.volTarget, '1', 'Plus haut = position plus grosse')}
      ${field('maxLev', 'Levier maximum (× capitaux)', c.maxLev, '0.5')}
      ${field('fast', 'EMA rapide (jours)', c.fast, '1')}
      ${field('slow', 'EMA lente (jours)', c.slow, '1')}
      ${field('rebalPct', 'Ajustement si écart de taille > (%)', c.rebalPct, '1')}
      ${field('maxSpread', 'Écart achat/vente max. à l\'entrée', c.maxSpread)}
    </div>` : isTrend(s) ? `<div class="alert info"><b>Tendance (Turtle)</b> : achat quand la clôture journalière dépasse le plus haut des ${c.entryDays} derniers jours, vente sous le plus bas ; sortie sur la cassure inverse de ${c.exitDays} jours ; stop à ${c.stopAtr} ATR posé chez le courtier. Peu de trades (environ 10 par an), la plupart perdants : ce sont quelques grandes tendances qui font le résultat.</div>
    <div class="card set">
      ${field('riskPct', 'Risque par trade (% des capitaux)', c.riskPct, '0.1', 'Perte si le stop est touché')}
      ${field('maxRiskPct', 'Risque max. accepté (%)', c.maxRiskPct, '0.1', 'Entrée annulée si la taille minimale dépasse ce risque')}
      ${field('entryDays', 'Canal d\'entrée (jours)', c.entryDays, '1')}
      ${field('exitDays', 'Canal de sortie (jours)', c.exitDays, '1')}
      ${field('stopAtr', 'Stop (× ATR 20 jours)', c.stopAtr, '0.1')}
      ${field('maxSpread', 'Écart achat/vente max. à l\'entrée', c.maxSpread)}
    </div>` : `<div class="card set">
      <div class="it col"><label>Objectif<small>Fixe : montant fixe · Progressif : × couches</small></label>${seg('tpMode', [['FIXED', 'Fixe'], ['SCALED', 'Progressif']], c.tpMode)}</div>
      ${field('tpUsd', `Objectif du panier (${C})`, c.tpUsd)}
      ${field('baseLot', 'Lot de départ (L1)', c.baseLot, '0.01')}
      ${field('lotMult', 'Multiplicateur de lot', c.lotMult, '0.1', 'Couche n = lot × mult^(n−1)')}
      ${field('maxLayers', 'Couches maximum', c.maxLayers, '1')}
      ${field('maxLot', 'Lot maximum par couche', c.maxLot, '0.01')}
    </div>

    <div class="sec">Radar et zone</div>
    <div class="card set">
      ${field('adxMin', 'ADX minimum', c.adxMin, '0.5', 'Force de tendance requise')}
      ${field('diGap', 'Écart DI+ / DI− minimum', c.diGap, '0.5')}
      ${toggle('emaFilter', 'Filtre de tendance EMA 50', c.emaFilter, 'N\'entrer que dans le sens de la tendance')}
      ${field('zoneAtr', 'Largeur de zone (× ATR)', c.zoneAtr, '0.1')}
      ${field('minZone', 'Zone minimum (prix)', c.minZone)}
      ${field('maxZone', 'Zone maximum (prix)', c.maxZone)}
      ${toggle('zoneAdaptive', 'Zone adaptative', c.zoneAdaptive, 'La couverture L2 suit la volatilité')}
      ${field('maxSpread', 'Écart achat/vente max. à l\'entrée', c.maxSpread)}
      ${field('cooldownSec', 'Pause entre deux paniers (s)', c.cooldownSec, '1')}
    </div>`}

    ${isTrend(s) || isGt(s) ? `<div class="sec">Signaux automatiques</div>
    <div class="card set">
      ${toggle('noSignalClose', 'Aucune clôture par signal', c.noSignalClose, 'Un trade en cours ne se ferme que par son stop (ou le bouton Clôturer)')}
      ${toggle('sameDirOnly', 'Jamais contre un trade en cours', c.sameDirOnly, `Un signal est bloqué si un trade ${MK[epic].name} est ouvert dans le sens inverse`)}
    </div>` : ''}
    ${isTrend(s) || isGt(s) ? `<div class="sec">Stop suiveur</div>
    <div class="card set">
      ${toggle('trailOn', 'Stop suiveur sur gain', c.trailOn, 'Remplace le breakeven sur les trades automatiques')}
      ${field('trailPips', 'Actif à partir de (pips de gain)', c.trailPips, '1', `1 pip = ${fmtN(c.pipUsd, c.pipUsd < 1 ? 2 : 0)} $ · ${fmtN(c.trailPips * c.pipUsd, 2)} $ de mouvement`)}
      ${field('trailKeep', 'Part du gain max. gardée (%)', c.trailKeep, '5')}
      ${field('pipUsd', 'Valeur d\'un pip ($ de prix)', c.pipUsd, '0.01', 'Or et bitcoin : 1 $ par défaut')}
    </div>
    <div class="alert info"><b>Stop suiveur</b> : jusqu'à +${c.trailPips} pips, le stop ne bouge pas. À partir de +${c.trailPips} pips, le serveur remonte le stop pour garder ${c.trailKeep} % du gain maximal atteint (+${c.trailPips} → stop à +${Math.round(c.trailPips * c.trailKeep / 100)} ; +${c.trailPips * 2} → +${Math.round(c.trailPips * 2 * c.trailKeep / 100)}). Contrôle toutes les 5 s, jamais de recul ; le TP éventuel ne change pas.</div>` : ''}

    <div class="sec">Protection</div>
    <div class="card set">
      ${isTrend(s) || isGt(s) ? '' : `${field('maxBasketLossUsd', `Perte max. par panier (${C})`, c.maxBasketLossUsd, '1', 'Clôture forcée de tout le panier')}
      ${toggle('newsGuard', 'Garde des annonces', c.newsGuard, 'Aucune entrée autour des annonces USD majeures')}`}
      ${field('dailyLossUsd', `Perte max. par jour (${C})`, g.dailyLossUsd, '1', 'Plus de nouveau panier ce jour-là', 'data-glob')}
      ${field('newsBefore', 'Blocage avant annonce (min)', g.newsBefore, '1', '', 'data-glob')}
      ${field('newsAfter', 'Blocage après annonce (min)', g.newsAfter, '1', '', 'data-glob')}
      ${g.halted ? '<div class="it"><label class="neg">Arrêt journalier actif</label><button class="btn sm" data-act="unhalt">Lever</button></div>' : ''}
    </div>

    ${s.basket.layers.length || s.trend?.pos || s.gt?.held ? `<button class="btn red" data-act="closeall" data-epic="${epic}">Clôturer ${s.trend?.pos || s.gt?.held ? 'la position' : 'le panier'} ${MK[epic].name}</button>` : ''}
    ${token ? '<button class="btn" data-act="logout">Se déconnecter</button>' : ''}
    <div class="note">Les gains passés ou montrés dans des vidéos ne garantissent rien. Ce robot peut perdre de l'argent : teste d'abord en démo, avec de petits lots.</div>`;
}

// ---------------- animations ----------------
const calm = matchMedia('(prefers-reduced-motion: reduce)');
let cascadeTimer;
function animateView(el, dir = 'from-r') {
  if (!el || calm.matches) return;
  el.classList.toggle('from-r', false);
  el.classList.toggle('from-l', false);
  el.classList.toggle('cascade', false);
  void el.offsetWidth; // relance l'animation
  el.classList.add(dir, 'cascade');
  clearTimeout(cascadeTimer);
  // les cartes ne rejouent pas leur entrée à chaque rafraîchissement des données
  cascadeTimer = setTimeout(() => { el.classList.toggle('cascade', false); el.classList.toggle(dir, false); }, 900);
}
document.addEventListener('pointerdown', (e) => {
  if (calm.matches) return;
  const b = e.target.closest('.btn, .seg button, .more, .go, .login button');
  if (!b) return;
  const r = b.getBoundingClientRect();
  const d = Math.max(r.width, r.height) * 2;
  const w = document.createElement('span');
  w.className = 'ripple';
  w.style.cssText = `width:${d}px;height:${d}px;left:${e.clientX - r.left - d / 2}px;top:${e.clientY - r.top - d / 2}px`;
  if (getComputedStyle(b).position === 'static') b.style.position = 'relative';
  b.style.overflow = 'hidden';
  b.appendChild(w);
  setTimeout(() => w.parentNode && w.parentNode.removeChild(w), 650);
}, { passive: true });

// ---------------- navigation ----------------
const scrollPos = {};
function go(v) {
  if (v === view) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
  scrollPos[view] = window.scrollY;
  const tabs = $$('#tabs button').map((b) => b.dataset.view);
  const dir = tabs.indexOf(v) >= tabs.indexOf(view) ? 'from-r' : 'from-l';
  view = v;
  $$('#tabs button').forEach((b) => {
    const on = b.dataset.view === v;
    b.classList.toggle('on', on);
    b.classList.toggle('pop', false);
    if (on) { void b.offsetWidth; b.classList.add('pop'); }
  });
  $$('.view').forEach((el) => { el.hidden = el.id !== `v-${v}`; });
  forceSettings = true;
  render();
  animateView($(`#v-${v}`), dir);
  if (v === 'home') { chart.resize(); loadCandles(); }
  window.scrollTo(0, scrollPos[v] || 0);
}
$('#tabs').addEventListener('click', (e) => { const b = e.target.closest('button[data-view]'); if (b) { haptic(); go(b.dataset.view); } });

function setEpic(k) {
  if (k === epic) return;
  haptic();
  epic = k;
  localStorage.setItem('aurum_epic', epic);
  chart.scroll = 0;
  forceSettings = true;
  loadCandles();
  render();
}

// Délégation des actions sur toute l'application.
document.addEventListener('click', async (e) => {
  const t = e.target;
  const mk = t.closest('.mkt[data-epic]');
  if (mk) return setEpic(mk.dataset.epic);
  const goBtn = t.closest('[data-go]');
  if (goBtn) return go(goBtn.dataset.go);
  const filt = t.closest('.filters button');
  if (filt) {
    const f = filt.parentElement.dataset.f;
    if (f === 'pos') { ui.posFilter = filt.dataset.v; ui.posMore = false; } else if (f === 'pMk' || f === 'pEx') { ui[f] = filt.dataset.v; ui.pMore = false; } else ui.jFilter = filt.dataset.v;
    haptic();
    return render();
  }
  const dayBtn = t.closest('[data-day]');
  if (dayBtn) { haptic(); ui.pDay = dayBtn.dataset.day; ui.pMore = false; return render(); }
  const close = t.closest('[data-close]');
  if (close) return closePos(close.dataset.close);
  if (t.closest('#go')) return startStop();
  const quick = t.closest('[data-quick] button, [data-seg] button');
  if (quick) {
    const k = quick.parentElement.dataset.quick || quick.parentElement.dataset.seg;
    if (quick.classList.contains('on')) return;
    haptic();
    try {
      await api(`/api/bot/${epic}/config`, { [k]: quick.dataset.v });
      await refresh(true);
      toast(k === 'mode' ? `Mode ${MODE[quick.dataset.v]}` : 'Réglage enregistré');
    } catch (err) { toast(err.message, true); }
    return;
  }
  const act = t.closest('[data-act]');
  if (act) return doAct(act);
});

async function closePos(id) {
  const p = S.positions.find((x) => x.dealId === id);
  const mine = robotIds().has(id);
  const what = p ? `${MK[p.epic]?.name || p.epic} ${SIDE(p.dir)} ${p.size} (${smoney(p.upl)})` : id;
  if (!confirm(`Clôturer la position ${what} ?${mine ? '' : '\n\nAttention : position EXTERNE, ouverte hors d\'AURUM X4.'}`)) return;
  try { await api(`/api/positions/${encodeURIComponent(id)}/close`, {}); toast('Position clôturée'); refresh(); } catch (err) { toast(err.message, true); }
}

async function closeBulk(which) {
  const scope = ui.posFilter;
  const lab = { all: '', bot: ' du robot', ext: ' externes' }[scope];
  const ps = S.positions.filter((p) => scope === 'all' || (scope === 'bot') === robotIds().has(p.dealId));
  const pick = which === 'win' ? ps.filter((p) => p.upl > 0) : ps;
  const sum = pick.reduce((a, p) => a + p.upl, 0);
  const msg = which === 'win'
    ? `Clôturer les ${pick.length} position(s)${lab} en GAIN sur ton compte réel ?\n\nGain flottant actuel ≈ ${smoney(sum)}.\nLe gain exact est recalculé au moment de la clôture.`
    : `Clôturer TOUTES les ${pick.length} position(s)${lab}, en gain ET en perte, sur ton compte réel ?\n\nRésultat flottant actuel ≈ ${smoney(sum)}.\nCette action est irréversible.`;
  if (!pick.length || !confirm(msg)) return;
  if (which === 'all' && pick.length >= 5 && prompt('Pour confirmer, écris TOUT') !== 'TOUT') return toast('Clôture annulée');
  let closed = 0; let pnl = 0; let errors = 0;
  toast('Clôture en cours…');
  try {
    for (let i = 0; i < 10; i++) {
      const r = (await api('/api/positions/close-bulk', { which, scope })).bulk;
      closed += r.closed; pnl += r.pnl; errors += r.errors;
      if (!r.left || !r.closed) break;
      toast(`Clôture en cours… ${closed} fermée(s)`);
    }
    toast(errors ? `${closed} position(s) clôturée(s), ${errors} refus (voir Journal)` : `${closed} position(s) clôturée(s) · ≈ ${smoney(pnl)}`, errors > 0);
  } catch (err) { toast(err.message, true); }
  refresh();
}

async function startStop() {
  const s = S.symbols[epic];
  const start = !s.enabled;
  haptic();
  if (start && S.broker === 'capital' && S.hedging === false) { toast('Active d\'abord le mode couverture dans Réglages.', true); return go('settings'); }
  if (start && S.env === 'live' && S.broker === 'capital') {
    if (!S.global.liveArmed) { toast('Compte réel : arme d\'abord le trading réel dans Réglages.', true); return go('settings'); }
    const detail = isGt(s)
      ? `Achat seul quand l'EMA ${s.cfg.fast} > EMA ${s.cfg.slow} (journalier), taille pour ${s.cfg.volTarget} % de volatilité (≈ ${money((S.account.equity * s.cfg.volTarget) / 100 / Math.max(s.gt?.signal?.vol || 0.15, 0.01))} d'exposition)\nPas de stop : sortie au croisement inverse\nSignal actuel : ${s.gt?.signal ? (s.gt.signal.on ? 'tendance haussière → achat' : 'à plat, aucun achat pour l\'instant') : 'en attente'}`
      : isTrend(s)
      ? `Risque par trade : ${s.cfg.riskPct} % des capitaux (≈ ${money((S.account.equity * s.cfg.riskPct) / 100)})\nStop à ${s.cfg.stopAtr} ATR posé chez le courtier\nEntrée à la prochaine cassure du canal ${s.cfg.entryDays} jours`
      : `Lot de départ : ${s.cfg.baseLot} · ${s.cfg.maxLayers} couches max.\nPerte max. par panier : ${money(s.cfg.maxBasketLossUsd, 0)}`;
    if (!confirm(`Démarrer le robot ${MK[epic].name} sur ton compte RÉEL ?\n\nMode : ${MODE[s.cfg.mode]}\n${detail}`)) return;
  }
  try {
    await api(`/api/bot/${epic}/${start ? 'start' : 'stop'}`, {});
    toast(start ? `Robot ${MK[epic].name} démarré` : `Robot ${MK[epic].name} arrêté`);
    refresh(true);
  } catch (err) { toast(err.message, true); }
}

async function doAct(el) {
  const a = el.dataset.act;
  haptic();
  try {
    if (a === 'bulk') return closeBulk(el.dataset.which);
    if (a === 'push-on') return await pushOn();
    if (a === 'push-test') { const r = await api('/api/push/test', {}); return toast(`Notification de test envoyée (${r.sent} appareil(s))`); }
    if (a === 'more') { ui.posMore = true; return render(); }
    if (a === 'pmore') { ui.pMore = true; return render(); }
    if (a === 'closeall') {
      const tp = S.symbols[el.dataset.epic].trend?.pos || (S.symbols[el.dataset.epic].gt?.held ? { dir: 1, size: S.symbols[el.dataset.epic].gt.held } : null);
      if (!confirm(tp ? `Clôturer la position tendance ${MK[el.dataset.epic].name} (${SIDE(tp.dir)} ${tp.size}) ?` : `Clôturer toutes les couches du panier ${MK[el.dataset.epic].name} ?`)) return;
      await api(`/api/bot/${el.dataset.epic}/closeall`, {});
      toast(tp ? 'Position clôturée' : 'Panier clôturé');
    } else if (a === 'arm') {
      const w = prompt('Trading RÉEL : les ordres utiliseront ton argent.\nTape REEL pour confirmer.');
      if (w === null) return;
      await api('/api/global', { liveArmed: true, confirm: w.trim().toUpperCase() });
      toast('Trading réel armé');
    } else if (a === 'disarm') {
      await api('/api/global', { liveArmed: false });
      toast('Trading réel désarmé');
    } else if (a === 'hedge') {
      if (!confirm('Activer le mode couverture sur ton compte Capital.com ?')) return;
      const r = await api('/api/hedging/enable', {});
      toast(r.hedging === false ? 'Capital.com a refusé : mode couverture toujours désactivé' : 'Mode couverture activé', r.hedging === false);
    } else if (a === 'unhalt') {
      await api('/api/global', { resetHalt: true });
      toast('Arrêt journalier levé');
    } else if (a === 'logout') {
      localStorage.removeItem('aurum_token');
      token = '';
      showLogin();
      return;
    }
    await refresh(true);
  } catch (err) { toast(err.message, true); }
}

// Champs numériques et interrupteurs des réglages.
$('#v-calendar').addEventListener('change', async (e) => {
  const t = e.target;
  if (!t.dataset.news) return;
  try {
    await api('/api/global', { newsAlerts: t.checked });
    toast(t.checked ? (pushHere ? 'Alertes activées' : 'Alertes activées · active aussi les notifications sur cet appareil') : 'Alertes désactivées');
  } catch (err) { t.checked = !t.checked; toast(err.message, true); }
  refresh();
});

$('#v-settings').addEventListener('change', async (e) => {
  const t = e.target;
  try {
    if (t.dataset.cfg) {
      await api(`/api/bot/${epic}/config`, { [t.dataset.cfg]: t.type === 'checkbox' ? t.checked : t.value });
      toast('Réglage enregistré');
    } else if (t.dataset.glob) {
      await api('/api/global', { [t.dataset.glob]: t.value });
      toast('Réglage enregistré');
    }
    refresh();
  } catch (err) { toast(err.message, true); refresh(true); }
});

// ---------------- graphique (canvas haute définition) ----------------
const chart = {
  cv: $('#chart'), dirty: true, scroll: 0, spacing: 8,
  resize() {
    const r = this.cv.getBoundingClientRect();
    if (!r.width) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    this.w = r.width; this.h = r.height; this.dpr = dpr;
    this.cv.width = Math.round(r.width * dpr);
    this.cv.height = Math.round(r.height * dpr);
    this.dirty = true;
  },
};
new ResizeObserver(() => chart.resize()).observe($('#chartBox'));

function niceStep(range, target) {
  const raw = range / target;
  const p = 10 ** Math.floor(Math.log10(raw));
  const m = raw / p;
  return (m < 1.5 ? 1 : m < 3 ? 2 : m < 7 ? 5 : 10) * p;
}
const MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];

function drawChart() {
  const { cv, w, h, dpr } = chart;
  if (!w || !S || view !== 'home') return;
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const AX = 62, TB = 20, top = 10;
  const pw = w - AX, ph = h - TB - top;
  const sym = S.symbols[epic];
  const cs = candles[epic];
  if (!cs.length) {
    ctx.fillStyle = '#5b6584'; ctx.font = '13px -apple-system, system-ui'; ctx.textAlign = 'center';
    ctx.fillText('Chargement du graphique…', w / 2, h / 2); ctx.textAlign = 'left';
    return;
  }
  const sp = chart.spacing;
  const count = Math.floor((pw - sp * 4) / sp);
  const end = Math.max(1, cs.length - Math.round(chart.scroll));
  const vis = cs.slice(Math.max(0, end - count), end);
  let lo = Math.min(...vis.map((c) => c.l)), hi = Math.max(...vis.map((c) => c.h));
  const b = sym.basket;
  const extra = b.layers.map((l) => l.level);
  if (sym.trend?.pos) extra.push(sym.trend.pos.stop, sym.trend.pos.level);
  if (b.pending) extra.push(b.pending.level);
  const span0 = hi - lo || 1;
  for (const v of extra) if (v > lo - span0 * 2 && v < hi + span0 * 2) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  const padP = (hi - lo || 1) * 0.12;
  lo -= padP; hi += padP;
  const Y = (p) => top + ((hi - p) / (hi - lo)) * ph;
  const X = (i) => pw - sp * 3 - (vis.length - 1 - i) * sp;

  // aire lumineuse sous les clôtures
  const grad = ctx.createLinearGradient(0, top, 0, h - TB);
  grad.addColorStop(0, 'rgba(61,224,255,.16)'); grad.addColorStop(1, 'rgba(61,224,255,0)');
  ctx.beginPath();
  vis.forEach((c, i) => { const x = X(i), y = Y(c.c); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
  ctx.lineTo(X(vis.length - 1), h - TB); ctx.lineTo(X(0), h - TB); ctx.closePath();
  ctx.fillStyle = grad; ctx.fill();

  // grille et axe des prix
  const step = niceStep(hi - lo, Math.max(4, ph / 48));
  ctx.font = '10.5px ui-monospace, "SF Mono", Menlo, monospace';
  ctx.textBaseline = 'middle';
  for (let p = Math.ceil(lo / step) * step; p <= hi; p += step) {
    const y = Math.round(Y(p)) + 0.5;
    ctx.strokeStyle = 'rgba(120,150,230,.08)';
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(pw, y); ctx.stroke();
    ctx.fillStyle = '#7d88a8';
    ctx.fillText(fmtN(p, step < 1 ? 2 : step < 10 ? 1 : 0), pw + 8, y);
  }
  // axe du temps
  ctx.textBaseline = 'top';
  const every = [5, 10, 15, 30, 60, 120].find((m) => m * sp >= 80) || 240;
  vis.forEach((c, i) => {
    const d = new Date(c.t);
    if ((d.getHours() * 60 + d.getMinutes()) % every) return;
    const x = X(i);
    ctx.strokeStyle = 'rgba(120,150,230,.06)';
    ctx.beginPath(); ctx.moveTo(x + 0.5, top); ctx.lineTo(x + 0.5, h - TB); ctx.stroke();
    ctx.fillStyle = '#5b6584';
    const lab = d.getHours() === 0 && d.getMinutes() === 0 ? `${d.getDate()} ${MOIS[d.getMonth()]}` : `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    ctx.fillText(lab, x - ctx.measureText(lab).width / 2, h - TB + 5);
  });

  // zone de couverture
  if (b.anchors && b.layers.length) {
    const y1 = Y(b.anchors.buy), y2 = Y(b.anchors.sell);
    ctx.fillStyle = 'rgba(139,108,255,.09)';
    ctx.fillRect(0, Math.min(y1, y2), pw, Math.abs(y2 - y1));
  }

  // bougies néon
  const cw = Math.max(2.5, sp * 0.62);
  vis.forEach((c, i) => {
    const x = Math.round(X(i));
    const col = c.c >= c.o ? '#2ef2a0' : '#ff4d6d';
    ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x + 0.5, Y(c.h)); ctx.lineTo(x + 0.5, Y(c.l)); ctx.stroke();
    const yo = Y(c.o), yc = Y(c.c);
    ctx.fillRect(Math.round(x - cw / 2 + 0.5), Math.min(yo, yc), Math.round(cw), Math.max(1, Math.abs(yc - yo)));
  });

  const tag = (y, text, bg, fg) => {
    ctx.font = 'bold 10.5px ui-monospace, "SF Mono", Menlo, monospace';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = bg;
    const r = 5, x0 = pw + 2, wd = AX - 4;
    ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x0, y - 9, wd, 18, r) : ctx.rect(x0, y - 9, wd, 18); ctx.fill();
    ctx.fillStyle = fg;
    ctx.fillText(text, x0 + 5, y + 0.5);
  };
  const hline = (y, color, dash) => {
    ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.setLineDash(dash);
    ctx.beginPath(); ctx.moveTo(0, Math.round(y) + 0.5); ctx.lineTo(pw, Math.round(y) + 0.5); ctx.stroke();
    ctx.setLineDash([]);
  };

  // positions du robot (étiquette de gain) ; les positions externes en traits discrets
  const ids = robotIds();
  const C = SYM[cur()] || cur();
  S.positions.filter((p) => p.epic === epic).forEach((p) => {
    const y = Y(p.level);
    if (y < top || y > h - TB) return;
    if (!ids.has(p.dealId)) { hline(y, 'rgba(160,170,200,.12)', [2, 4]); return; }
    hline(y, p.dir > 0 ? 'rgba(46,242,160,.8)' : 'rgba(255,77,109,.8)', [5, 4]);
    ctx.font = '700 12.5px -apple-system, system-ui';
    ctx.textBaseline = 'bottom';
    const txt = `${p.upl >= 0 ? '+' : '−'}${fmtN(Math.abs(p.upl), 2)} ${C}`;
    ctx.fillStyle = p.upl >= 0 ? '#2ef2a0' : '#ff4d6d';
    ctx.fillText(txt, pw - ctx.measureText(txt).width - 6, y - 2);
  });
  const tp = sym.trend?.pos;
  if (tp) {
    const y = Y(tp.stop);
    if (y > top && y < h - TB) {
      hline(y, 'rgba(255,77,109,.9)', [2, 3]);
      ctx.font = '600 10px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#ff8da1';
      ctx.fillText('STOP TENDANCE', 8, y + 3);
      tag(y, fmtN(tp.stop, 0), '#4a0f1b', '#ffc2cd');
    }
  }
  if (b.pending) {
    const y = Y(b.pending.level);
    if (y > top && y < h - TB) {
      hline(y, 'rgba(255,181,71,.9)', [2, 3]);
      ctx.font = '600 10px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#ffb547';
      const t = `L${b.pending.layer} ${SIDE(b.pending.dir)} STOP`;
      ctx.fillText(t, 8, y + 3);
      tag(y, fmtN(b.pending.level, 2), '#4a3208', '#ffd08a');
    }
  }
  if (sym.quote) {
    hline(Y(sym.quote.ask), 'rgba(255,77,109,.45)', []);
    const yb = Y(sym.quote.bid);
    ctx.save(); ctx.shadowColor = 'rgba(245,192,86,.8)'; ctx.shadowBlur = 8;
    hline(yb, 'rgba(245,192,86,.95)', []);
    ctx.restore();
    tag(yb, fmtN(sym.quote.bid, 2), '#f5c056', '#1a1205');
  }
}

(function frame() {
  if (chart.dirty) { chart.dirty = false; drawChart(); }
  requestAnimationFrame(frame);
})();

// Défilement horizontal du graphique (glisser) ; double-tape : retour au présent.
(() => {
  let x0 = null, y0 = 0, s0 = 0, horiz = false;
  const cv = chart.cv;
  cv.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; s0 = chart.scroll; horiz = false; }, { passive: true });
  cv.addEventListener('touchmove', (e) => {
    if (x0 === null) return;
    const dx = e.touches[0].clientX - x0, dy = e.touches[0].clientY - y0;
    if (!horiz && Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) horiz = true;
    if (!horiz) return;
    const max = Math.max(0, candles[epic].length - 20);
    chart.scroll = Math.min(max, Math.max(0, s0 + dx / chart.spacing));
    chart.dirty = true;
  }, { passive: true });
  cv.addEventListener('touchend', () => { x0 = null; });
  let last = 0;
  cv.addEventListener('click', () => { if (Date.now() - last < 320) { chart.scroll = 0; chart.dirty = true; } last = Date.now(); });
  cv.addEventListener('wheel', (e) => { chart.scroll = Math.max(0, chart.scroll + (e.deltaX + e.deltaY) / chart.spacing); chart.dirty = true; }, { passive: true });
})();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
boot();
