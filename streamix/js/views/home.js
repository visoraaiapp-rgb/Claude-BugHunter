// Accueil : bannière à la une, reprise de lecture, Ma liste, tendances et rangées par genre.

import { $, $$, esc, icon, card, row, skeletonCards, bindRows, fmtDuration, artFor, safeUrl, toast } from '../ui.js';
import { store } from '../store.js';
import { auth } from '../auth.js';
import { limits } from '../plans.js';
import { curated, browse } from '../catalog.js';
import { tmdbList } from '../tmdb.js';

export async function home({ main, isCurrent }) {
  const kids = store.profile.kids;
  const all = await curated();
  if (!isCurrent()) return;
  const mine = kids ? all.filter((x) => x.kids) : all;
  const featured = mine.filter((x) => x.featured).slice(0, 6);

  const cont = store.continueWatching();
  const list = store.data.list;
  const spec = kids ? [
    { title: 'Dessins animés les plus vus', load: () => browse({ section: 'animation' }), href: '#/animation' },
    { title: 'Pour toute la famille', load: () => browse({ section: 'animation', sort: 'rating' }) },
    { title: 'Nouveautés animation', load: () => browse({ section: 'animation', sort: 'added' }) },
  ] : [
    { title: 'Nouveautés Netflix et Prime Video', load: () => tmdbList().catch((e) => (e.code === 'unconfigured' ? [] : Promise.reject(e))), href: '#/nouveautes', hideEmpty: true },
    { title: 'Top 10 de la semaine', load: () => browse({ section: 'films', sort: 'week', rows: 10 }), ranked: true },
    { title: 'Films populaires', load: () => browse({ section: 'films' }), href: '#/films' },
    { title: 'Recommandé pour vous', load: recommended, hideEmpty: true },
    { title: 'Séries TV classiques', load: () => browse({ section: 'series' }), href: '#/series' },
    { title: 'Dessins animés', load: () => browse({ section: 'animation' }), href: '#/animation' },
    { title: 'Frissons garantis', load: () => browse({ section: 'films', genre: 'horreur' }), href: '#/films?genre=horreur' },
    { title: 'Science-fiction', load: () => browse({ section: 'films', genre: 'sf' }), href: '#/films?genre=sf' },
    { title: 'Policiers et films noirs', load: () => browse({ section: 'films', genre: 'noir' }), href: '#/films?genre=noir' },
    { title: 'Westerns', load: () => browse({ section: 'films', genre: 'western' }), href: '#/films?genre=western' },
    { title: 'Comédies', load: () => browse({ section: 'films', genre: 'comedie' }), href: '#/films?genre=comedie' },
    { title: 'Les trésors du cinéma muet', load: () => browse({ section: 'films', genre: 'muet' }), href: '#/films?genre=muet' },
    { title: 'Documentaires et archives', load: () => browse({ section: 'documentaires' }), href: '#/documentaires' },
    { title: 'Ajoutés récemment', load: () => browse({ section: 'films', sort: 'added' }), href: '#/films?sort=added' },
  ];

  main.innerHTML = `${hero(featured)}
    <div class="rows">
      ${cont.length ? row('Reprendre la lecture', cont.map((p) => card(p, { progress: p.t / p.d })).join(''), { cls: 'cont' }) : ''}
      ${list.length ? row('Ma liste', list.map((x) => card(x)).join(''), { href: '#/ma-liste' }) : ''}
      ${mine.length ? row('Films libres en HD', mine.map((x) => card(x)).join(''), { cls: 'hd-row' }) : ''}
      ${spec.map((s, i) => `<div class="lazy-row" data-i="${i}">${row(s.title, skeletonCards(s.ranked ? 10 : 8), { href: s.href, cls: s.ranked ? 'top10' : '' })}</div>`).join('')}
    </div>
    ${auth.premium ? '' : `<section class="band"><div><h2>Passez à Premium</h2><p>Qualité maximale, sans annonce, téléchargements et 5 profils. Dès ${'2,99 €'}, sans abonnement.</p></div><a class="btn-premium lg" href="#/premium">Voir les packs</a></section>`}`;

  // les cartes « reprendre » ouvrent directement la lecture
  for (const a of $$('.cont .card', main)) {
    const p = cont.find((x) => x.id === a.dataset.id);
    if (p) a.href = `#/watch/${encodeURIComponent(p.id)}?ep=${p.ep || 0}`;
  }
  bindRows(main);
  bindHero(main, featured);

  const io = new IntersectionObserver((entries) => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      io.unobserve(en.target);
      const s = spec[+en.target.dataset.i];
      s.load().then((r) => {
        if (!isCurrent()) return;
        const items = r.items || r;
        if (!items.length && s.hideEmpty) { en.target.remove(); return; }
        $('.row-track', en.target).innerHTML = items.length
          ? items.map((x, k) => card(x, { rank: s.ranked ? k + 1 : 0 })).join('')
          : '<p class="muted pad">Rien à afficher pour le moment.</p>';
        bindRows(en.target);
      }).catch(() => {
        if (!isCurrent()) return;
        $('.row-track', en.target).innerHTML = '<p class="muted pad">Connexion au catalogue impossible. <button class="link" data-retry>Réessayer</button></p>';
        $('[data-retry]', en.target).addEventListener('click', () => { $('.row-track', en.target).innerHTML = skeletonCards(); io.observe(en.target); });
      });
    }
  }, { rootMargin: '600px 0px' });
  for (const el of $$('.lazy-row', main)) io.observe(el);
}

/** Recommandations : genre le plus regardé dans l'historique du profil. */
async function recommended() {
  const hist = store.data.history.slice(0, 30);
  if (!hist.length) return [];
  const ids = new Set(hist.map((h) => h.id));
  const kinds = {};
  for (const h of hist) kinds[h.kindLabel] = (kinds[h.kindLabel] || 0) + 1;
  const topKind = Object.entries(kinds).sort((a, b) => b[1] - a[1])[0]?.[0];
  const section = { Série: 'series', Animation: 'animation', Documentaire: 'documentaires' }[topKind] || 'films';
  const r = await browse({ section, sort: 'rating', rows: 30 });
  return r.items.filter((x) => !ids.has(x.id)).slice(0, 18);
}

function hero(items) {
  if (!items.length) return '<div class="hero-spacer"></div>';
  return `<section class="hero" aria-roledescription="carrousel" aria-label="À la une">
    ${items.map((it, i) => {
      const img = safeUrl(it.backdrop);
      const prog = store.lastEpisode(it.id);
      return `<article class="slide ${i === 0 ? 'on' : ''}" data-title="${esc(it.title)}" aria-hidden="${i !== 0}">
        <div class="slide-bg">${img ? `<img src="${esc(img)}" alt="" data-fallback class="cover">` : artFor(it, 'cover')}</div>
        <div class="slide-in">
          ${it.tagline ? `<span class="eyebrow">${esc(it.tagline)}</span>` : ''}
          <h1>${esc(it.title)}</h1>
          <p class="facts">${[it.year, fmtDuration(it.duration), ...(it.genres || []).slice(0, 2)].filter(Boolean).map(esc).join(' · ')}${it.hd ? ' <span class="tag hd">HD</span>' : ''}${it.license ? ` <span class="tag">${esc(it.license.name)}</span>` : ''}</p>
          <p class="syn">${esc(it.synopsis)}</p>
          <div class="btns">
            <a class="btn play" href="#/watch/${encodeURIComponent(it.id)}${prog ? `?ep=${prog.ep || 0}` : ''}">${icon('play')} ${prog ? 'Reprendre' : 'Lecture'}</a>
            <a class="btn ghost" href="#/title/${encodeURIComponent(it.id)}">${icon('info')} Plus d'infos</a>
            <button class="btn icon ghost" data-list="${esc(it.id)}" aria-label="Ma liste">${icon(store.inList(it.id) ? 'check' : 'plus')}</button>
          </div>
        </div></article>`;
    }).join('')}
    ${items.length > 1 ? `<div class="dots">${items.map((_, i) => `<button class="${i === 0 ? 'on' : ''}" data-dot="${i}" aria-label="Diapositive ${i + 1}"></button>`).join('')}</div>` : ''}
  </section>`;
}

function bindHero(main, items) {
  const h = $('.hero', main);
  if (!h) return;
  const slides = $$('.slide', h), dots = $$('[data-dot]', h);
  let i = 0, t;
  const show = (n) => {
    i = (n + slides.length) % slides.length;
    slides.forEach((s, k) => { s.classList.toggle('on', k === i); s.setAttribute('aria-hidden', String(k !== i)); });
    dots.forEach((d, k) => d.classList.toggle('on', k === i));
  };
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const start = () => { if (!reduce && slides.length > 1) { clearInterval(t); t = setInterval(() => { if (!document.body.contains(h)) return clearInterval(t); show(i + 1); }, 8000); } };
  h.addEventListener('mouseenter', () => clearInterval(t));
  h.addEventListener('mouseleave', start);
  h.addEventListener('click', (e) => {
    const d = e.target.closest('[data-dot]');
    if (d) { show(+d.dataset.dot); start(); return; }
    const l = e.target.closest('[data-list]');
    if (l) {
      const it = items.find((x) => x.id === l.dataset.list);
      const r = store.toggleList(it, limits(auth.premium).listMax);
      if (r === 'full') return window.dispatchEvent(new CustomEvent('sx:upsell', { detail: 'list' }));
      l.innerHTML = icon(r ? 'check' : 'plus');
      toast(r ? 'Ajouté à Ma liste.' : 'Retiré de Ma liste.');
    }
  });
  start();
}
