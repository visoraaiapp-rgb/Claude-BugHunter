// Lecteur vidéo STREAMIX : HLS adaptatif (hls.js) et MP4 multi-qualité, sous-titres, pistes audio,
// vitesse, image dans l'image, plein écran, raccourcis clavier, reprise, épisode suivant,
// annonce maison pour l'offre gratuite et plafond de qualité selon la formule.

import { esc, icon, fmtClock, $, $$, toast } from './ui.js';
import { store } from './store.js';
import { auth } from './auth.js';
import { limits, capFor } from './plans.js';

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
const qLabel = (h) => (h >= 2160 ? '4K' : h >= 1440 ? '1440p' : `${h}p`);
const qBadge = (h) => (h >= 2160 ? 'UHD' : h >= 1080 ? 'Full HD' : h >= 720 ? 'HD' : '');
const upsell = (reason) => window.dispatchEvent(new CustomEvent('sx:upsell', { detail: reason }));

let current = null;

/**
 * Ouvre le lecteur en plein écran.
 * @param {{item:object, ep?:number, start?:number|null, offline?:Blob|null, onClose?:Function}} o
 */
export function openPlayer(o) {
  current?.destroy(false);
  current = new Player(o);
  return current;
}
export const closePlayer = () => current?.destroy(true);
/** Arrête le lecteur sans changer de page (navigation déjà faite). */
export const stopPlayer = () => current?.destroy(false);
export const playerOpen = () => !!current;

class Player {
  constructor({ item, ep = 0, start = null, offline = null, onClose }) {
    this.item = item;
    this.ep = Math.min(Math.max(0, ep), item.episodes.length - 1);
    this.offline = offline;
    this.offlineEp = this.ep;
    this.onClose = onClose;
    this.lim = limits(auth.premium);
    this.saver = store.settings.dataSaver ? 480 : Infinity;
    this.planCap = this.lim.maxHeight;
    this.cap = Math.min(this.planCap, this.saver);
    this.hls = null;
    this.mode = '';
    this.mp4 = [];
    this.mp4Index = 0;
    this.chain = [];
    this.lastSave = 0;
    this.prerollDone = !this.lim.preroll || !!offline;
    this.cleanup = [];
    this.render();
    this.bind();
    this.load(this.ep, start);
  }

  // ---------- rendu ----------
  render() {
    const root = $('#player-root');
    root.innerHTML = `<div class="player" tabindex="-1" role="region" aria-label="Lecteur vidéo">
      <video playsinline preload="auto"></video>
      <div class="pl-shade"></div>
      <div class="pl-top">
        <button class="pl-btn" data-a="close" aria-label="Retour">${icon('back')}</button>
        <div class="pl-title"><strong></strong><span></span></div>
        <span class="pl-q"></span>
      </div>
      <div class="pl-center"><div class="pl-spin" hidden></div><button class="pl-big" data-a="toggle" aria-label="Lecture">${icon('play')}</button></div>
      <div class="pl-flash" aria-hidden="true"></div>
      <div class="pl-tap l" data-tap="-1"></div><div class="pl-tap r" data-tap="1"></div>
      <div class="pl-resume" hidden></div>
      <div class="pl-bottom">
        <div class="pl-seek"><div class="pl-rail"><i class="buf"></i><i class="played"></i></div>
          <input type="range" min="0" max="1000" step="1" value="0" aria-label="Position de lecture"><span class="pl-tip" hidden></span></div>
        <div class="pl-bar">
          <button class="pl-btn" data-a="toggle" aria-label="Lecture / pause">${icon('play')}</button>
          <button class="pl-btn" data-a="rew" aria-label="Reculer de 10 secondes">${icon('rew')}</button>
          <button class="pl-btn" data-a="fwd" aria-label="Avancer de 10 secondes">${icon('fwd')}</button>
          <div class="pl-vol"><button class="pl-btn" data-a="mute" aria-label="Couper le son">${icon('volume')}</button>
            <input type="range" min="0" max="1" step="0.05" aria-label="Volume"></div>
          <span class="pl-time">0:00 / 0:00</span>
          <span class="pl-sp"></span>
          <button class="pl-btn" data-a="next" aria-label="Épisode suivant" hidden>${icon('next')}</button>
          <button class="pl-btn" data-a="eps" aria-label="Épisodes" hidden>${icon('film')}</button>
          <button class="pl-btn" data-a="cc" aria-label="Sous-titres" hidden>${icon('cc')}</button>
          <button class="pl-btn" data-a="menu" aria-label="Réglages">${icon('gear')}</button>
          <button class="pl-btn" data-a="pip" aria-label="Image dans l'image" hidden>${icon('pip')}</button>
          <button class="pl-btn" data-a="full" aria-label="Plein écran">${icon('full')}</button>
        </div>
      </div>
      <div class="pl-menu" hidden></div>
      <aside class="pl-eps" hidden><div class="pl-eps-head"><strong>Épisodes</strong><button class="pl-btn" data-a="eps" aria-label="Fermer">${icon('close')}</button></div><ol></ol></aside>
      <div class="pl-end" hidden></div>
      <div class="pl-ad" hidden></div>
      <pre class="pl-stats" hidden></pre>
    </div>`;
    this.el = $('.player', root);
    this.v = $('video', this.el);
    this.el.classList.add(`sub-${store.settings.subtitleSize}`, `subbg-${store.settings.subtitleBg}`);
    this.v.volume = store.settings.volume ?? 1;
    this.v.muted = !!store.settings.muted;
    this.v.playbackRate = store.settings.speed || 1;
    $('.pl-vol input', this.el).value = this.v.muted ? 0 : this.v.volume;
    $('[data-a=pip]', this.el).hidden = !(document.pictureInPictureEnabled && !this.v.disablePictureInPicture);
    document.documentElement.classList.add('playing');
    requestAnimationFrame(() => this.el.focus());
  }

  setTitles() {
    const ep = this.item.episodes[this.ep];
    $('.pl-title strong', this.el).textContent = this.item.title;
    $('.pl-title span', this.el).textContent = this.item.episodes.length > 1 ? `${this.ep + 1}. ${ep.title}` : (this.item.year || '');
    $('[data-a=next]', this.el).hidden = this.ep >= this.item.episodes.length - 1;
    $('[data-a=eps]', this.el).hidden = this.item.episodes.length < 2;
    $('.pl-eps ol', this.el).innerHTML = this.item.episodes.map((e, i) => {
      const p = store.progressOf(this.item.id, i);
      const pct = p && p.d ? Math.round((p.t / p.d) * 100) : 0;
      return `<li><button data-ep="${i}" class="${i === this.ep ? 'on' : ''}"><b>${i + 1}</b><span>${esc(e.title)}</span>${pct ? `<i style="--p:${pct}%"></i>` : ''}</button></li>`;
    }).join('');
    if ('mediaSession' in navigator) {
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: this.item.episodes.length > 1 ? ep.title : this.item.title,
          artist: 'STREAMIX',
          album: this.item.title,
          artwork: this.item.thumb ? [{ src: this.item.thumb, sizes: '512x512' }] : [{ src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' }],
        });
      } catch { /* non pris en charge */ }
    }
  }

  // ---------- chargement des sources ----------
  async load(ep, start) {
    this.ep = ep;
    this.destroyHls();
    $('.pl-end', this.el).hidden = true;
    this.setTitles();
    this.spinner(true);
    const sources = this.item.episodes[ep]?.sources || [];
    this.chain = [];
    if (this.offline && ep === this.offlineEp) this.chain.push({ kind: 'blob' });
    const hls = sources.find((s) => s.type === 'hls');
    if (hls) this.chain.push({ kind: 'hls', src: hls.src });
    this.mp4 = sources.filter((s) => s.type === 'mp4').sort((a, b) => (b.height || 0) - (a.height || 0));
    if (this.mp4.length) this.chain.push({ kind: 'mp4' });
    if (!this.chain.length) return this.fail('Aucune source vidéo disponible pour ce titre.');
    const p = start ?? store.progressOf(this.item.id, ep);
    this.resumeAt = typeof p === 'number' ? p : p && p.d && p.t > 10 && p.t / p.d < 0.95 ? p.t : 0;
    this.tryNext();
  }

  tryNext() {
    const step = this.chain.shift();
    if (!step) return this.fail('Lecture impossible : la source vidéo ne répond pas. Réessayez plus tard.');
    if (step.kind === 'blob') {
      this.mode = 'blob';
      this.objectUrl = URL.createObjectURL(this.offline);
      this.setSrc(this.objectUrl);
    } else if (step.kind === 'hls') {
      this.startHls(step.src);
    } else {
      this.mode = 'mp4';
      this.setCap(this.mp4.map((s) => s.height || 0));
      const allowed = this.mp4.filter((s) => (s.height || 0) <= this.cap);
      const pool = allowed.length ? allowed : [this.mp4[this.mp4.length - 1]];
      const want = store.settings.quality === '480' ? pool.find((s) => s.height <= 480) || pool[pool.length - 1] : pool[0];
      this.mp4Index = this.mp4.indexOf(want);
      this.setSrc(want.src);
    }
  }

  setSrc(src) {
    this.v.removeAttribute('crossorigin');
    this.v.src = src;
    this.v.load();
    this.afterSource();
  }

  startHls(src) {
    const H = window.Hls;
    if (H && H.isSupported()) {
      this.mode = 'hls';
      this.v.setAttribute('crossorigin', 'anonymous');
      const hls = new H({
        capLevelToPlayerSize: !auth.premium,
        startLevel: -1,
        maxBufferLength: 40,
        enableWorker: true,
        renderTextTracksNatively: true,
      });
      this.hls = hls;
      let netRetry = 0, mediaRetry = 0;
      hls.on(H.Events.MANIFEST_PARSED, () => {
        this.applyHlsCap();
        this.updateCc();
      });
      hls.on(H.Events.LEVEL_SWITCHED, () => this.updateQBadge());
      hls.on(H.Events.SUBTITLE_TRACKS_UPDATED, () => this.updateCc());
      hls.on(H.Events.ERROR, (_e, d) => {
        if (!d.fatal) return;
        if (d.type === H.ErrorTypes.NETWORK_ERROR && netRetry++ < 2) hls.startLoad();
        else if (d.type === H.ErrorTypes.MEDIA_ERROR && mediaRetry++ < 1) hls.recoverMediaError();
        else { this.destroyHls(); this.tryNext(); }
      });
      hls.loadSource(src);
      hls.attachMedia(this.v);
      this.afterSource();
    } else if (this.v.canPlayType('application/vnd.apple.mpegurl')) {
      this.mode = 'native-hls';
      this.v.src = src;
      this.afterSource();
    } else {
      this.tryNext();
    }
  }

  /** Plafond pour la vidéo en cours : offre (avec plancher SD) puis économiseur de données. */
  setCap(heights) {
    this.planCap = capFor(this.lim.maxHeight, heights);
    this.cap = Math.min(this.planCap, this.saver);
  }

  applyHlsCap() {
    const levels = this.hls?.levels || [];
    this.setCap(levels.map((l) => l.height || 0));
    let maxIdx = -1;
    levels.forEach((l, i) => { if ((l.height || 0) <= this.cap && (maxIdx < 0 || l.height >= levels[maxIdx].height)) maxIdx = i; });
    if (maxIdx < 0 && levels.length) maxIdx = levels.reduce((m, l, i) => (l.height < levels[m].height ? i : m), 0);
    this.hls.autoLevelCapping = isFinite(this.cap) ? maxIdx : -1;
    if (store.settings.quality === 'max' && maxIdx >= 0) this.hls.currentLevel = maxIdx;
    else if (store.settings.quality === '480') {
      const i = levels.findIndex((l) => l.height <= 480);
      if (i >= 0) this.hls.currentLevel = i;
    }
  }

  afterSource() {
    const v = this.v;
    const onMeta = () => {
      if (this.resumeAt && v.duration && this.resumeAt < v.duration - 5) {
        v.currentTime = this.resumeAt;
        this.showResume(this.resumeAt);
      }
      this.resumeAt = 0;
      this.updateQBadge();
      this.updateCc();
      if (this.prerollDone) this.play();
      else this.preroll();
    };
    v.addEventListener('loadedmetadata', onMeta, { once: true });
  }

  destroyHls() {
    if (this.hls) { try { this.hls.destroy(); } catch { /* déjà détruit */ } this.hls = null; }
    if (this.objectUrl) { URL.revokeObjectURL(this.objectUrl); this.objectUrl = null; }
  }

  fail(msg) {
    this.spinner(false);
    const end = $('.pl-end', this.el);
    end.hidden = false;
    end.innerHTML = `<div class="pl-end-box"><h3>Oups</h3><p>${esc(msg)}</p><div class="btns"><button class="btn" data-a="retry">Réessayer</button><button class="btn ghost" data-a="close">Fermer</button></div></div>`;
  }

  // ---------- annonce maison (offre gratuite) ----------
  preroll() {
    const ad = $('.pl-ad', this.el);
    ad.hidden = false;
    let n = 5;
    ad.innerHTML = `<div class="pl-ad-box"><span class="pill">Annonce</span>
      <img src="/assets/emblem.svg" alt="" width="84" height="64">
      <h3>Regardez sans annonce, en qualité maximale</h3>
      <p>Les packs Premium STREAMIX commencent à 2,99 €, sans abonnement ni renouvellement automatique.</p>
      <div class="btns"><a class="btn" href="#/premium" data-a="ad-premium">Voir les packs</a><button class="btn ghost" data-a="ad-skip" disabled>Passer dans <b>${n}</b> s</button></div></div>`;
    const t = setInterval(() => {
      n -= 1;
      const b = $('[data-a=ad-skip]', ad);
      if (!b) return clearInterval(t);
      if (n <= 0) { clearInterval(t); b.disabled = false; b.textContent = 'Passer l\'annonce'; this.adTimer = setTimeout(() => this.endPreroll(), 2500); }
      else $('b', b).textContent = n;
    }, 1000);
    this.cleanup.push(() => { clearInterval(t); clearTimeout(this.adTimer); });
  }
  endPreroll() {
    clearTimeout(this.adTimer);
    this.prerollDone = true;
    $('.pl-ad', this.el).hidden = true;
    this.play();
  }

  showResume(t) {
    const r = $('.pl-resume', this.el);
    r.hidden = false;
    r.innerHTML = `Reprise à ${fmtClock(t)} <button data-a="restart">Recommencer</button>`;
    clearTimeout(this.resumeT);
    this.resumeT = setTimeout(() => { r.hidden = true; }, 7000);
  }

  // ---------- commandes ----------
  play() {
    const p = this.v.play();
    if (p?.catch) p.catch(() => this.el.classList.add('paused'));
  }
  toggle() { if (!this.prerollDone) return; this.v.paused || this.v.ended ? this.play() : this.v.pause(); }
  seekBy(s) {
    if (!isFinite(this.v.duration)) return;
    this.v.currentTime = Math.max(0, Math.min(this.v.duration - 0.5, this.v.currentTime + s));
    this.flash(s > 0 ? `+${s} s` : `${s} s`);
  }
  setVolume(x) {
    this.v.volume = Math.max(0, Math.min(1, x));
    this.v.muted = this.v.volume === 0;
    store.state.settings.volume = this.v.volume;
    store.state.settings.muted = this.v.muted;
    this.flash(`Volume ${Math.round(this.v.volume * 100)} %`);
  }
  toggleMute() {
    this.v.muted = !this.v.muted;
    if (!this.v.muted && this.v.volume === 0) this.v.volume = 0.5;
    store.state.settings.muted = this.v.muted;
  }
  async toggleFull() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (this.el.requestFullscreen) await this.el.requestFullscreen({ navigationUI: 'hide' });
      else if (this.v.webkitEnterFullscreen) this.v.webkitEnterFullscreen();
      if (document.fullscreenElement) screen.orientation?.lock?.('landscape').catch(() => {});
    } catch { /* refusé */ }
  }
  async togglePip() {
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await this.v.requestPictureInPicture();
    } catch { toast('Image dans l\'image indisponible.'); }
  }
  setSpeed(s) {
    this.v.playbackRate = s;
    store.setSetting('speed', s);
    this.flash(`Vitesse ×${String(s).replace('.', ',')}`);
  }
  flash(text) {
    const f = $('.pl-flash', this.el);
    f.textContent = text;
    f.classList.remove('on');
    void f.offsetWidth;
    f.classList.add('on');
  }
  spinner(on) { $('.pl-spin', this.el).hidden = !on; }

  saveProgress(force = false) {
    const v = this.v;
    if (!v.duration || !isFinite(v.duration) || v.currentTime < 1) return;
    if (!force && Date.now() - this.lastSave < 5000) return;
    this.lastSave = Date.now();
    store.setProgress(this.item, this.ep, v.currentTime, v.duration);
  }

  next() {
    if (this.ep < this.item.episodes.length - 1) {
      this.saveProgress(true);
      this.load(this.ep + 1, 0);
      this.onEpisode?.(this.ep);
    }
  }

  onEnded() {
    this.saveProgress(true);
    const end = $('.pl-end', this.el);
    const hasNext = this.ep < this.item.episodes.length - 1;
    if (hasNext && store.settings.autoplayNext) {
      let n = 8;
      end.hidden = false;
      end.innerHTML = `<div class="pl-end-box"><span class="muted">Épisode suivant</span><h3>${esc(this.item.episodes[this.ep + 1].title)}</h3>
        <div class="btns"><button class="btn" data-a="next">Lire maintenant (<b>${n}</b>)</button><button class="btn ghost" data-a="cancel-next">Annuler</button></div></div>`;
      clearInterval(this.nextT);
      this.nextT = setInterval(() => {
        n -= 1;
        const b = $('[data-a=next] b', end);
        if (!b) return clearInterval(this.nextT);
        if (n <= 0) { clearInterval(this.nextT); this.next(); } else b.textContent = n;
      }, 1000);
    } else {
      end.hidden = false;
      end.innerHTML = `<div class="pl-end-box"><h3>${esc(this.item.title)}</h3><p class="muted">${hasNext ? 'Fin de l\'épisode.' : 'Fin de la lecture.'}</p>
        <div class="btns">${hasNext ? '<button class="btn" data-a="next">Épisode suivant</button>' : ''}<button class="btn ${hasNext ? 'ghost' : ''}" data-a="replay">Revoir</button><button class="btn ghost" data-a="close">Fermer</button></div></div>`;
    }
  }

  // ---------- qualité, sous-titres, menu ----------
  qualities() {
    if (this.mode === 'hls' && this.hls) {
      return this.hls.levels.map((l, i) => ({ i, h: l.height || 0, br: l.bitrate })).sort((a, b) => b.h - a.h || b.br - a.br)
        .filter((q, k, arr) => arr.findIndex((x) => x.h === q.h) === k);
    }
    if (this.mode === 'mp4') return this.mp4.map((s, i) => ({ i, h: s.height || 0 }));
    return [];
  }
  currentHeight() {
    if (this.mode === 'hls' && this.hls && this.hls.currentLevel >= 0) return this.hls.levels[this.hls.currentLevel]?.height || this.v.videoHeight;
    return this.v.videoHeight || 0;
  }
  updateQBadge() {
    const h = this.currentHeight();
    $('.pl-q', this.el).textContent = h ? [qLabel(h), qBadge(h)].filter(Boolean).join(' · ') : '';
  }
  setQuality(q) {
    if (q.h > this.cap) {
      upsell(q.h > this.planCap ? 'quality' : 'datasaver');
      return;
    }
    if (this.mode === 'hls') {
      this.hls.currentLevel = q.i;
    } else if (this.mode === 'mp4' && q.i !== this.mp4Index) {
      const t = this.v.currentTime, paused = this.v.paused;
      this.mp4Index = q.i;
      this.resumeAt = 0;
      this.v.src = this.mp4[q.i].src;
      this.v.addEventListener('loadedmetadata', () => { this.v.currentTime = t; if (!paused) this.play(); this.updateQBadge(); }, { once: true });
    }
    this.flash(qLabel(q.h));
  }
  setAuto() {
    if (this.mode === 'hls') { this.hls.currentLevel = -1; this.applyHlsCap(); }
    this.flash('Qualité automatique');
  }

  subtitleTracks() {
    if (this.mode === 'hls' && this.hls) return this.hls.subtitleTracks.map((t, i) => ({ i, label: t.name || t.lang || `Piste ${i + 1}` }));
    return [...this.v.textTracks].map((t, i) => ({ i, label: t.label || t.language || `Piste ${i + 1}`, kind: t.kind }))
      .filter((t) => /subtitles|captions/.test(t.kind));
  }
  currentSub() {
    if (this.mode === 'hls' && this.hls) return this.hls.subtitleDisplay ? this.hls.subtitleTrack : -1;
    return [...this.v.textTracks].findIndex((t) => t.mode === 'showing');
  }
  setSub(i) {
    if (this.mode === 'hls' && this.hls) {
      this.hls.subtitleTrack = i;
      this.hls.subtitleDisplay = i >= 0;
    } else {
      [...this.v.textTracks].forEach((t, k) => { t.mode = k === i ? 'showing' : 'disabled'; });
    }
    this.flash(i >= 0 ? 'Sous-titres activés' : 'Sous-titres désactivés');
  }
  updateCc() { $('[data-a=cc]', this.el).hidden = this.subtitleTracks().length === 0; }

  audioTracks() {
    return this.mode === 'hls' && this.hls ? this.hls.audioTracks.map((t, i) => ({ i, label: t.name || t.lang || `Audio ${i + 1}` })) : [];
  }

  menu(panel = 'main') {
    const m = $('.pl-menu', this.el);
    if (panel === null || (panel === 'main' && !m.hidden && m.dataset.panel === 'main')) { m.hidden = true; return; }
    m.hidden = false;
    m.dataset.panel = panel;
    const back = `<button class="pl-mi back" data-menu="main">${icon('left')} Retour</button>`;
    const opt = (on, label, attrs, extra = '') => `<button class="pl-mi ${on ? 'on' : ''}" ${attrs}>${on ? icon('check') : '<i class="sp"></i>'}<span>${label}</span>${extra}</button>`;
    if (panel === 'main') {
      const h = this.currentHeight();
      const subs = this.subtitleTracks();
      const auds = this.audioTracks();
      m.innerHTML = `
        <button class="pl-mi" data-menu="quality"><span>Qualité</span><em>${this.mode === 'hls' && this.hls?.autoLevelEnabled ? 'Auto' : ''} ${h ? qLabel(h) : ''}</em>${icon('right')}</button>
        <button class="pl-mi" data-menu="speed"><span>Vitesse</span><em>×${String(this.v.playbackRate).replace('.', ',')}</em>${icon('right')}</button>
        ${subs.length ? `<button class="pl-mi" data-menu="subs"><span>Sous-titres</span><em>${this.currentSub() >= 0 ? 'Activés' : 'Désactivés'}</em>${icon('right')}</button>` : ''}
        ${auds.length > 1 ? `<button class="pl-mi" data-menu="audio"><span>Audio</span><em>${esc(auds[this.hls.audioTrack]?.label || '')}</em>${icon('right')}</button>` : ''}
        <button class="pl-mi" data-a="stats"><span>Infos techniques</span><em>${$('.pl-stats', this.el).hidden ? 'Masquées' : 'Affichées'}</em></button>`;
    } else if (panel === 'quality') {
      const qs = this.qualities();
      const auto = this.mode === 'hls' ? opt(this.hls?.autoLevelEnabled, `Automatique${isFinite(this.cap) ? ` (jusqu'à ${qLabel(this.cap)})` : ''}`, 'data-q="auto"') : '';
      const curH = this.currentHeight();
      m.innerHTML = back + auto + (qs.length ? qs.map((q) => {
        const locked = q.h > this.cap;
        const on = this.mode === 'hls' ? !this.hls.autoLevelEnabled && this.hls.currentLevel === q.i : q.i === this.mp4Index;
        return opt(on && !locked, qLabel(q.h), `data-q="${q.i}" data-h="${q.h}"`, `${qBadge(q.h) ? `<em>${qBadge(q.h)}</em>` : ''}${locked ? `<span class="lock">${icon('lock')} Premium</span>` : ''}`);
      }).join('') : `<p class="pl-mn">Qualité fixée par la source${curH ? ` (${qLabel(curH)})` : ''}.</p>`)
        + (!auth.premium ? '<a class="pl-mn up" href="#/premium" data-a="close-menu">Débloquez la qualité maximale avec Premium</a>' : '');
    } else if (panel === 'speed') {
      m.innerHTML = back + SPEEDS.map((s) => opt(this.v.playbackRate === s, s === 1 ? 'Normale' : `×${String(s).replace('.', ',')}`, `data-speed="${s}"`)).join('');
    } else if (panel === 'subs') {
      const cur = this.currentSub();
      m.innerHTML = back + opt(cur < 0, 'Désactivés', 'data-sub="-1"') + this.subtitleTracks().map((t) => opt(cur === t.i, esc(t.label), `data-sub="${t.i}"`)).join('');
    } else if (panel === 'audio') {
      m.innerHTML = back + this.audioTracks().map((t) => opt(this.hls.audioTrack === t.i, esc(t.label), `data-audio="${t.i}"`)).join('');
    }
  }

  stats() {
    const s = $('.pl-stats', this.el);
    if (s.hidden) return;
    const v = this.v;
    const q = v.getVideoPlaybackQuality?.();
    let buf = 0;
    for (let i = 0; i < v.buffered.length; i++) if (v.buffered.start(i) <= v.currentTime && v.buffered.end(i) >= v.currentTime) buf = v.buffered.end(i) - v.currentTime;
    const lvl = this.hls && this.hls.currentLevel >= 0 ? this.hls.levels[this.hls.currentLevel] : null;
    let host = '';
    try { host = this.mode === 'blob' ? 'hors ligne' : new URL(this.hls?.url || v.currentSrc).host; } catch { /* rien */ }
    s.textContent = [
      `Source      ${this.mode.toUpperCase()} · ${host}`,
      `Image       ${v.videoWidth}×${v.videoHeight}`,
      lvl ? `Débit       ${(lvl.bitrate / 1e6).toFixed(2)} Mb/s` : null,
      this.hls ? `Bande pass. ${(this.hls.bandwidthEstimate / 1e6).toFixed(1)} Mb/s` : null,
      `Tampon      ${buf.toFixed(1)} s`,
      q ? `Images      ${q.droppedVideoFrames} perdues / ${q.totalVideoFrames}` : null,
      `Plafond     ${isFinite(this.cap) ? qLabel(this.cap) : 'aucun'}`,
    ].filter(Boolean).join('\n');
  }

  // ---------- événements ----------
  bind() {
    const el = this.el, v = this.v;
    const seek = $('.pl-seek input', el), tip = $('.pl-tip', el);
    const played = $('.pl-rail .played', el), buf = $('.pl-rail .buf', el), time = $('.pl-time', el);
    let dragging = false;

    const setIcons = () => {
      const pl = v.paused || v.ended;
      el.classList.toggle('paused', pl);
      for (const b of $$('[data-a=toggle]', el)) b.innerHTML = icon(pl ? 'play' : 'pause');
      $('[data-a=mute]', el).innerHTML = icon(v.muted || v.volume === 0 ? 'mute' : 'volume');
      $('[data-a=full]', el).innerHTML = icon(document.fullscreenElement ? 'unfull' : 'full');
    };
    const onTime = () => {
      const d = v.duration || 0;
      if (!dragging && d) {
        seek.value = Math.round((v.currentTime / d) * 1000);
        played.style.width = `${(v.currentTime / d) * 100}%`;
      }
      let end = 0;
      for (let i = 0; i < v.buffered.length; i++) if (v.buffered.start(i) <= v.currentTime + 1) end = Math.max(end, v.buffered.end(i));
      buf.style.width = d ? `${(end / d) * 100}%` : '0';
      time.textContent = `${fmtClock(v.currentTime)} / ${fmtClock(d)}`;
      this.saveProgress();
      this.stats();
    };
    v.addEventListener('timeupdate', onTime);
    v.addEventListener('progress', onTime);
    v.addEventListener('play', setIcons);
    v.addEventListener('pause', () => { setIcons(); this.saveProgress(true); this.showControls(); });
    v.addEventListener('volumechange', () => { setIcons(); $('.pl-vol input', el).value = v.muted ? 0 : v.volume; });
    v.addEventListener('waiting', () => this.spinner(true));
    v.addEventListener('playing', () => { this.spinner(false); $('.pl-end', el).hidden = true; });
    v.addEventListener('canplay', () => this.spinner(false));
    v.addEventListener('ended', () => { setIcons(); this.onEnded(); });
    v.addEventListener('resize', () => this.updateQBadge());
    v.addEventListener('error', () => {
      if (this.mode === 'mp4') {
        // variante suivante (qualité inférieure), sinon source suivante
        const nextIdx = this.mp4.findIndex((s, i) => i > this.mp4Index && (s.height || 0) <= this.cap);
        if (nextIdx > 0) { this.mp4Index = nextIdx; this.v.src = this.mp4[nextIdx].src; return; }
      }
      if (this.mode !== 'hls') this.tryNext();
    });

    seek.addEventListener('input', () => {
      dragging = true;
      const d = v.duration || 0;
      const t = (seek.value / 1000) * d;
      played.style.width = `${seek.value / 10}%`;
      tip.hidden = false;
      tip.textContent = fmtClock(t);
      tip.style.left = `${seek.value / 10}%`;
    });
    seek.addEventListener('change', () => {
      dragging = false;
      tip.hidden = true;
      if (v.duration) v.currentTime = (seek.value / 1000) * v.duration;
    });
    seek.addEventListener('pointermove', (e) => {
      if (dragging || !v.duration) return;
      const r = seek.getBoundingClientRect();
      const x = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
      tip.hidden = false;
      tip.textContent = fmtClock(x * v.duration);
      tip.style.left = `${x * 100}%`;
    });
    seek.addEventListener('pointerleave', () => { if (!dragging) tip.hidden = true; });
    $('.pl-vol input', el).addEventListener('input', (e) => { v.volume = +e.target.value; v.muted = v.volume === 0; store.state.settings.volume = v.volume; store.state.settings.muted = v.muted; });

    el.addEventListener('click', (e) => {
      const t = e.target.closest('[data-a],[data-menu],[data-q],[data-speed],[data-sub],[data-audio],[data-ep]');
      if (!t) {
        if (e.target === v || e.target.classList.contains('pl-shade')) {
          if (matchMedia('(pointer:coarse)').matches) this.showControls(true); else this.toggle();
        }
        if (!e.target.closest('.pl-menu') && !e.target.closest('[data-a=menu]')) $('.pl-menu', el).hidden = true;
        return;
      }
      const a = t.dataset.a;
      if (t.dataset.menu) return this.menu(t.dataset.menu);
      if (t.dataset.q) {
        if (t.dataset.q === 'auto') this.setAuto();
        else this.setQuality(this.qualities().find((q) => String(q.i) === t.dataset.q));
        return this.menu(null);
      }
      if (t.dataset.speed) { this.setSpeed(+t.dataset.speed); return this.menu(null); }
      if (t.dataset.sub) { this.setSub(+t.dataset.sub); return this.menu(null); }
      if (t.dataset.audio) { this.hls.audioTrack = +t.dataset.audio; return this.menu(null); }
      if (t.dataset.ep) {
        this.saveProgress(true);
        $('.pl-eps', el).hidden = true;
        this.load(+t.dataset.ep, null);
        this.onEpisode?.(this.ep);
        return;
      }
      switch (a) {
        case 'toggle': return this.toggle();
        case 'rew': return this.seekBy(-10);
        case 'fwd': return this.seekBy(10);
        case 'mute': return this.toggleMute();
        case 'full': return this.toggleFull();
        case 'pip': return this.togglePip();
        case 'menu': return this.menu('main');
        case 'close-menu': return this.menu(null);
        case 'cc': return this.subtitleTracks().length && this.menu('subs');
        case 'eps': { const p = $('.pl-eps', el); p.hidden = !p.hidden; return; }
        case 'next': clearInterval(this.nextT); return this.next();
        case 'cancel-next': clearInterval(this.nextT); $('.pl-end', el).hidden = true; return;
        case 'replay': $('.pl-end', el).hidden = true; v.currentTime = 0; return this.play();
        case 'restart': $('.pl-resume', el).hidden = true; v.currentTime = 0; return;
        case 'retry': this.load(this.ep, v.currentTime || null); return;
        case 'stats': { const s = $('.pl-stats', el); s.hidden = !s.hidden; this.stats(); return this.menu('main'); }
        case 'ad-skip': return this.endPreroll();
        case 'ad-premium': return this.destroy(true, false);
        case 'close': return this.destroy(true);
        default:
      }
    });

    // double appui sur mobile : ±10 s
    let lastTap = 0;
    for (const z of $$('.pl-tap', el)) {
      z.addEventListener('pointerup', (e) => {
        if (e.pointerType === 'mouse') { this.toggle(); return; }
        const now = Date.now();
        if (now - lastTap < 320) { this.seekBy(10 * +z.dataset.tap); lastTap = 0; } else { lastTap = now; this.showControls(true); }
      });
    }

    // masquage automatique des commandes
    const move = () => this.showControls();
    el.addEventListener('pointermove', move);
    this.showControls();

    const onKey = (e) => {
      if (e.target.closest?.('input[type=text],input[type=email],textarea')) return;
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const k = e.key;
      const map = {
        ' ': () => this.toggle(), k: () => this.toggle(), K: () => this.toggle(),
        ArrowLeft: () => this.seekBy(-10), j: () => this.seekBy(-10), J: () => this.seekBy(-10),
        ArrowRight: () => this.seekBy(10), l: () => this.seekBy(10), L: () => this.seekBy(10),
        ArrowUp: () => this.setVolume(v.volume + 0.1), ArrowDown: () => this.setVolume(v.volume - 0.1),
        m: () => this.toggleMute(), M: () => this.toggleMute(), f: () => this.toggleFull(), F: () => this.toggleFull(),
        c: () => { const s = this.subtitleTracks(); if (s.length) this.setSub(this.currentSub() >= 0 ? -1 : s[0].i); },
        n: () => this.next(), N: () => this.next(), p: () => this.togglePip(), P: () => this.togglePip(),
        i: () => { const s = $('.pl-stats', el); s.hidden = !s.hidden; this.stats(); },
        '>': () => this.setSpeed(SPEEDS[Math.min(SPEEDS.length - 1, SPEEDS.indexOf(v.playbackRate) + 1)] || 1),
        '<': () => this.setSpeed(SPEEDS[Math.max(0, SPEEDS.indexOf(v.playbackRate) - 1)] || 1),
        Escape: () => { if (!$('.pl-menu', el).hidden) this.menu(null); else if (!document.fullscreenElement) this.destroy(true); },
      };
      if (/^[0-9]$/.test(k) && v.duration) { v.currentTime = (v.duration * +k) / 10; e.preventDefault(); return; }
      const fn = map[k];
      if (!fn) return;
      if (k === ' ' && e.target.closest?.('.pl-menu,.pl-eps,.pl-end,.pl-ad')) return;
      e.preventDefault();
      fn();
      this.showControls();
    };
    document.addEventListener('keydown', onKey);
    const onFs = () => setIcons();
    document.addEventListener('fullscreenchange', onFs);
    const onHide = () => { if (document.hidden) this.saveProgress(true); };
    document.addEventListener('visibilitychange', onHide);
    const onUnload = () => this.saveProgress(true);
    window.addEventListener('pagehide', onUnload);
    this.cleanup.push(() => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('fullscreenchange', onFs);
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onUnload);
    });

    if ('mediaSession' in navigator) {
      const ms = navigator.mediaSession;
      const set = (a, f) => { try { ms.setActionHandler(a, f); } catch { /* non pris en charge */ } };
      set('play', () => this.play());
      set('pause', () => v.pause());
      set('seekbackward', () => this.seekBy(-10));
      set('seekforward', () => this.seekBy(10));
      set('nexttrack', this.ep < this.item.episodes.length - 1 ? () => this.next() : null);
    }
  }

  showControls(force = false) {
    this.el.classList.remove('idle');
    clearTimeout(this.idleT);
    this.idleT = setTimeout(() => {
      if (!this.v.paused && $('.pl-menu', this.el).hidden && $('.pl-eps', this.el).hidden) this.el.classList.add('idle');
    }, force ? 3500 : 2800);
  }

  /** Ferme le lecteur. navigate=false : ne revient pas à la page précédente. */
  destroy(fromUser = true, navigate = true) {
    if (this.dead) return;
    this.dead = true;
    this.saveProgress(true);
    clearInterval(this.nextT);
    clearTimeout(this.idleT);
    clearTimeout(this.resumeT);
    for (const f of this.cleanup) f();
    if (document.pictureInPictureElement === this.v) document.exitPictureInPicture().catch(() => {});
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    this.v.pause();
    this.destroyHls();
    this.v.removeAttribute('src');
    this.v.load();
    $('#player-root').innerHTML = '';
    document.documentElement.classList.remove('playing');
    if (current === this) current = null;
    if (fromUser && navigate) this.onClose?.();
  }
}
