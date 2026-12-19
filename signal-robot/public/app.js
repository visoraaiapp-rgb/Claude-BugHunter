// Interface Signal Robot.

const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (v, d = 2) => (Number.isFinite(+v) && v !== null ? (+v).toFixed(d) : '—');
const cls = (v) => (v > 0 ? 'pos' : v < 0 ? 'neg' : '');

let status = null;

async function api(path, body) {
  const opt = body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'signal-robot' }, body: JSON.stringify(body) };
  const r = await fetch(path, opt);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Erreur ${r.status}`);
  return j;
}

function toast(msg, err = false) {
  const d = document.createElement('div');
  d.textContent = msg;
  if (err) d.className = 'err';
  $('#toast').append(d);
  setTimeout(() => d.remove(), err ? 8000 : 4000);
}

const safe = (fn) => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message, true); } };

// ------------------------------------------------------------ onglets
document.querySelectorAll('#tabs button').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('#tabs button').forEach((x) => x.classList.toggle('active', x === b));
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.id === `tab-${b.dataset.tab}`));
  if (b.dataset.tab === 'journal') loadJournal();
  if (b.dataset.tab === 'signals') loadSignals();
  if (b.dataset.tab === 'chart' && !chart) loadChart();
}));

// ------------------------------------------------------------ état général
async function loadStatus(fill = true) {
  status = await api('/api/status');
  const s = status.settings;
  const env = $('#envBadge');
  env.textContent = status.env === 'live' ? 'COMPTE RÉEL' : 'Compte démo';
  env.className = `badge ${status.env}`;
  const bot = $('#botBadge');
  const modes = { signals: 'signaux seuls', paper: 'simulation', auto: 'automatique' };
  bot.textContent = s.running ? `Robot actif · ${modes[s.mode]}` : 'Robot arrêté';
  bot.className = `badge ${s.running ? 'on' : ''}`;
  if (fill) { fillSelects(); fillSettings(); }
  return status;
}

function options(sel, list, value) {
  sel.innerHTML = list.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('');
  if (value !== undefined) sel.value = value;
}

function fillSelects() {
  const s = status.settings;
  const tfs = status.resolutions.map((r) => [r.id, r.label]);
  const strat = Object.entries(status.strategies).map(([k, v]) => [k, v.label]);
  const wl = s.watchlist.map((w) => [w.epic, w.name]);
  for (const id of ['#chartTf', '#btTf', '#sTf']) if (!$(id).options.length) options($(id), tfs, s.tf);
  for (const id of ['#chartStrategy', '#btStrategy', '#sStrategy']) if (!$(id).options.length) options($(id), strat, s.strategy);
  for (const id of ['#chartEpic', '#btEpic']) { const v = $(id).value; options($(id), wl, v || undefined); }
}

// ------------------------------------------------------------ tableau de bord
async function loadAccount() {
  if (!status.capitalConfigured) {
    $('#kpis').innerHTML = '<div class="kpi" style="grid-column:1/-1"><b>Capital.com n\'est pas configuré.</b><br><span class="muted">Copie <code>.env.example</code> en <code>.env</code>, renseigne ta clé API puis relance le serveur.</span></div>';
    return;
  }
  const { accounts } = await api('/api/account');
  const a = accounts.find((x) => x.preferred) || accounts[0] || {};
  const day = status.day?.startEquity ? ((a.balance + a.pnl - status.day.startEquity) / status.day.startEquity) * 100 : null;
  const k = (l, v, c = '') => `<div class="kpi"><div class="l">${l}</div><div class="v ${c}">${v}</div></div>`;
  $('#kpis').innerHTML = [
    k('Solde', `${fmt(a.balance)} ${esc(a.currency)}`),
    k('Disponible', `${fmt(a.available)} ${esc(a.currency)}`),
    k('P&L latent', fmt(a.pnl), cls(a.pnl)),
    k('Résultat du jour (robot)', day === null ? '—' : `${fmt(day)} %`, cls(day)),
    k('Compte', esc(a.name || a.id || '—')),
  ].join('');
}

async function loadPositions() {
  if (!status.capitalConfigured) return;
  const { positions } = await api('/api/positions');
  if (!positions.length) { $('#positions').innerHTML = '<p class="muted">Aucune position ouverte.</p>'; return; }
  $('#positions').innerHTML = `<table><tr><th>Marché</th><th>Sens</th><th>Taille</th><th>Entrée</th><th>SL</th><th>TP</th><th>P&L</th><th></th><th></th></tr>${positions.map((p) => `
    <tr><td>${esc(p.name || p.epic)}</td><td class="${p.dir > 0 ? 'pos' : 'neg'}">${p.dir > 0 ? 'Achat' : 'Vente'}</td><td>${p.size}</td><td>${p.level}</td>
    <td>${p.stopLevel ?? '—'}</td><td>${p.profitLevel ?? '—'}</td><td class="${cls(p.upl)}">${fmt(p.upl)}</td><td>${p.robot ? '🤖' : ''}</td>
    <td><button data-close="${esc(p.dealId)}">Fermer</button></td></tr>`).join('')}</table>`;
  document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', safe(async () => {
    if (!confirm('Fermer cette position au prix du marché ?')) return;
    await api('/api/positions/close', { dealId: b.dataset.close });
    toast('Position fermée');
    loadPositions();
  })));
}

// ------------------------------------------------------------ signaux
function signalCard(s) {
  const d = s.decimals ?? 5;
  const ai = s.ai ? `<div class="ai">🤖 <b>${esc(s.ai.verdict)}</b> (${s.ai.confidence} %) — ${esc(s.ai.comment)}</div>` : '';
  const refus = s.refus?.length ? `<div class="st neg">${s.refus.map(esc).join('<br>')}</div>` : '';
  return `<div class="sig ${s.dir > 0 ? 'buy' : 'sell'}">
    <div class="t"><span>${s.dir > 0 ? '🟢' : '🔴'} ${s.side} ${esc(s.name)}</span><span class="muted">${esc(s.tf)}</span></div>
    <div class="st">${new Date(s.time * 1000).toLocaleString('fr-FR')} · ${esc(status?.strategies?.[s.strategy]?.label || s.strategy)} · score ${s.score}/${s.maxScore} · <b>${esc(s.status)}</b></div>
    <div class="lv"><span>Entrée</span><b>${fmt(s.entry, d)}</b><span>🎯 TP1</span><span>${fmt(s.tp1, d)}</span><span>🎯 TP2</span><span>${fmt(s.tp2, d)}</span><span>🎯 TP3</span><span>${fmt(s.tp3, d)}</span><span>🛑 SL</span><span>${fmt(s.sl, d)}</span></div>
    <ul>${(s.reasons || []).map((r) => `<li>${esc(r)}</li>`).join('')}</ul>${ai}${refus}
    <div class="row"><button data-paper="${esc(s.id)}">Simuler</button><button class="${s.dir > 0 ? 'buy' : 'sell'}" data-exec="${esc(s.id)}">Exécuter</button></div>
  </div>`;
}

function bindSignalButtons(root) {
  root.querySelectorAll('[data-paper]').forEach((b) => b.addEventListener('click', safe(async () => {
    await api('/api/trade', { signalId: b.dataset.paper, paper: true });
    toast('Trade simulé ouvert');
    loadSignals();
  })));
  root.querySelectorAll('[data-exec]').forEach((b) => b.addEventListener('click', safe(async () => {
    const id = b.dataset.exec;
    const p = await api('/api/size-preview', { signalId: id });
    if (!p.size) throw new Error(p.reason || 'Taille nulle');
    let body = { signalId: id };
    const msg = `Ouvrir ${p.size} au prix ≈ ${p.price} ?\nPerte estimée si le stop est touché : ≈ ${fmt(p.estLoss)} (devise de cotation)\nValeur de la position : ≈ ${fmt(p.notional)}`;
    if (status.env === 'live') {
      const t = prompt(`${msg}\n\nCOMPTE RÉEL : tape REEL pour confirmer.`);
      if (t !== 'REEL') return;
      body.confirm = 'REEL';
    } else if (!confirm(`${msg}\n\n(Compte démo)`)) return;
    await api('/api/trade', body);
    toast('Ordre exécuté');
    loadSignals(); loadPositions();
  })));
}

async function loadSignals() {
  const { signals } = await api('/api/signals');
  const empty = '<p class="muted">Aucun signal pour l\'instant. Démarre le robot ou clique sur « Scanner maintenant ».</p>';
  $('#signalsFeed').innerHTML = signals.length ? signals.map(signalCard).join('') : empty;
  $('#dashSignals').innerHTML = signals.length ? signals.slice(0, 6).map(signalCard).join('') : empty;
  bindSignalButtons($('#signalsFeed'));
  bindSignalButtons($('#dashSignals'));
}

// ------------------------------------------------------------ graphique
let chart = null, candleSeries = null, lineSeries = [];
async function loadChart() {
  const el = $('#chart');
  if (!chart) {
    chart = LightweightCharts.createChart(el, {
      layout: { background: { color: '#161b22' }, textColor: '#c9d1d9' },
      grid: { vertLines: { color: '#21262d' }, horzLines: { color: '#21262d' } },
      timeScale: { timeVisible: true }, autoSize: true,
    });
    candleSeries = chart.addCandlestickSeries({ upColor: '#2ea043', downColor: '#e5534b', wickUpColor: '#2ea043', wickDownColor: '#e5534b', borderVisible: false });
    lineSeries = ['#f0b429', '#4c8dff', '#a371f7'].map((color) => chart.addLineSeries({ color, lineWidth: 1, priceLineVisible: false, lastValueVisible: false }));
  }
  const q = new URLSearchParams({ epic: $('#chartEpic').value, tf: $('#chartTf').value, strategy: $('#chartStrategy').value, max: 500 });
  const j = await api(`/api/candles?${q}`);
  candleSeries.applyOptions({ priceFormat: { type: 'price', precision: j.decimals, minMove: 10 ** -j.decimals } });
  candleSeries.setData(j.candles.map(({ time, open, high, low, close }) => ({ time, open, high, low, close })));
  [j.lines.emaFast, j.lines.emaSlow, j.lines.emaTrend].forEach((arr, k) => {
    lineSeries[k].setData(arr.map((v, i) => ({ time: j.candles[i].time, value: v })).filter((p) => Number.isFinite(p.value)));
  });
  candleSeries.setMarkers(j.signals.map((s) => ({
    time: s.time, position: s.dir > 0 ? 'belowBar' : 'aboveBar', color: s.dir > 0 ? '#2ea043' : '#e5534b',
    shape: s.dir > 0 ? 'arrowUp' : 'arrowDown', text: `${s.side} ${s.score}/${s.maxScore}`,
  })));
  chart.timeScale().fitContent();
  const last = j.signals.at(-1);
  $('#chartInfo').textContent = `${j.signals.length} signaux sur ${j.candles.length} bougies (EMA rapide jaune, lente bleue, tendance violette).${last ? ` Dernier : ${last.side} à ${fmt(last.entry, j.decimals)}, SL ${fmt(last.sl, j.decimals)}, TP2 ${fmt(last.tp2, j.decimals)}.` : ''}`;
}

$('#chartLoad').addEventListener('click', safe(loadChart));
$('#aiBtn').addEventListener('click', safe(async () => {
  $('#aiBox').hidden = false;
  $('#aiText').textContent = 'Analyse en cours…';
  const epic = $('#chartEpic').value;
  const name = status.settings.watchlist.find((w) => w.epic === epic)?.name;
  try {
    const { text } = await api('/api/ai/analyze', { epic, name, tf: $('#chartTf').value });
    $('#aiText').textContent = text;
  } catch (e) { $('#aiText').textContent = e.message; throw e; }
}));

// ------------------------------------------------------------ robot
const RISK_FIELDS = ['riskPct', 'fixedSize', 'maxNotional', 'maxPositions', 'maxDailyLossPct', 'maxTradesPerDay', 'maxSpreadAtr', 'cooldownMin'];
let watch = [];

function fillSettings() {
  const s = status.settings;
  document.querySelectorAll('input[name=mode]').forEach((r) => { r.checked = r.value === s.mode; });
  $('#sStrategy').value = s.strategy;
  $('#sStrategyDesc').textContent = status.strategies[s.strategy]?.description || '';
  $('#sTf').value = s.tf;
  $('#sTarget').value = s.target;
  $('#sBreakeven').checked = s.breakeven;
  $('#rSizing').value = s.risk.sizing;
  for (const k of RISK_FIELDS) $(`#r${k[0].toUpperCase()}${k.slice(1)}`).value = s.risk[k];
  $('#sPaperBalance').value = s.paperBalance;
  $('#sAiReview').checked = s.aiReview;
  $('#sAiFilter').checked = s.aiFilter;
  $('#sAiMinConfidence').value = s.aiMinConfidence;
  $('#sTelegram').checked = s.telegram;
  $('#aiStatus').textContent = status.ai ? 'IA Claude active.' : 'IA inactive : ajoute ANTHROPIC_API_KEY dans .env pour l\'activer.';
  $('#tgStatus').textContent = status.telegram ? 'Telegram configuré.' : 'Telegram inactif : ajoute TELEGRAM_BOT_TOKEN et TELEGRAM_CHAT_ID dans .env.';
  const params = { ...status.defaultParams, ...s.params };
  $('#paramsBox').innerHTML = Object.entries(params).map(([k, v]) => `<label>${esc(k)} <input type="number" step="any" data-param="${esc(k)}" value="${esc(v)}"></label>`).join('');
  watch = s.watchlist.map((w) => ({ ...w }));
  renderWatch();
  updateLiveBox();
  $('#robotState').textContent = s.running ? `En marche${status.lastError ? ` — dernière erreur : ${status.lastError}` : ''}` : 'Arrêté';
}

function renderWatch() {
  $('#watchlist').innerHTML = watch.map((w, i) => `<div class="wl"><span>${esc(w.name)} <span class="muted">${esc(w.epic)}</span></span><button data-rm="${i}">Retirer</button></div>`).join('') || '<p class="muted">Aucun marché.</p>';
  document.querySelectorAll('[data-rm]').forEach((b) => b.addEventListener('click', () => { watch.splice(+b.dataset.rm, 1); renderWatch(); }));
}

function updateLiveBox() {
  const mode = document.querySelector('input[name=mode]:checked')?.value;
  $('#liveBox').hidden = !(status.env === 'live' && mode === 'auto' && !status.settings.liveConfirmed);
}
document.querySelectorAll('input[name=mode]').forEach((r) => r.addEventListener('change', updateLiveBox));
$('#sStrategy').addEventListener('change', () => { $('#sStrategyDesc').textContent = status.strategies[$('#sStrategy').value]?.description || ''; });

function collectSettings() {
  const risk = { sizing: $('#rSizing').value };
  for (const k of RISK_FIELDS) risk[k] = +$(`#r${k[0].toUpperCase()}${k.slice(1)}`).value;
  const params = {};
  document.querySelectorAll('[data-param]').forEach((i) => { params[i.dataset.param] = +i.value; });
  return {
    mode: document.querySelector('input[name=mode]:checked')?.value,
    strategy: $('#sStrategy').value, tf: $('#sTf').value, target: +$('#sTarget').value, breakeven: $('#sBreakeven').checked,
    risk, params, watchlist: watch, paperBalance: +$('#sPaperBalance').value,
    aiReview: $('#sAiReview').checked, aiFilter: $('#sAiFilter').checked, aiMinConfidence: +$('#sAiMinConfidence').value,
    telegram: $('#sTelegram').checked, liveConfirm: $('#liveConfirm').value.trim(),
  };
}

async function saveSettings(extra = {}) {
  const body = { ...collectSettings(), ...extra };
  if (body.mode === 'auto' && body.running && status.env === 'live' && !status.settings.liveConfirmed && body.liveConfirm !== 'JE CONFIRME') {
    throw new Error('Compte réel : tape JE CONFIRME pour autoriser le mode automatique.');
  }
  await api('/api/settings', body);
  $('#liveConfirm').value = '';
  await loadStatus();
  $('#saveMsg').textContent = 'Enregistré.';
  setTimeout(() => { $('#saveMsg').textContent = ''; }, 3000);
}

$('#saveSettings').addEventListener('click', safe(() => saveSettings()));
$('#startBtn').addEventListener('click', safe(async () => {
  await saveSettings({ running: true });
  toast(status.settings.running ? 'Robot démarré : il agira à la clôture de la prochaine bougie.' : 'Le robot n\'a pas démarré (confirmation manquante).', !status.settings.running);
}));
$('#stopBtn').addEventListener('click', safe(async () => { await api('/api/settings', { running: false }); await loadStatus(); toast('Robot arrêté'); }));

$('#searchBtn').addEventListener('click', safe(async () => {
  const { markets } = await api(`/api/markets/search?q=${encodeURIComponent($('#searchInput').value)}`);
  $('#searchResults').innerHTML = markets.map((m, i) => `<div class="wl"><span>${esc(m.name)} <span class="muted">${esc(m.epic)} · ${esc(m.type)}</span></span><button data-add="${i}">Ajouter</button></div>`).join('') || '<p class="muted">Aucun résultat.</p>';
  document.querySelectorAll('[data-add]').forEach((b) => b.addEventListener('click', () => {
    const m = markets[+b.dataset.add];
    if (!watch.some((w) => w.epic === m.epic)) watch.push({ epic: m.epic, name: m.name });
    renderWatch();
    toast(`${m.name} ajouté — pense à enregistrer`);
  }));
}));
$('#tgTest').addEventListener('click', safe(async () => { await api('/api/telegram/test', {}); toast('Message Telegram envoyé'); }));

$('#scanBtn').addEventListener('click', safe(async () => {
  const { results } = await api('/api/scan', {});
  const errs = results.filter((r) => r.error);
  const sigs = results.filter((r) => !r.error);
  toast(`${sigs.length} signal(aux) sur la dernière bougie clôturée${errs.length ? ` · ${errs.length} erreur(s) : ${errs.map((e) => `${e.epic} ${e.error}`).join(' ; ')}` : ''}`, errs.length > 0);
  loadSignals();
}));

$('#panicBtn').addEventListener('click', safe(async () => {
  const all = confirm('ARRÊT D\'URGENCE\n\nOK : arrêter le robot et fermer TOUTES les positions du compte.\nAnnuler : choisir de ne fermer que celles du robot.');
  if (!all && !confirm('Arrêter le robot et fermer uniquement les positions ouvertes par le robot ?')) return;
  const r = await api('/api/panic', { all });
  toast(`Robot arrêté. ${r.closed.length} position(s) fermée(s).${r.errors.length ? ` Erreurs : ${r.errors.join(' ; ')}` : ''}`, r.errors.length > 0);
  loadStatus(); loadPositions();
}));

// ------------------------------------------------------------ backtest
$('#btRun').addEventListener('click', safe(async () => {
  $('#btResult').innerHTML = '<div class="card muted">Calcul…</div>';
  const r = await api('/api/backtest', {
    epic: $('#btEpic').value, tf: $('#btTf').value, strategy: $('#btStrategy').value,
    target: +$('#btTarget').value, breakeven: $('#btBe').checked,
  });
  const s = r.stats;
  const k = (l, v, c = '') => `<div class="kpi"><div class="l">${l}</div><div class="v ${c}">${v}</div></div>`;
  const verdict = s.trades < 30 ? 'Trop peu de trades pour conclure.' : s.totalR > 0 && s.profitFactor > 1.2 ? 'Positif sur cette période. Rien ne garantit la suite : teste en simulation avant le réel.' : 'Négatif ou marginal sur cette période : ne pas trader en réel avec ces réglages.';
  $('#btResult').innerHTML = `<div class="grid kpis">
      ${k('Trades', s.trades)}${k('Taux de réussite', `${fmt(s.winRate * 100, 1)} %`)}${k('Résultat total', `${fmt(s.totalR)} R`, cls(s.totalR))}
      ${k('Moyenne / trade', `${fmt(s.avgR)} R`, cls(s.avgR))}${k('Profit factor', fmt(s.profitFactor))}${k('Drawdown max.', `${fmt(s.maxDrawdownR)} R`)}${k('Pire série perdante', s.worstLosingStreak)}
    </div>
    <div class="card"><b>${verdict}</b><p class="muted">Période : ${new Date(r.from * 1000).toLocaleString('fr-FR')} → ${new Date(r.to * 1000).toLocaleString('fr-FR')} (${r.bars} bougies). Spread médian appliqué : ${r.spread}.</p></div>
    <div class="card table-wrap"><table><tr><th>Entrée</th><th>Sens</th><th>Prix</th><th>Sortie</th><th>Raison</th><th>R</th></tr>
    ${r.trades.slice().reverse().map((t) => `<tr><td>${new Date(t.entryTime * 1000).toLocaleString('fr-FR')}</td><td>${t.side}</td><td>${fmt(t.entry, 5)}</td><td>${fmt(t.exit, 5)}</td><td>${esc(t.why)}</td><td class="${cls(t.r)}">${fmt(t.r)}</td></tr>`).join('')}</table></div>`;
}));

// ------------------------------------------------------------ journal
async function loadJournal() {
  const { trades, log } = await api('/api/journal');
  const closed = trades.filter((t) => t.status === 'closed' && Number.isFinite(t.r));
  const totalR = closed.reduce((s, t) => s + t.r, 0);
  $('#tradesTable').innerHTML = trades.length ? `<p class="muted">${closed.length} trades clôturés · ${fmt(totalR)} R au total</p><table><tr><th>Ouverture</th><th>Type</th><th>Marché</th><th>Sens</th><th>Taille</th><th>Entrée</th><th>SL</th><th>TP</th><th>Statut</th><th>Sortie</th><th>R</th><th>P&L ≈</th></tr>
    ${trades.map((t) => `<tr><td>${new Date(t.openedAt).toLocaleString('fr-FR')}</td><td>${t.paper ? 'Simulation' : esc(t.env)}</td><td>${esc(t.name)}</td><td>${t.side}</td><td>${t.size}</td><td>${t.entry}</td><td>${t.beDone ? `${t.entry} (BE)` : t.sl}</td><td>${t.tp}</td><td>${t.status === 'open' ? 'ouvert' : esc(t.why)}</td><td>${fmt(t.exit, 5)}</td><td class="${cls(t.r)}">${fmt(t.r)}</td><td class="${cls(t.pnl)}">${fmt(t.pnl)}</td></tr>`).join('')}</table>` : '<p class="muted">Aucun trade.</p>';
  $('#logBox').innerHTML = log.map((e) => `<div class="${e.level}">${new Date(e.time).toLocaleString('fr-FR')} — ${esc(e.msg)}</div>`).join('');
}

// ------------------------------------------------------------ temps réel
function connectEvents() {
  const es = new EventSource('/api/events');
  es.addEventListener('signal', (e) => {
    const s = JSON.parse(e.data);
    toast(`${s.dir > 0 ? '🟢' : '🔴'} ${s.side} ${s.name} ${s.tf} à ${fmt(s.entry, s.decimals)}`);
    if ('Notification' in window && Notification.permission === 'granted') new Notification(`${s.side} ${s.name}`, { body: `Entrée ${fmt(s.entry, s.decimals)} · SL ${fmt(s.sl, s.decimals)} · TP2 ${fmt(s.tp2, s.decimals)}` });
    loadSignals();
  });
  es.addEventListener('trade', () => { loadPositions().catch(() => {}); });
}

// ------------------------------------------------------------ démarrage
(async () => {
  try {
    await loadStatus();
    await Promise.allSettled([loadAccount().catch((e) => toast(e.message, true)), loadPositions().catch(() => {}), loadSignals()]);
    connectEvents();
    if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();
    setInterval(() => { loadAccount().catch(() => {}); loadPositions().catch(() => {}); loadStatus(false).catch(() => {}); }, 30000);
  } catch (e) {
    toast(e.message, true);
  }
})();
