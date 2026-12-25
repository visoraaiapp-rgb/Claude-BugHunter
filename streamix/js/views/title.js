// Fiche d'un titre (synopsis, épisodes, crédits, licence, titres similaires) et lecture.

import { $, $$, esc, icon, card, row, bindRows, fmtDuration, artFor, safeUrl, toast, skeletonCards } from '../ui.js';
import { store } from '../store.js';
import { auth } from '../auth.js';
import { limits } from '../plans.js';
import { getTitle, similar } from '../catalog.js';
import * as dl from '../downloads.js';
import { openPlayer } from '../player.js';
import { requireAuth } from './account.js';
import { back, go } from '../app.js';

const cache = new Map();
async function load(id) {
  if (!cache.has(id)) cache.set(id, getTitle(id).catch((e) => { cache.delete(id); throw e; }));
  return cache.get(id);
}

function renderTitle(main, it) {
  const last = store.lastEpisode(it.id);
  const resume = last && last.d && last.t / last.d < 0.95 ? last : null;
  const multi = it.episodes.length > 1;
  const img = safeUrl(it.backdrop);
  const poster = safeUrl(it.thumb || it.poster);
  const rating = store.data.ratings[it.id] || 0;
  const playHref = `#/watch/${encodeURIComponent(it.id)}${resume ? `?ep=${resume.ep || 0}` : ''}`;
  const playLabel = resume ? `Reprendre${multi ? ` · épisode ${(resume.ep || 0) + 1}` : ''}` : multi ? 'Lire l\'épisode 1' : 'Lecture';
  const credits = Object.entries(it.credits || {});
  const lic = it.license;
  main.innerHTML = `<article class="detail" data-id="${esc(it.id)}" data-title="${esc(it.title)}">
    <div class="detail-bg ${img && img === it.thumb ? 'blur' : ''}">${img ? `<img src="${esc(img)}" alt="" data-fallback class="cover">` : artFor(it, 'cover')}</div>
    <div class="detail-in">
      <div class="detail-poster" data-title="${esc(it.title)}">${poster ? `<img src="${esc(poster)}" alt="Affiche de ${esc(it.title)}" data-fallback>` : artFor(it)}</div>
      <div class="detail-info">
        <span class="eyebrow">${esc(it.kindLabel)}${it.tagline ? ` · ${esc(it.tagline)}` : ''}</span>
        <h1>${esc(it.title)}</h1>
        <p class="facts">${[it.year, multi ? `${it.episodes.length} épisodes` : fmtDuration(it.duration)].filter(Boolean).map(esc).join(' · ')}
          ${it.hd ? '<span class="tag hd">HD</span>' : ''}${it.score ? `<span class="tag">${icon('star')} ${it.score.toFixed(1).replace('.', ',')}/5</span>` : ''}</p>
        ${it.genres?.length ? `<div class="chips">${it.genres.map((g) => `<span class="chip static">${esc(g)}</span>`).join('')}</div>` : ''}
        <div class="actions">
          <a class="btn play lg" href="${playHref}">${icon('play')} ${esc(playLabel)}</a>
          ${resume ? `<div class="resume-bar"><i style="width:${Math.round((resume.t / resume.d) * 100)}%"></i></div>` : ''}
          <button class="btn icon ghost" data-act="list" aria-label="Ma liste" title="Ma liste">${icon(store.inList(it.id) ? 'check' : 'plus')}</button>
          <button class="btn icon ghost ${rating === 1 ? 'on' : ''}" data-act="up" aria-label="J'aime" title="J'aime">${icon('up')}</button>
          <button class="btn icon ghost ${rating === -1 ? 'on' : ''}" data-act="down" aria-label="Je n'aime pas" title="Je n'aime pas">${icon('down')}</button>
          <button class="btn icon ghost" data-act="share" aria-label="Partager" title="Partager">${icon('share')}</button>
          ${!multi && it.episodes[0]?.sources.some((s) => s.type === 'mp4') ? `<button class="btn icon ghost" data-act="dl" data-ep="0" aria-label="Télécharger" title="Télécharger (Premium)">${icon('download')}</button>` : ''}
        </div>
        <div class="syn ${it.synopsis.length > 420 ? 'clamp' : ''}"><p>${esc(it.synopsis || 'Aucun résumé disponible.')}</p>${it.synopsis.length > 420 ? '<button class="link" data-act="more">Lire la suite</button>' : ''}</div>
        ${credits.length ? `<dl class="credits">${credits.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : ''}
        ${lic ? `<p class="license">${icon('info')} ${esc(lic.name)}${lic.url ? ` · <a href="${esc(safeUrl(lic.url))}" target="_blank" rel="noopener">texte de la licence</a>` : ''}${lic.attribution ? ` · ${esc(lic.attribution)}` : ''}${lic.page ? ` · <a href="${esc(safeUrl(lic.page))}" target="_blank" rel="noopener">page source</a>` : ''}</p>` : ''}
      </div>
    </div>
  </article>
  ${multi ? `<section class="episodes page wide"><h2>Épisodes</h2><ol class="ep-list">${it.episodes.map((e, i) => {
    const p = store.progressOf(it.id, i);
    const pct = p && p.d ? Math.round((p.t / p.d) * 100) : 0;
    return `<li><a href="#/watch/${encodeURIComponent(it.id)}?ep=${i}" class="ep ${resume && (resume.ep || 0) === i ? 'cur' : ''}">
      <b>${i + 1}</b><span class="ep-t"><strong>${esc(e.title)}</strong><em>${esc(fmtDuration(e.duration))}${e.sources[0]?.height ? ` · ${e.sources[0].height >= 720 ? 'HD' : `${e.sources[0].height}p`}` : ''}</em></span>
      ${pct ? `<span class="ep-bar"><i style="width:${pct}%"></i></span>` : ''}<span class="ep-play">${icon('play')}</span></a>
      ${e.sources.some((s) => s.type === 'mp4') ? `<button class="btn icon ghost sm" data-act="dl" data-ep="${i}" aria-label="Télécharger l'épisode ${i + 1}">${icon('download')}</button>` : ''}</li>`;
  }).join('')}</ol></section>` : ''}
  <div class="rows" id="similar">${row('Vous aimerez aussi', skeletonCards(8))}</div>`;
}

function bindTitle(main, it, isCurrent) {
  main.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'list') {
      const r = store.toggleList(it, limits(auth.premium).listMax);
      if (r === 'full') return window.dispatchEvent(new CustomEvent('sx:upsell', { detail: 'list' }));
      b.innerHTML = icon(r ? 'check' : 'plus');
      toast(r ? 'Ajouté à Ma liste.' : 'Retiré de Ma liste.');
    } else if (act === 'up' || act === 'down') {
      store.rate(it.id, act === 'up' ? 1 : -1);
      const v = store.data.ratings[it.id] || 0;
      $('[data-act=up]', main).classList.toggle('on', v === 1);
      $('[data-act=down]', main).classList.toggle('on', v === -1);
      if (v) toast(v === 1 ? 'Merci, nous vous proposerons des titres proches.' : 'Noté, ce titre vous sera moins proposé.');
    } else if (act === 'share') {
      const url = `${location.origin}/#/title/${encodeURIComponent(it.id)}`;
      try {
        if (navigator.share) await navigator.share({ title: `${it.title} sur STREAMIX`, url });
        else { await navigator.clipboard.writeText(url); toast('Lien copié.'); }
      } catch { /* partage annulé */ }
    } else if (act === 'more') {
      $('.syn', main).classList.remove('clamp');
      b.remove();
    } else if (act === 'dl') {
      startDownload(it, +b.dataset.ep, b);
    }
  });
  similar(it).then((items) => {
    if (!isCurrent()) return;
    const box = $('#similar', main);
    if (!items.length) { box.remove(); return; }
    box.innerHTML = row('Vous aimerez aussi', items.map((x) => card(x)).join(''));
    bindRows(box);
  });
}

async function startDownload(it, ep, btn) {
  if (!(await requireAuth('Connectez-vous pour télécharger.'))) return;
  if (!limits(auth.premium).downloads) return window.dispatchEvent(new CustomEvent('sx:upsell', { detail: 'downloads' }));
  if (await dl.has(it.id, ep)) { toast('Déjà téléchargé : retrouvez-le dans Téléchargements.'); return; }
  const src = it.episodes[ep].sources.filter((s) => s.type === 'mp4').sort((a, b) => (b.height || 0) - (a.height || 0))[0];
  btn.disabled = true;
  btn.classList.add('dl-on');
  toast('Téléchargement lancé : suivez-le dans Téléchargements.');
  try {
    await dl.download(it, ep, src, (r, t) => { btn.style.setProperty('--p', t ? `${Math.round((r / t) * 100)}%` : '50%'); });
    toast(`« ${it.episodes.length > 1 ? it.episodes[ep].title : it.title} » est disponible hors ligne.`, 'ok');
    btn.innerHTML = icon('check');
  } catch (x) {
    if (x.name === 'AbortError') toast('Téléchargement annulé.');
    else {
      toast(x.message);
      if (x.fallbackUrl) {
        const a = document.createElement('a');
        a.href = x.fallbackUrl; a.target = '_blank'; a.rel = 'noopener'; a.download = '';
        document.body.append(a); a.click(); a.remove();
      }
    }
  } finally {
    btn.disabled = false;
    btn.classList.remove('dl-on');
  }
}

export async function titleView({ main, params, isCurrent }) {
  main.innerHTML = '<div class="detail loading"><div class="spinner"></div></div>';
  let it;
  try { it = await load(params[0]); } catch (e) {
    if (!isCurrent()) return;
    main.innerHTML = `<section class="page empty"><h1>Titre indisponible</h1><p class="muted">${esc(e.message)}</p><a class="btn" href="#/">Retour à l'accueil</a></section>`;
    return;
  }
  if (!isCurrent()) return;
  if (store.profile.kids && it.kind !== 'animation' && !it.kids) {
    main.innerHTML = '<section class="page empty"><h1>Titre non disponible dans un profil enfants</h1><a class="btn" href="#/">Retour</a></section>';
    return;
  }
  renderTitle(main, it);
  bindRows(main);
  bindTitle(main, it, isCurrent);
}

export async function watchView({ main, params, query, isCurrent }) {
  const id = params[0];
  const ep = Math.max(0, parseInt(query.ep, 10) || 0);
  const offline = query.offline === '1';
  // la fiche reste affichée sous le lecteur
  if ($('.detail', main)?.dataset.id !== id) await titleView({ main, params, isCurrent });
  if (!isCurrent()) return;
  if (!offline && !(await requireAuth())) { go(`#/title/${encodeURIComponent(id)}`, { replace: true }); return; }
  let it, blob = null;
  if (offline) {
    blob = await dl.getBlob(id, ep).catch(() => null);
    const meta = (await dl.list()).find((m) => m.key === dl.keyOf(id, ep));
    if (!blob || !meta) { toast('Ce téléchargement est introuvable.'); go('#/telechargements', { replace: true }); return; }
    try { it = await load(id); } catch {
      it = { id, title: meta.title, thumb: meta.thumb, palette: meta.palette, kindLabel: '', episodes: [] };
      it.episodes[ep] = { title: meta.epTitle || meta.title, duration: meta.duration, sources: [] };
      for (let i = 0; i < ep; i++) it.episodes[i] ||= { title: '', duration: 0, sources: [] };
    }
  } else {
    try { it = await load(id); } catch (e) { toast(e.message); return; }
  }
  if (!isCurrent()) return;
  if (!it.episodes?.[ep]) { toast('Épisode introuvable.'); go(`#/title/${encodeURIComponent(id)}`, { replace: true }); return; }
  const p = openPlayer({
    item: it, ep, offline: blob,
    start: query.t ? +query.t : null,
    onClose: () => back(`#/title/${encodeURIComponent(id)}`),
  });
  p.onEpisode = (n) => history.replaceState(null, '', `#/watch/${encodeURIComponent(id)}?ep=${n}`);
}
