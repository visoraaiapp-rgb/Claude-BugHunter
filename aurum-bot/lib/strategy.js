// Moteur de stratégie « Smart Hedging » par paniers (zone recovery), sans effet de bord :
// il reçoit l'état du marché et renvoie les actions à exécuter. Le robot (bot.js) les
// envoie au courtier puis rappelle onFilled / onClosed.
//
// Principe :
//  1. Radar de signal : sur chaque bougie M1 close, ADX(14) ≥ seuil et écart DI+/DI- suffisant
//     → direction du DI dominant (et prix du bon côté de l'EMA 50 si le filtre est actif).
//  2. Couche L1 ouverte dans le sens du signal. Une couverture opposée (stop virtuel) est posée
//     à une distance « zone » = ATR × multiplicateur (bornée).
//  3. Si le prix touche la zone, la couche suivante s'ouvre en sens inverse avec un lot plus
//     gros (lot × multiplicateur), et ainsi de suite en alternant les deux bords de la zone,
//     jusqu'au nombre maximal de couches.
//  4. Dès que le flottant du panier atteint l'objectif (FIXED : montant fixe, SCALED : montant
//     × nombre de couches), tout le panier est clôturé.
//  5. Garde-fous : perte maximale par panier (clôture forcée), pause autour des annonces
//     économiques majeures, écart (spread) maximal, temps de repos entre deux paniers.

export const MODES = {
  // Couverture automatique : entrées plus fréquentes, zone serrée.
  auto: { adxMin: 15, diGap: 2, zoneAtr: 1.6, maxLayers: 6, lotMult: 2, tpUsd: 2, emaFilter: false },
  // Marché volatil : entrées plus sélectives, zone large, moins de couches.
  volatile: { adxMin: 22, diGap: 5, zoneAtr: 2.8, maxLayers: 4, lotMult: 1.8, tpUsd: 4, emaFilter: true },
};

// Lots en unités Capital.com : or 1 = 1 once (≈ 0,01 lot MT5), bitcoin 0,01 = 0,01 BTC.
export const SYMBOLS = {
  GOLD: { label: 'XAUUSD', name: 'Gold vs US Dollar', decimals: 2, minZone: 1.5, maxZone: 25, maxSpread: 1.2, baseLot: 1, maxLot: 40 },
  BTCUSD: { label: 'BTCUSD', name: 'Bitcoin vs US Dollar', decimals: 2, minZone: 40, maxZone: 900, maxSpread: 60, baseLot: 0.01, maxLot: 0.5 },
};

export function defaultConfig(epic, mode = 'auto') {
  const s = SYMBOLS[epic] || SYMBOLS.GOLD;
  return {
    mode,
    ...MODES[mode],
    tpMode: 'FIXED', // FIXED | SCALED
    baseLot: s.baseLot,
    maxLot: s.maxLot,
    minZone: s.minZone,
    maxZone: s.maxZone,
    maxSpread: s.maxSpread,
    maxBasketLossUsd: 150,
    cooldownSec: 60,
    zoneAdaptive: true,
    newsGuard: true,
  };
}

export function newBasket(epic) {
  return {
    epic, phase: 'idle', layers: [], anchors: null, zone: 0, pending: null,
    fixes: 0, cooldownUntil: 0, lastBar: 0, signal: null, startedAt: 0, basketId: 0,
  };
}

/** Arrondit une taille au pas du courtier (vers le bas), sans passer sous le minimum. */
export function roundLot(size, rules = {}) {
  const step = rules.step || rules.minSize || 0.01;
  const min = rules.minSize || step;
  const dec = Math.max(0, (String(step).split('.')[1] || '').length);
  const v = Math.floor(size / step + 1e-9) * step;
  return +Math.max(min, v).toFixed(dec);
}

export function layerLot(cfg, index, rules) {
  return Math.min(cfg.maxLot, roundLot(cfg.baseLot * cfg.lotMult ** index, rules));
}

export function zoneWidth(cfg, atrValue) {
  const z = (Number.isFinite(atrValue) ? atrValue : cfg.minZone) * cfg.zoneAtr;
  return Math.min(cfg.maxZone, Math.max(cfg.minZone, z));
}

export function tpTarget(cfg, layers) {
  return cfg.tpMode === 'SCALED' ? cfg.tpUsd * Math.max(1, layers) : cfg.tpUsd;
}

/** Direction proposée par le radar : 1 (achat), -1 (vente) ou 0. */
export function radar(ind, cfg) {
  if (!ind || !Number.isFinite(ind.adx)) return 0;
  if (ind.adx < cfg.adxMin || Math.abs(ind.pdi - ind.ndi) < cfg.diGap) return 0;
  const dir = ind.pdi > ind.ndi ? 1 : -1;
  if (cfg.emaFilter && Number.isFinite(ind.ema50) && (ind.close - ind.ema50) * dir < 0) return 0;
  return dir;
}

const D = (dir) => (dir > 0 ? 'ACHAT' : 'VENTE');
const fmt = (v, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : '—');

/**
 * Un pas du moteur.
 * ctx = { now, bid, ask, ind, barTime, floating, alive:Set<dealId>|null, enabled, newsBlock, rules, decimals }
 * Renvoie { actions:[{type:'open',dir,size,layer} | {type:'closeAll',reason}], events:[{kind,text}] }.
 */
export function step(b, cfg, ctx) {
  const actions = [];
  const events = [];
  const ev = (kind, text) => events.push({ kind, text });
  const dec = ctx.decimals ?? 2;
  const newBar = ctx.barTime && ctx.barTime !== b.lastBar;
  if (newBar) b.lastBar = ctx.barTime;

  // Positions fermées hors du robot (stop manuel, clôture depuis l'app Capital.com…)
  if (ctx.alive && b.layers.length) {
    const before = b.layers.length;
    b.layers = b.layers.filter((l) => ctx.alive.has(l.dealId));
    if (b.layers.length < before) {
      ev('warn', `${before - b.layers.length} couche(s) fermée(s) hors du robot`);
      if (!b.layers.length) { reset(b, ctx.now, cfg); ev('basket', 'Panier vidé · retour en veille'); return { actions, events }; }
    }
  }

  // Radar : une évaluation par bougie close
  if (newBar && ctx.ind) {
    const dir = radar(ctx.ind, cfg);
    b.signal = { dir, adx: ctx.ind.adx, pdi: ctx.ind.pdi, ndi: ctx.ind.ndi, atr: ctx.ind.atr, t: ctx.now };
    ev('signal', `Signal radar → ${dir ? D(dir) : 'ATTENTE'}  ADX ${fmt(ctx.ind.adx, 1)}  DI ${fmt(ctx.ind.pdi, 1)}/${fmt(ctx.ind.ndi, 1)}  ATR ${fmt(ctx.ind.atr, dec)}`);
  }

  if (b.phase === 'closing' || b.phase === 'opening') return { actions, events };

  if (b.phase === 'cooldown' && ctx.now >= b.cooldownUntil) b.phase = 'idle';

  if (b.phase === 'active') {
    const n = b.layers.length;
    const target = tpTarget(cfg, n);
    if (ctx.floating >= target) {
      b.phase = 'closing';
      actions.push({ type: 'closeAll', reason: 'tp' });
      ev('tp', `Objectif atteint ${fmt(ctx.floating)} ≥ +${fmt(target)} USD · clôture du panier L${n}`);
      return { actions, events };
    }
    if (ctx.floating <= -Math.abs(cfg.maxBasketLossUsd)) {
      b.phase = 'closing';
      actions.push({ type: 'closeAll', reason: 'maxloss' });
      ev('stop', `Perte max. du panier ${fmt(ctx.floating)} USD · clôture forcée`);
      return { actions, events };
    }

    // Zone adaptative : tant que seule L1 est ouverte, la couverture suit la volatilité.
    if (newBar && cfg.zoneAdaptive && n === 1 && b.pending && ctx.ind) {
      const z = zoneWidth(cfg, ctx.ind.atr);
      if (b.zone && Math.abs(z - b.zone) / b.zone > 0.15) {
        const l1 = b.layers[0];
        b.zone = z;
        if (l1.dir > 0) b.anchors.sell = l1.level - z; else b.anchors.buy = l1.level + z;
        b.pending.level = l1.dir > 0 ? b.anchors.sell : b.anchors.buy;
      b.pending.dirty = true;
        ev('zone', `Zone ajustée · L2 ${D(b.pending.dir)} STOP → ${fmt(b.pending.level, dec)}`);
      }
    }

    // Layer-Guard : la couverture suivante doit toujours exister.
    if (n < cfg.maxLayers && !b.pending) {
      b.pending = nextPending(b, cfg, ctx.rules);
      b.fixes++;
      ev('guard', `Garde : STOP L${b.pending.layer} reposé`);
    }
    if (newBar) {
      ev('guard', `Garde des couches • ${b.pending ? 1 : 0} STOP posé(s) • ${b.fixes} correction(s)`);
      ev('basket', `Panier L${n} actif • flottant ${ctx.floating >= 0 ? '+' : ''}${fmt(ctx.floating)} USD`);
    }

    // Déclenchement virtuel de la couverture, seulement si l'ordre STOP n'a pas pu être posé
    // chez le courtier (sinon c'est le courtier qui le déclenche).
    const p = b.pending;
    if (p && !p.orderId && ((p.dir > 0 && ctx.ask >= p.level) || (p.dir < 0 && ctx.bid <= p.level))) {
      b.phase = 'opening';
      actions.push({ type: 'open', dir: p.dir, size: p.size, layer: p.layer });
      ev('order', `L${p.layer} ${D(p.dir)} STOP ${p.size} @ ${fmt(p.level, dec)} déclenché`);
    }
    return { actions, events };
  }

  if (b.phase === 'idle' && ctx.enabled) {
    const dir = newBar && b.signal ? b.signal.dir : 0;
    if (!dir) return { actions, events };
    if (ctx.newsBlock) { ev('news', 'Entrée bloquée · annonce économique majeure'); return { actions, events }; }
    const spread = ctx.ask - ctx.bid;
    if (spread > cfg.maxSpread) { ev('warn', `Entrée bloquée · spread ${fmt(spread, dec)} > ${cfg.maxSpread}`); return { actions, events }; }
    b.phase = 'opening';
    actions.push({ type: 'open', dir, size: layerLot(cfg, 0, ctx.rules), layer: 1 });
    ev('order', `Nouveau panier · L1 ${D(dir)} ${layerLot(cfg, 0, ctx.rules)}`);
  }
  return { actions, events };
}

function nextPending(b, cfg, rules) {
  const last = b.layers[b.layers.length - 1];
  const dir = -last.dir;
  return { dir, level: dir > 0 ? b.anchors.buy : b.anchors.sell, size: layerLot(cfg, b.layers.length, rules), layer: b.layers.length + 1 };
}

/** Appelé après l'exécution d'une ouverture. fill = { dealId, level, size, time }. */
export function onFilled(b, cfg, order, fill, ind, rules) {
  const layer = { dealId: fill.dealId, dir: order.dir, size: fill.size ?? order.size, level: fill.level, time: fill.time, layer: order.layer };
  b.layers.push(layer);
  if (order.layer === 1) {
    b.zone = zoneWidth(cfg, ind?.atr);
    b.anchors = order.dir > 0 ? { buy: fill.level, sell: fill.level - b.zone } : { sell: fill.level, buy: fill.level + b.zone };
    b.startedAt = fill.time;
    b.basketId++;
  }
  b.phase = 'active';
  b.pending = b.layers.length < cfg.maxLayers ? nextPending(b, cfg, rules) : null;
  return b.pending;
}

export function onOpenFailed(b) {
  b.phase = b.layers.length ? 'active' : 'idle';
}

export function onClosed(b, cfg, now) {
  reset(b, now, cfg);
}

function reset(b, now, cfg) {
  b.layers = [];
  b.pending = null;
  b.anchors = null;
  b.zone = 0;
  b.phase = 'cooldown';
  b.cooldownUntil = now + (cfg.cooldownSec || 0) * 1000;
}
