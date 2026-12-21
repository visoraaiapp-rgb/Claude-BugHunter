// Générateur d'illustrations « Steal a Nugget » (SVG pur).
// Utilisation : art.html?view=icon | thumb1 | thumb2 | thumb3

const W = { icon: [512, 512], pass_cash: [512, 512], pass_vip: [512, 512], pass_lock: [512, 512], prod_boost: [512, 512], prod_fryrain: [512, 512], thumb1: [1920, 1080], thumb2: [1920, 1080], thumb3: [1920, 1080] };
const OUTLINE = '#3d1d08';
let uid = 0;
const id = (p) => `${p}${++uid}`;

// ---------- utilitaires ----------
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function smoothPath(pts) {
  // Catmull-Rom fermé -> Bézier
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return d + 'Z';
}

function blob(rx, ry, seed) {
  const r = rng(seed);
  const a1 = r() * 6, a2 = r() * 6, a3 = r() * 6;
  const pts = [];
  for (let i = 0; i < 28; i++) {
    const t = (i / 28) * Math.PI * 2;
    const k = 1 + 0.055 * Math.sin(3 * t + a1) + 0.04 * Math.sin(5 * t + a2) + 0.025 * Math.sin(8 * t + a3);
    pts.push([Math.cos(t) * rx * k, Math.sin(t) * ry * k]);
  }
  return smoothPath(pts);
}

function star4(x, y, r, fill, rot = 0, opacity = 1) {
  const k = r * 0.28;
  return `<path transform="translate(${x},${y}) rotate(${rot})" opacity="${opacity}" fill="${fill}"
    d="M0,${-r} Q${k},${-k} ${r},0 Q${k},${k} 0,${r} Q${-k},${k} ${-r},0 Q${-k},${-k} 0,${-r}Z"/>`;
}

function sunburst(cx, cy, n, r, c1, c2, rot = 0) {
  let s = `<g transform="translate(${cx},${cy}) rotate(${rot})"><circle r="${r}" fill="${c1}"/>`;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2, b = ((i + 0.5) / n) * Math.PI * 2;
    s += `<path fill="${c2}" d="M0,0 L${Math.cos(a) * r},${Math.sin(a) * r} L${Math.cos(b) * r},${Math.sin(b) * r}Z"/>`;
  }
  return s + '</g>';
}

function coin(x, y, r, rot = 0) {
  const g = id('cg');
  return `<g transform="translate(${x},${y}) rotate(${rot})">
    <defs><radialGradient id="${g}" cx="35%" cy="30%" r="80%"><stop offset="0" stop-color="#fff6b0"/><stop offset=".45" stop-color="#ffc928"/><stop offset="1" stop-color="#d98a00"/></radialGradient></defs>
    <ellipse rx="${r}" ry="${r}" fill="url(#${g})" stroke="${OUTLINE}" stroke-width="${r * 0.12}"/>
    <ellipse rx="${r * 0.72}" ry="${r * 0.72}" fill="none" stroke="#c07800" stroke-width="${r * 0.07}"/>
    <text y="${r * 0.36}" text-anchor="middle" font-family="Luckiest Guy" font-size="${r * 1.05}" fill="#b36b00">$</text>
  </g>`;
}

function title(x, y, text, size, opts = {}) {
  const g = id('tg');
  const c1 = opts.c1 || '#fff7a8', c2 = opts.c2 || '#ffb21e', c3 = opts.c3 || '#ff7a00';
  const anchor = opts.anchor || 'start';
  const rot = opts.rot || 0;
  return `<g transform="translate(${x},${y}) rotate(${rot})">
    <defs><linearGradient id="${g}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset=".55" stop-color="${c2}"/><stop offset="1" stop-color="${c3}"/></linearGradient></defs>
    <text text-anchor="${anchor}" font-family="Luckiest Guy" font-size="${size}" fill="#1e0d03" stroke="#1e0d03" stroke-width="${size * 0.22}" stroke-linejoin="round" transform="translate(${size * 0.05},${size * 0.09})">${text}</text>
    <text text-anchor="${anchor}" font-family="Luckiest Guy" font-size="${size}" fill="url(#${g})" stroke="${OUTLINE}" stroke-width="${size * 0.14}" stroke-linejoin="round" paint-order="stroke">${text}</text>
    <text text-anchor="${anchor}" font-family="Luckiest Guy" font-size="${size}" fill="none" stroke="#fff" stroke-opacity=".35" stroke-width="${size * 0.02}" transform="translate(0,${-size * 0.03})">${text}</text>
  </g>`;
}

function chip(x, y, w, h, text, size, bg1, bg2, rot = 0) {
  const g = id('chip');
  return `<g transform="translate(${x},${y}) rotate(${rot})">
    <defs><linearGradient id="${g}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${bg1}"/><stop offset="1" stop-color="${bg2}"/></linearGradient></defs>
    <rect x="${-w / 2 + 6}" y="${-h / 2 + 10}" width="${w}" height="${h}" rx="${h / 2}" fill="#1e0d03"/>
    <rect x="${-w / 2}" y="${-h / 2}" width="${w}" height="${h}" rx="${h / 2}" fill="url(#${g})" stroke="${OUTLINE}" stroke-width="7"/>
    <rect x="${-w / 2 + 14}" y="${-h / 2 + 8}" width="${w - 28}" height="${h * 0.3}" rx="${h * 0.15}" fill="#fff" opacity=".25"/>
    <text y="${size * 0.36}" text-anchor="middle" font-family="Luckiest Guy" font-size="${size}" fill="#fff" stroke="${OUTLINE}" stroke-width="${size * 0.16}" paint-order="stroke" stroke-linejoin="round">${text}</text>
  </g>`;
}

// ---------- le nugget ----------
// opts: x, y, s (échelle), rot, seed, skin ('normal'|'gold'|'rainbow'|'glitch'), face ('happy'|'smirk'|'shock'|'cool'),
// look ([-1..1] direction du regard), acc: ['crown','ninja','wizard','shades','halo','sweat']
function nugget(o) {
  const s = o.s || 1, seed = o.seed || 7;
  const rx = 112, ry = 92;
  const path = blob(rx, ry, seed);
  const fillId = id('nf'), shadeId = id('ns'), clipId = id('nc'), glowId = id('ng');
  const look = o.look || [0.15, 0.1];
  let defs = '', body = '', front = '', back = '';

  // dégradés de peau
  if (o.skin === 'gold') {
    defs += `<radialGradient id="${fillId}" cx="35%" cy="28%" r="85%"><stop offset="0" stop-color="#fffbe0"/><stop offset=".3" stop-color="#ffe066"/><stop offset=".7" stop-color="#f5b100"/><stop offset="1" stop-color="#b87300"/></radialGradient>`;
  } else if (o.skin === 'rainbow') {
    defs += `<linearGradient id="${fillId}" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#ff5f6d"/><stop offset=".2" stop-color="#ffc24b"/><stop offset=".4" stop-color="#7cff6b"/>
      <stop offset=".6" stop-color="#4fd2ff"/><stop offset=".8" stop-color="#9b6bff"/><stop offset="1" stop-color="#ff5fd2"/></linearGradient>`;
  } else if (o.skin === 'glitch') {
    defs += `<radialGradient id="${fillId}" cx="35%" cy="28%" r="85%"><stop offset="0" stop-color="#f2c6ff"/><stop offset=".45" stop-color="#b44bff"/><stop offset="1" stop-color="#5a0fa8"/></radialGradient>`;
  } else {
    defs += `<radialGradient id="${fillId}" cx="36%" cy="28%" r="85%"><stop offset="0" stop-color="#ffe7a3"/><stop offset=".38" stop-color="#f7b54a"/><stop offset=".78" stop-color="#d9862a"/><stop offset="1" stop-color="#a95c14"/></radialGradient>`;
  }
  defs += `<linearGradient id="${shadeId}" x1="0" y1="0" x2="0" y2="1"><stop offset=".45" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#4a1c00" stop-opacity=".35"/></linearGradient>
    <clipPath id="${clipId}"><path d="${path}"/></clipPath>
    <radialGradient id="${glowId}"><stop offset="0" stop-color="${o.glow || '#ffe680'}" stop-opacity=".9"/><stop offset="1" stop-color="${o.glow || '#ffe680'}" stop-opacity="0"/></radialGradient>`;

  if (o.glow) back += `<circle r="210" fill="url(#${glowId})"/>`;
  if (o.acc?.includes('halo')) {
    back += `<ellipse cy="-128" rx="78" ry="20" fill="none" stroke="#3d2a00" stroke-width="22"/>
      <ellipse cy="-128" rx="78" ry="20" fill="none" stroke="#fff3a0" stroke-width="13"/>
      <ellipse cy="-131" rx="70" ry="15" fill="none" stroke="#fff" stroke-width="4" opacity=".8"/>`;
  }
  if (o.acc?.includes('ninja')) {
    back += `<path d="M95,-38 C140,-50 165,-20 185,-40 C175,-5 140,-10 110,-15Z" fill="#17171d" stroke="${OUTLINE}" stroke-width="6"/>
      <path d="M95,-28 C130,-10 150,25 175,20 C150,45 120,10 100,-8Z" fill="#17171d" stroke="${OUTLINE}" stroke-width="6"/>`;
  }

  // ombre portée
  body += `<ellipse cy="${ry + 18}" rx="${rx * 0.85}" ry="16" fill="#000" opacity=".28"/>`;
  // corps
  body += `<path d="${path}" fill="url(#${fillId})" stroke="${OUTLINE}" stroke-width="8" stroke-linejoin="round"/>`;
  // texture panure
  const r = rng(seed * 13 + 1);
  let crumbs = '';
  const dark = o.skin === 'gold' ? '#d08f00' : o.skin === 'rainbow' ? '#ffffff' : o.skin === 'glitch' ? '#3d0080' : '#b8661a';
  const light = o.skin === 'glitch' ? '#00ffe5' : '#fff1c2';
  for (let i = 0; i < 70; i++) {
    const t = r() * Math.PI * 2, d = Math.sqrt(r());
    const x = Math.cos(t) * rx * d, y = Math.sin(t) * ry * d;
    if (y > -30 && y < 50 && Math.abs(x) < 75) continue; // dégage le visage
    const rr = 2 + r() * 5;
    crumbs += `<ellipse cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" rx="${rr.toFixed(1)}" ry="${(rr * 0.7).toFixed(1)}" fill="${r() < 0.55 ? dark : light}" opacity="${o.skin === 'rainbow' ? 0.35 : 0.55}"/>`;
  }
  body += `<g clip-path="url(#${clipId})">${crumbs}
    <path d="${path}" fill="url(#${shadeId})"/>
    <ellipse cx="-42" cy="-48" rx="46" ry="24" transform="rotate(-25 -42 -48)" fill="#fff" opacity=".45"/>
    <ellipse cx="-66" cy="-30" rx="9" ry="6" fill="#fff" opacity=".6"/>
  </g>`;

  // bandeau ninja (devant le corps, derrière les yeux)
  if (o.acc?.includes('ninja')) {
    body += `<g clip-path="url(#${clipId})"><rect x="-130" y="-42" width="260" height="46" fill="#1b1b22"/><rect x="-130" y="-42" width="260" height="8" fill="#3a3a48"/></g>
      <path d="M-118,-42 L118,-42 M-118,4 L118,4" stroke="${OUTLINE}" stroke-width="5" opacity=".6"/>`;
  }

  // visage
  const face = o.face || 'happy';
  const ex = 38, ey = -16;
  const eyeR = face === 'shock' ? [27, 32] : [24, 28];
  let eyes = '';
  for (const side of [-1, 1]) {
    const cx = side * ex;
    if (face === 'cool' || o.acc?.includes('shades')) continue;
    eyes += `<ellipse cx="${cx}" cy="${ey}" rx="${eyeR[0]}" ry="${eyeR[1]}" fill="#fff" stroke="${OUTLINE}" stroke-width="5"/>`;
    const px = cx + look[0] * 9, py = ey + look[1] * 9;
    const pr = face === 'shock' ? 9 : 14;
    eyes += `<circle cx="${px}" cy="${py}" r="${pr}" fill="#1a0f0a"/>
      <circle cx="${px - pr * 0.35}" cy="${py - pr * 0.4}" r="${pr * 0.38}" fill="#fff"/>
      <circle cx="${px + pr * 0.35}" cy="${py + pr * 0.35}" r="${pr * 0.17}" fill="#fff"/>`;
    if (face === 'smirk') {
      // paupière mi-close (découpée dans l'œil) : regard malin
      const ec = id('eye');
      const lid = o.acc?.includes('ninja') ? '#1b1b22' : '#d88a2e';
      const tilt = side * 7;
      eyes += `<defs><clipPath id="${ec}"><ellipse cx="${cx}" cy="${ey}" rx="${eyeR[0]}" ry="${eyeR[1]}"/></clipPath></defs>
        <g clip-path="url(#${ec})"><rect x="${cx - 40}" y="${ey - 60}" width="80" height="56" fill="${lid}" transform="rotate(${tilt} ${cx} ${ey})"/></g>
        <path d="M${cx - 30},${ey - 4 - tilt * 0.6} L${cx + 30},${ey - 4 + tilt * 0.6}" stroke="${OUTLINE}" stroke-width="6" stroke-linecap="round"/>
        <ellipse cx="${cx}" cy="${ey}" rx="${eyeR[0]}" ry="${eyeR[1]}" fill="none" stroke="${OUTLINE}" stroke-width="5"/>`;
    }
  }
  if (face === 'cool' || o.acc?.includes('shades')) {
    eyes += `<path d="M-74,-34 L74,-34 L70,-24 Q66,6 40,8 Q16,8 10,-18 L-10,-18 Q-16,8 -40,8 Q-66,6 -70,-24Z" fill="#141418" stroke="${OUTLINE}" stroke-width="6" stroke-linejoin="round"/>
      <path d="M-60,-26 L-36,-26 L-48,-2Z M22,-26 L46,-26 L34,-2Z" fill="#fff" opacity=".35"/>`;
  }
  // joues
  let cheeks = '';
  if (face !== 'shock') {
    for (const side of [-1, 1]) cheeks += `<ellipse cx="${side * 70}" cy="${18}" rx="15" ry="9" fill="#ff6f8e" opacity=".55"/>`;
  }
  // bouche
  let mouth = '';
  if (face === 'happy' || face === 'cool') {
    mouth = `<path d="M-30,22 Q0,62 30,22 Q0,32 -30,22Z" fill="#7a1420" stroke="${OUTLINE}" stroke-width="5" stroke-linejoin="round"/>
      <path d="M-14,40 Q0,52 14,40 Q0,34 -14,40Z" fill="#ff7d93"/>`;
  } else if (face === 'smirk') {
    mouth = `<path d="M-26,30 Q8,48 34,18" fill="none" stroke="${OUTLINE}" stroke-width="7" stroke-linecap="round"/>
      <path d="M18,33 L24,44 L29,30Z" fill="#fff" stroke="${OUTLINE}" stroke-width="3"/>`;
  } else if (face === 'shock') {
    mouth = `<ellipse cx="0" cy="40" rx="17" ry="22" fill="#7a1420" stroke="${OUTLINE}" stroke-width="5"/>
      <ellipse cx="0" cy="50" rx="10" ry="8" fill="#ff7d93"/>`;
  }
  front += cheeks + eyes + mouth;

  // accessoires devant
  if (o.acc?.includes('crown')) {
    const cg = id('crown');
    front += `<defs><linearGradient id="${cg}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff3a0"/><stop offset=".5" stop-color="#ffc21a"/><stop offset="1" stop-color="#d98200"/></linearGradient></defs>
      <g transform="translate(6,-92) rotate(8)">
        <path d="M-58,10 L-66,-46 L-32,-18 L0,-58 L32,-18 L66,-46 L58,10Z" fill="url(#${cg})" stroke="${OUTLINE}" stroke-width="7" stroke-linejoin="round"/>
        <rect x="-60" y="2" width="120" height="20" rx="6" fill="url(#${cg})" stroke="${OUTLINE}" stroke-width="7"/>
        <circle cx="0" cy="12" r="8" fill="#ff2e5b" stroke="${OUTLINE}" stroke-width="4"/>
        <circle cx="-34" cy="12" r="6" fill="#2ea8ff" stroke="${OUTLINE}" stroke-width="4"/>
        <circle cx="34" cy="12" r="6" fill="#3be07a" stroke="${OUTLINE}" stroke-width="4"/>
        <circle cx="-66" cy="-48" r="7" fill="#fff3a0" stroke="${OUTLINE}" stroke-width="4"/>
        <circle cx="0" cy="-60" r="8" fill="#fff3a0" stroke="${OUTLINE}" stroke-width="4"/>
        <circle cx="66" cy="-48" r="7" fill="#fff3a0" stroke="${OUTLINE}" stroke-width="4"/>
        <path d="M-44,-6 L-48,-30" stroke="#fff" stroke-width="5" stroke-linecap="round" opacity=".6"/>
      </g>`;
  }
  if (o.acc?.includes('wizard')) {
    front += `<g transform="translate(0,-78) rotate(-10)">
      <path d="M-62,6 Q0,-12 62,6 L18,-128 Q8,-150 -4,-128Z" fill="#7b3cff" stroke="${OUTLINE}" stroke-width="7" stroke-linejoin="round"/>
      <ellipse cx="0" cy="8" rx="92" ry="20" fill="#6a2ee8" stroke="${OUTLINE}" stroke-width="7"/>
      <path d="M-50,-8 Q0,-24 50,-8 L44,-26 Q0,-40 -44,-26Z" fill="#ffd23f" stroke="${OUTLINE}" stroke-width="5"/>
      ${star4(-6, -78, 16, '#ffe14d')}${star4(18, -112, 10, '#fff')}
    </g>`;
  }
  if (o.acc?.includes('sweat')) {
    front += `<path d="M96,-60 Q112,-30 100,-20 Q86,-22 90,-40Z" fill="#7fd3ff" stroke="${OUTLINE}" stroke-width="4"/>`;
  }
  if (o.skin === 'glitch') {
    // décalages RVB façon glitch
    back += `<path d="${path}" transform="translate(-14,4)" fill="#00ffe5" opacity=".7"/><path d="${path}" transform="translate(14,-4)" fill="#ff2e88" opacity=".7"/>`;
  }

  const flip = o.flip ? -1 : 1;
  return `<g transform="translate(${o.x},${o.y}) rotate(${o.rot || 0}) scale(${s * flip},${s})"><defs>${defs}</defs>${back}${body}<g transform="scale(${flip},1)">${front}</g></g>`;
}

function sparkles(seed, n, w, h, colors, minR, maxR, avoid) {
  const r = rng(seed);
  let s = '';
  for (let i = 0; i < n; i++) {
    const x = r() * w, y = r() * h;
    if (avoid && avoid(x, y)) continue;
    s += star4(x, y, minR + r() * (maxR - minR), colors[i % colors.length], r() * 40 - 20, 0.6 + r() * 0.4);
  }
  return s;
}

function vignette(w, h, strength = 0.55) {
  const g = id('vig');
  return `<defs><radialGradient id="${g}" cx="50%" cy="50%" r="75%"><stop offset=".55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="${strength}"/></radialGradient></defs>
    <rect width="${w}" height="${h}" fill="url(#${g})"/>`;
}

// ---------- textes (fr / en) ----------
const LANG = new URLSearchParams(location.search).get('lang') || 'fr';
const TXT = {
  fr: { tag: 'VOLE • COLLECTIONNE • RICHE', steal: 'VOLE SES NUGGETS !', stealSize: 160, sec1: 'NUGGET', sec2: 'SECRET', odds: '1 CHANCE SUR 1000' },
  en: { tag: 'STEAL • COLLECT • GET RICH', steal: 'STEAL THEIR NUGGETS!', stealSize: 150, sec1: 'SECRET', sec2: 'NUGGET', odds: '1 IN 1000 CHANCE' },
}[LANG];

// ---------- compositions ----------
const views = {
  icon() {
    const [w, h] = W.icon;
    return `
      <rect width="${w}" height="${h}" fill="#ff8a00"/>
      ${sunburst(256, 236, 22, 520, '#ffb321', '#ffcf4a', 4)}
      ${(() => { const g = id('ic'); return `<defs><radialGradient id="${g}"><stop offset="0" stop-color="#fff6c8" stop-opacity=".95"/><stop offset=".55" stop-color="#fff0a0" stop-opacity=".25"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs><circle cx="256" cy="236" r="230" fill="url(#${g})"/>`; })()}
      ${coin(70, 120, 30, -20)}${coin(450, 330, 34, 15)}${coin(430, 100, 22, 25)}${coin(84, 360, 22, -10)}
      ${nugget({ x: 256, y: 250, s: 1.55, seed: 7, skin: 'gold', face: 'happy', acc: ['crown'], look: [0.1, 0.15] })}
      ${star4(120, 210, 22, '#fff')}${star4(402, 190, 16, '#fff')}${star4(380, 420, 12, '#fff')}${star4(150, 70, 12, '#fff')}
      ${vignette(w, h, 0.35)}
      ${title(256, 488, 'STEAL A NUGGET', 54, { anchor: 'middle' })}
    `;
  },

  thumb1() {
    const [w, h] = W.thumb1;
    return `
      <defs><linearGradient id="bg1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5b2cff"/><stop offset="1" stop-color="#ff3d9a"/></linearGradient></defs>
      <rect width="${w}" height="${h}" fill="url(#bg1)"/>
      <g opacity=".22">${sunburst(1360, 560, 28, 1500, 'none', '#ffffff', 0)}</g>
      ${sparkles(3, 60, w, h, ['#fff', '#ffe36b', '#9ff5ff'], 6, 18)}
      ${coin(1000, 190, 46, -20)}${coin(1820, 250, 54, 20)}${coin(1760, 900, 40, -15)}${coin(1060, 930, 34, 10)}${coin(1640, 110, 30, 0)}
      ${nugget({ x: 1060, y: 690, s: 1.05, seed: 21, face: 'smirk', acc: ['ninja'], rot: -8, look: [0.6, 0] })}
      ${nugget({ x: 1730, y: 640, s: 1.0, seed: 33, face: 'happy', acc: ['wizard'], rot: 10, look: [-0.6, 0.1] })}
      ${nugget({ x: 1390, y: 600, s: 2.05, seed: 7, skin: 'gold', face: 'happy', acc: ['crown'], glow: '#fff1a0', look: [-0.25, 0.2] })}
      ${nugget({ x: 1420, y: 960, s: 0.85, seed: 44, face: 'cool', rot: -4 })}
      ${vignette(w, h, 0.45)}
      ${title(110, 330, 'STEAL A', 210, { rot: -4 })}
      ${title(90, 560, 'NUGGET!', 250, { rot: -4 })}
      ${chip(470, 720, 720, 104, TXT.tag, 50, '#3be07a', '#0f9d58', -3)}
      ${chip(370, 870, 500, 96, '28 NUGGETS', 52, '#ffcf3a', '#ff8a00', -3)}
    `;
  },

  thumb2() {
    const [w, h] = W.thumb2;
    const stripes = (() => {
      let s = '<g>';
      for (let x = -200; x < w + 200; x += 120) s += `<path d="M${x},${h - 120} l60,0 l-120,120 l-60,0Z" fill="#1e0d03"/>`;
      return `<rect y="${h - 120}" width="${w}" height="120" fill="#ffcc00"/>${s}</g><rect y="${h - 126}" width="${w}" height="10" fill="#1e0d03"/>`;
    })();
    let speed = '';
    const r = rng(9);
    for (let i = 0; i < 14; i++) {
      const y = 380 + r() * 440, x = 200 + r() * 380, l = 160 + r() * 260;
      speed += `<path d="M${x},${y} L${x - l},${y}" stroke="#fff" stroke-width="${6 + r() * 10}" stroke-linecap="round" opacity="${0.35 + r() * 0.4}"/>`;
    }
    return `
      <defs><linearGradient id="bg2" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#ff4d2e"/><stop offset="1" stop-color="#ff9a1f"/></linearGradient></defs>
      <rect width="${w}" height="${h}" fill="url(#bg2)"/>
      <g opacity=".2">${sunburst(1280, 600, 26, 1600, 'none', '#fff', 6)}</g>
      ${speed}
      <!-- voleur ninja qui court, nugget doré levé au-dessus de la tête -->
      ${(() => {
        const limb = (d) => `<path d="${d}" fill="none" stroke="${OUTLINE}" stroke-width="34" stroke-linecap="round" stroke-linejoin="round"/>
          <path d="${d}" fill="none" stroke="#e0913a" stroke-width="20" stroke-linecap="round" stroke-linejoin="round"/>`;
        const hand = (x, y) => `<circle cx="${x}" cy="${y}" r="26" fill="#fff" stroke="${OUTLINE}" stroke-width="8"/>`;
        const shoe = (x, y, r) => `<g transform="translate(${x},${y}) rotate(${r})"><path d="M-34,-14 Q-34,-34 0,-30 Q40,-26 46,4 L46,14 L-34,14Z" fill="#ff3b4f" stroke="${OUTLINE}" stroke-width="8" stroke-linejoin="round"/><rect x="-34" y="4" width="80" height="12" rx="6" fill="#fff" stroke="${OUTLINE}" stroke-width="6"/></g>`;
        return `<g>
          ${limb('M780,780 Q700,850 620,830')}${shoe(600, 836, -18)}
          ${limb('M900,790 Q960,880 1040,930')}${shoe(1062, 930, 16)}
          ${limb('M760,610 Q700,520 740,430')}${hand(744, 430)}
          ${limb('M960,600 Q1020,510 990,430')}${hand(988, 430)}
        </g>`;
      })()}
      ${nugget({ x: 865, y: 690, s: 1.3, seed: 21, face: 'smirk', acc: ['ninja'], rot: 8, look: [0.7, 0] })}
      ${nugget({ x: 866, y: 345, s: 1.0, seed: 7, skin: 'gold', face: 'happy', acc: ['crown'], rot: -6, glow: '#fff3a8', look: [-0.2, 0.3] })}
      ${star4(680, 240, 26, '#fff')}${star4(1060, 290, 18, '#fff')}${star4(1010, 160, 12, '#fff')}
      <!-- victime choquée -->
      ${nugget({ x: 1580, y: 700, s: 1.15, seed: 55, face: 'shock', acc: ['sweat'], rot: -6, look: [-0.8, -0.2] })}
      <text x="1640" y="470" font-family="Luckiest Guy" font-size="190" fill="#fff" stroke="${OUTLINE}" stroke-width="22" paint-order="stroke" transform="rotate(12 1640 470)">!!</text>
      ${stripes}
      ${vignette(w, h, 0.35)}
      ${title(960, 178, TXT.steal, TXT.stealSize, { anchor: 'middle', rot: -2 })}
    `;
  },

  thumb3() {
    const [w, h] = W.thumb3;
    let stars = '';
    const r = rng(5);
    for (let i = 0; i < 180; i++) stars += `<circle cx="${r() * w}" cy="${r() * h}" r="${0.6 + r() * 2.6}" fill="#fff" opacity="${0.3 + r() * 0.7}"/>`;
    const rays = (() => {
      const cols = ['#ff5f6d', '#ffc24b', '#7cff6b', '#4fd2ff', '#9b6bff', '#ff5fd2'];
      let s = '<g transform="translate(1300,560)" opacity=".38">';
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * Math.PI * 2, b = ((i + 0.45) / 24) * Math.PI * 2;
        s += `<path fill="${cols[i % 6]}" d="M0,0 L${Math.cos(a) * 1500},${Math.sin(a) * 1500} L${Math.cos(b) * 1500},${Math.sin(b) * 1500}Z"/>`;
      }
      return s + '</g>';
    })();
    return `
      <defs><radialGradient id="bg3" cx="68%" cy="52%" r="80%"><stop offset="0" stop-color="#3b1a7a"/><stop offset=".6" stop-color="#140a35"/><stop offset="1" stop-color="#05030f"/></radialGradient>
      <radialGradient id="aura3"><stop offset="0" stop-color="#fff" stop-opacity=".9"/><stop offset=".35" stop-color="#d7a6ff" stop-opacity=".5"/><stop offset="1" stop-color="#7b3cff" stop-opacity="0"/></radialGradient></defs>
      <rect width="${w}" height="${h}" fill="url(#bg3)"/>
      ${stars}${rays}
      <circle cx="1300" cy="560" r="520" fill="url(#aura3)"/>
      ${sparkles(8, 50, w, h, ['#fff', '#ffe36b', '#9ff5ff', '#ffb3f0'], 8, 26, (x, y) => Math.hypot(x - 1300, y - 560) < 380)}
      ${nugget({ x: 1300, y: 600, s: 2.35, seed: 7, skin: 'rainbow', face: 'happy', acc: ['halo'], look: [-0.3, 0.2] })}
      ${nugget({ x: 1790, y: 860, s: 0.9, seed: 61, skin: 'glitch', face: 'cool', rot: 12 })}
      ${title(110, 330, TXT.sec1, 220, { rot: -4, c1: '#ffffff', c2: '#ffd1ff', c3: '#b98bff' })}
      ${title(100, 560, TXT.sec2, 250, { rot: -4, c1: '#fff7a8', c2: '#ff7ad9', c3: '#7b5cff' })}
      ${chip(430, 730, 640, 104, TXT.odds, 54, '#ff5fd2', '#7b3cff', -3)}
      ${chip(330, 880, 430, 100, '$2M / SEC', 58, '#3be07a', '#0f9d58', -3)}
    `;
  },
};


// ---------- icônes de Game Pass / produits (512×512, Roblox les recadre en cercle) ----------
function badgeBg(c1, c2, c3, rays) {
  const g = id('bb');
  return `<defs><radialGradient id="${g}" cx="50%" cy="42%" r="70%"><stop offset="0" stop-color="${c1}"/><stop offset=".6" stop-color="${c2}"/><stop offset="1" stop-color="${c3}"/></radialGradient></defs>
    <rect width="512" height="512" fill="url(#${g})"/>
    <g opacity=".22">${sunburst(256, 240, 18, 420, 'none', rays || '#ffffff', 5)}</g>`;
}
function ring(color) {
  // anneau décoratif sur le bord du cercle visible
  return `<circle cx="256" cy="256" r="244" fill="none" stroke="${OUTLINE}" stroke-width="14"/>
    <circle cx="256" cy="256" r="236" fill="none" stroke="${color}" stroke-width="8" opacity=".9"/>`;
}
function bill(x, y, rot) {
  return `<g transform="translate(${x},${y}) rotate(${rot})">
    <rect x="-62" y="-32" width="124" height="64" rx="8" fill="#3fd47a" stroke="${OUTLINE}" stroke-width="7"/>
    <rect x="-50" y="-22" width="100" height="44" rx="5" fill="none" stroke="#1f9e55" stroke-width="4"/>
    <circle r="15" fill="#8ff0b4" stroke="#1f9e55" stroke-width="4"/>
    <text y="8" text-anchor="middle" font-family="Luckiest Guy" font-size="22" fill="#1f7a45">$</text></g>`;
}
function padlock(x, y, s) {
  const g = id('lk');
  return `<g transform="translate(${x},${y}) scale(${s})">
    <defs><linearGradient id="${g}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff3a0"/><stop offset=".5" stop-color="#ffc21a"/><stop offset="1" stop-color="#d98200"/></linearGradient></defs>
    <path d="M-62,-10 L-62,-62 A62,62 0 0 1 62,-62 L62,-10" fill="none" stroke="${OUTLINE}" stroke-width="40" stroke-linecap="round"/>
    <path d="M-62,-10 L-62,-62 A62,62 0 0 1 62,-62 L62,-10" fill="none" stroke="#c9ced8" stroke-width="24" stroke-linecap="round"/>
    <path d="M-52,-62 A52,52 0 0 1 10,-112" fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round" opacity=".7"/>
    <rect x="-100" y="-20" width="200" height="160" rx="30" fill="url(#${g})" stroke="${OUTLINE}" stroke-width="10"/>
    <rect x="-84" y="-6" width="168" height="26" rx="13" fill="#fff" opacity=".35"/>
    <circle cx="0" cy="48" r="22" fill="#4a2a00"/><path d="M-11,52 L11,52 L8,100 L-8,100Z" fill="#4a2a00"/>
  </g>`;
}
function bolt(x, y, s) {
  const g = id('bolt');
  return `<g transform="translate(${x},${y}) scale(${s})">
    <defs><linearGradient id="${g}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fffbe0"/><stop offset=".45" stop-color="#ffe14d"/><stop offset="1" stop-color="#ff9a00"/></linearGradient></defs>
    <path d="M30,-150 L-80,20 L-10,20 L-40,150 L90,-30 L18,-30 L60,-150Z" fill="url(#${g})" stroke="${OUTLINE}" stroke-width="12" stroke-linejoin="round"/>
    <path d="M36,-130 L-50,6" stroke="#fff" stroke-width="8" stroke-linecap="round" opacity=".7"/>
  </g>`;
}
function fry(x, y, rot, len) {
  return `<g transform="translate(${x},${y}) rotate(${rot})">
    <rect x="-11" y="${-len / 2}" width="22" height="${len}" rx="6" fill="#ffd34d" stroke="${OUTLINE}" stroke-width="6"/>
    <rect x="-5" y="${-len / 2 + 8}" width="6" height="${len - 22}" rx="3" fill="#fff2a8" opacity=".9"/></g>`;
}
function friesBox(x, y, s) {
  let fries = '';
  const r = rng(4);
  for (let i = 0; i < 9; i++) fries += fry(-62 + i * 15.5, -78 - r() * 34, -12 + r() * 24, 120 + r() * 30);
  return `<g transform="translate(${x},${y}) scale(${s})">${fries}
    <path d="M-92,-40 L92,-40 L74,110 L-74,110Z" fill="#ff3b4f" stroke="${OUTLINE}" stroke-width="10" stroke-linejoin="round"/>
    <path d="M-92,-40 Q0,0 92,-40" fill="#e02438" stroke="${OUTLINE}" stroke-width="8"/>
    <path d="M-30,30 Q0,60 30,30" fill="none" stroke="#ffd34d" stroke-width="14" stroke-linecap="round"/>
    <circle cx="-32" cy="10" r="9" fill="#ffd34d"/><circle cx="32" cy="10" r="9" fill="#ffd34d"/>
    <path d="M-74,-28 L-66,96" stroke="#fff" stroke-width="8" stroke-linecap="round" opacity=".45"/>
  </g>`;
}

Object.assign(views, {
  pass_cash() {
    return `${badgeBg('#b8ffcf', '#2fd27a', '#0b7a3e')}
      ${bill(150, 335, -22)}${bill(362, 335, 20)}${bill(256, 360, 4)}
      ${coin(92, 250, 34, -15)}${coin(420, 240, 32, 18)}${coin(170, 410, 32, 10)}${coin(352, 418, 36, -10)}${coin(256, 425, 38, 0)}
      ${star4(96, 300, 18, '#fff')}${star4(430, 290, 14, '#fff')}${star4(300, 70, 16, '#fff')}
      ${title(256, 255, '×2', 200, { anchor: 'middle', rot: -6 })}
      ${ring('#8dffb8')}${vignette(512, 512, 0.25)}`;
  },
  pass_vip() {
    return `${badgeBg('#ffe58a', '#c04bff', '#3a0f7a', '#ffe58a')}
      ${sparkles(12, 18, 512, 512, ['#fff', '#ffe36b'], 6, 16, (x, y) => Math.hypot(x - 256, y - 256) > 210 || Math.hypot(x - 256, y - 230) < 150)}
      ${nugget({ x: 256, y: 235, s: 1.2, seed: 7, skin: 'gold', face: 'cool', acc: ['crown'], glow: '#fff1a0' })}
      <g transform="translate(256,400) rotate(-4)">
        <path d="M-200,-20 L-150,-20 L-150,50 L-200,50 L-176,15Z M200,-20 L150,-20 L150,50 L200,50 L176,15Z" fill="#a0186a" stroke="${OUTLINE}" stroke-width="8" stroke-linejoin="round"/>
        <rect x="-160" y="-42" width="320" height="84" rx="16" fill="#ff3d9a" stroke="${OUTLINE}" stroke-width="9"/>
        <rect x="-146" y="-32" width="292" height="20" rx="10" fill="#fff" opacity=".3"/>
      </g>
      ${title(256, 432, 'VIP', 92, { anchor: 'middle', rot: -4 })}
      ${ring('#ffe58a')}${vignette(512, 512, 0.2)}`;
  },
  pass_lock() {
    return `${badgeBg('#b5ecff', '#2f8cff', '#0b2f8a')}
      <circle cx="256" cy="250" r="190" fill="#7fe0ff" opacity=".18"/>
      <circle cx="256" cy="250" r="190" fill="none" stroke="#bff3ff" stroke-width="6" stroke-dasharray="18 14" opacity=".8"/>
      ${padlock(240, 250, 1.05)}
      <g transform="translate(372,350)">
        <circle r="62" fill="#3be07a" stroke="${OUTLINE}" stroke-width="10"/>
        <circle cy="-6" r="46" fill="#7cf0a8" opacity=".35"/>
        <path d="M-30,0 L30,0 M0,-30 L0,30" stroke="#fff" stroke-width="20" stroke-linecap="round"/>
        <path d="M-30,0 L30,0 M0,-30 L0,30" stroke="${OUTLINE}" stroke-width="4" stroke-linecap="round" opacity=".25"/>
      </g>
      ${title(256, 112, '90 SEC', 70, { anchor: 'middle', rot: -4, c1: '#ffffff', c2: '#c9f4ff', c3: '#6fc8ff' })}
      ${star4(110, 330, 16, '#fff')}${star4(410, 170, 12, '#fff')}
      ${ring('#bff3ff')}${vignette(512, 512, 0.25)}`;
  },
  prod_boost() {
    return `${badgeBg('#fff3b0', '#ff8a00', '#c2300a', '#fff3b0')}
      ${bolt(256, 236, 1.25)}
      ${star4(120, 150, 20, '#fff')}${star4(400, 140, 14, '#fff')}${star4(420, 340, 16, '#fff')}${star4(100, 360, 12, '#fff')}
      ${title(256, 440, '×2', 120, { anchor: 'middle', rot: -5 })}
      ${chip(370, 110, 170, 60, '15 MIN', 34, '#3be07a', '#0f9d58', 8)}
      ${ring('#ffe58a')}${vignette(512, 512, 0.2)}`;
  },
  prod_fryrain() {
    let rain = '';
    const r = rng(21);
    for (let i = 0; i < 16; i++) {
      const x = 60 + r() * 392, y = 50 + r() * 210;
      if (Math.hypot(x - 256, y - 256) > 225) continue;
      rain += fry(x, y, -40 + r() * 80, 70 + r() * 30);
    }
    return `${badgeBg('#d6f4ff', '#53b8ff', '#1c5fc9')}
      ${rain}
      ${friesBox(256, 330, 1.05)}
      ${star4(110, 360, 16, '#fff')}${star4(410, 380, 14, '#fff')}
      ${ring('#ffd34d')}${vignette(512, 512, 0.2)}`;
  },
});

if (!window.NO_AUTO) {
const view = new URLSearchParams(location.search).get('view') || 'icon';
const [w, h] = W[view];
document.body.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${views[view]()}</svg>`;
document.fonts.ready.then(() => { document.body.dataset.ready = '1'; });
}
