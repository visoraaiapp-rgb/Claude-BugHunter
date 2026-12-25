// Bibliothèque : Ma liste, historique et téléchargements hors ligne.

import { $, esc, icon, card, artFor, safeUrl, toast, fmtAgo, fmtDuration } from '../ui.js';
import { store } from '../store.js';
import { auth } from '../auth.js';
import { limits } from '../plans.js';
import * as dl from '../downloads.js';
import { rerender } from '../app.js';

export async function myListView({ main }) {
  const list = store.data.list;
  const max = limits(auth.premium).listMax;
  main.innerHTML = `<section class="page wide"><header class="page-head"><div><h1>Ma liste</h1>
    <p class="muted">${list.length} titre${list.length > 1 ? 's' : ''}${isFinite(max) ? ` sur ${max} (offre gratuite)` : ''}</p></div></header>
    ${list.length ? `<div class="grid editable">${list.map((x) => `<div class="cell">${card(x)}<button class="rm" data-rm="${esc(x.id)}" aria-label="Retirer ${esc(x.title)} de Ma liste">${icon('close')}</button></div>`).join('')}</div>`
      : `<div class="empty-state">${icon('plus', 'xl')}<h2>Votre liste est vide</h2><p class="muted">Ajoutez des films et des séries avec le bouton + pour les retrouver ici, sur tous vos appareils.</p><a class="btn" href="#/">Parcourir le catalogue</a></div>`}
  </section>`;
  main.addEventListener('click', (e) => {
    const b = e.target.closest('[data-rm]');
    if (!b) return;
    const it = list.find((x) => x.id === b.dataset.rm);
    store.toggleList(it);
    b.closest('.cell').remove();
    toast('Retiré de Ma liste.');
  }, { once: false });
}

export async function historyView({ main }) {
  const h = store.data.history;
  const groups = new Map();
  for (const x of h) {
    const d = new Date(x.at);
    const key = d.toDateString() === new Date().toDateString() ? 'Aujourd\'hui'
      : d.toDateString() === new Date(Date.now() - 864e5).toDateString() ? 'Hier'
      : d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(x);
  }
  main.innerHTML = `<section class="page narrow"><header class="page-head"><div><h1>Historique</h1><p class="muted">Profil ${esc(store.profile.name)}</p></div>
    ${h.length ? '<button class="btn ghost" data-clear>Effacer l\'historique</button>' : ''}</header>
    ${h.length ? [...groups].map(([k, items]) => `<h2 class="day">${esc(k)}</h2><ul class="hist">${items.map((x) => {
      const p = store.progressOf(x.id, x.ep || 0);
      const pct = p && p.d ? Math.round((p.t / p.d) * 100) : 0;
      const img = safeUrl(x.thumb);
      return `<li data-title="${esc(x.title)}"><a href="#/watch/${encodeURIComponent(x.id)}?ep=${x.ep || 0}" class="hist-a">
        <span class="hist-img">${img ? `<img src="${esc(img)}" alt="" loading="lazy" data-fallback>` : artFor(x)}</span>
        <span class="hist-t"><strong>${esc(x.title)}</strong>${x.epTitle ? `<em>${esc(x.epTitle)}</em>` : ''}<small>${esc(fmtAgo(x.at))}${pct ? ` · vu à ${pct} %` : ''}</small>
        ${pct ? `<span class="ep-bar"><i style="width:${pct}%"></i></span>` : ''}</span></a>
        <button class="btn icon ghost sm" data-forget="${esc(x.id)}" aria-label="Retirer de l'historique">${icon('trash')}</button></li>`;
    }).join('')}</ul>`).join('')
      : `<div class="empty-state">${icon('history', 'xl')}<h2>Aucun visionnage pour l'instant</h2><p class="muted">Les titres que vous regardez apparaîtront ici, avec votre progression.</p><a class="btn" href="#/">Trouver quoi regarder</a></div>`}
  </section>`;
  main.addEventListener('click', (e) => {
    if (e.target.closest('[data-clear]')) {
      store.clearHistory();
      toast('Historique effacé.');
      rerender();
      return;
    }
    const f = e.target.closest('[data-forget]');
    if (f) {
      const id = f.dataset.forget;
      store.data.history = store.data.history.filter((x) => x.id !== id);
      store.removeProgress(id);
      f.closest('li').remove();
    }
  });
}

export async function downloadsView({ main, isCurrent }) {
  const items = await dl.list();
  if (!isCurrent()) return;
  let usage = '';
  try {
    const est = await navigator.storage?.estimate?.();
    if (est?.quota) usage = `${dl.fmtSize(est.usage)} utilisés sur ${dl.fmtSize(est.quota)} disponibles`;
  } catch { /* non pris en charge */ }
  const running = dl.inProgress();
  main.innerHTML = `<section class="page narrow"><header class="page-head"><div><h1>Téléchargements</h1><p class="muted">${esc(usage) || 'Stockés sur cet appareil, lisibles sans connexion.'}</p></div></header>
    ${!auth.premium ? `<div class="panel upsell-inline"><div><strong>${icon('lock')} Fonction Premium</strong><p class="muted">Téléchargez films et épisodes du domaine public pour les regarder sans connexion.</p></div><a class="btn-premium" href="#/premium">Voir les packs</a></div>` : ''}
    ${running.length ? `<h2>En cours</h2><ul class="hist">${running.map((r) => `<li><span class="hist-t"><strong>${esc(r.title)}</strong><small>${r.total ? `${Math.round((r.received / r.total) * 100)} %` : dl.fmtSize(r.received)}</small></span><button class="btn ghost sm" data-cancel="${esc(r.key)}">Annuler</button></li>`).join('')}</ul>` : ''}
    ${items.length ? `<h2>Sur cet appareil</h2><ul class="hist">${items.map((m) => {
      const img = safeUrl(m.thumb);
      return `<li data-title="${esc(m.title)}"><a class="hist-a" href="#/watch/${encodeURIComponent(m.id)}?ep=${m.ep}&offline=1">
        <span class="hist-img">${img ? `<img src="${esc(img)}" alt="" loading="lazy" data-fallback>` : artFor(m)}</span>
        <span class="hist-t"><strong>${esc(m.title)}</strong>${m.epTitle ? `<em>${esc(m.epTitle)}</em>` : ''}<small>${[fmtDuration(m.duration), dl.fmtSize(m.size), m.height ? `${m.height}p` : ''].filter(Boolean).map(esc).join(' · ')}</small></span></a>
        <button class="btn icon ghost sm" data-del="${esc(m.key)}" aria-label="Supprimer le téléchargement">${icon('trash')}</button></li>`;
    }).join('')}</ul>`
      : `<div class="empty-state">${icon('download', 'xl')}<h2>Aucun téléchargement</h2><p class="muted">Sur la fiche d'un film ou d'un épisode, touchez le bouton de téléchargement.</p></div>`}
  </section>`;
  main.addEventListener('click', async (e) => {
    const d = e.target.closest('[data-del]');
    if (d) { await dl.remove(d.dataset.del); d.closest('li').remove(); toast('Téléchargement supprimé.'); return; }
    const c = e.target.closest('[data-cancel]');
    if (c) { dl.cancel(c.dataset.cancel); c.closest('li').remove(); }
  });
}
