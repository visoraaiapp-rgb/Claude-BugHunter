// Comptes : connexion / inscription, profils, compte et abonnement, paramètres.

import { $, $$, esc, icon, googleIcon, toast, modal } from '../ui.js';
import { store, AVATARS, THEMES } from '../store.js';
import { auth } from '../auth.js';
import { PLANS, planById, formatPrice, daysLeft, limits } from '../plans.js';
import { go, rerender } from '../app.js';

// ---------- avatars ----------
const SHAPES = {
  circle: '<circle cx="32" cy="34" r="14" fill="#fff" opacity=".9"/>',
  tri: '<path d="M24 20v28l22-14z" fill="#fff" opacity=".9"/>',
  square: '<rect x="20" y="22" width="24" height="24" rx="5" fill="#fff" opacity=".9"/>',
  hex: '<path d="m32 18 14 8v16l-14 8-14-8V26z" fill="#fff" opacity=".9"/>',
  ring: '<circle cx="32" cy="32" r="13" fill="none" stroke="#fff" stroke-width="6"/>',
  orbit: '<path d="M26 22v22l17-11z" fill="#fff"/><ellipse cx="33" cy="33" rx="20" ry="7" transform="rotate(-24 33 33)" fill="none" stroke="#fff" stroke-width="2.5"/>',
  star: '<path d="m32 17 4.4 9 9.9 1.4-7.2 7 1.7 9.8L32 39.6l-8.8 4.6 1.7-9.8-7.2-7 9.9-1.4z" fill="#fff"/>',
  diamond: '<path d="m32 16 16 16-16 16-16-16z" fill="#fff" opacity=".92"/>',
};
export function avatarSvg(id, size = 40) {
  const a = AVATARS.find((x) => x.id === id) || AVATARS[0];
  return `<svg class="avatar" width="${size}" height="${size}" viewBox="0 0 64 64" aria-hidden="true"><defs><linearGradient id="av-${a.id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a.colors[0]}"/><stop offset="1" stop-color="${a.colors[1]}"/></linearGradient></defs><rect width="64" height="64" rx="14" fill="url(#av-${a.id})"/>${SHAPES[a.shape]}</svg>`;
}

// ---------- connexion ----------
/** Ouvre la fenêtre de connexion. Résout true une fois connecté. */
export function openAuth({ tab = 'login', reason = '' } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const demo = auth.mode === 'demo';
    const noGoogle = demo || auth.googleEnabled === false;
    const m = modal(`<div class="auth">
      <img class="auth-logo" src="/assets/logo.svg" alt="STREAMIX" width="190" height="40">
      ${reason ? `<p class="auth-reason">${esc(reason)}</p>` : ''}
      <div class="tabs" role="tablist"><button role="tab" data-tab="login">Connexion</button><button role="tab" data-tab="signup">Créer un compte</button></div>
      <button class="btn google" data-google ${noGoogle ? 'aria-disabled="true"' : ''}>${googleIcon()} Continuer avec Google</button>
      <div class="or"><span>ou avec votre e-mail</span></div>
      <form class="form" novalidate>
        <label class="f-name" hidden>Prénom<input name="name" autocomplete="given-name" maxlength="40"></label>
        <label>Adresse e-mail<input name="email" type="email" autocomplete="email" required inputmode="email"></label>
        <label>Mot de passe<input name="password" type="password" autocomplete="current-password" required minlength="8"></label>
        <p class="err" role="alert" hidden></p>
        <button class="btn block" type="submit">Se connecter</button>
      </form>
      <div class="auth-links"><button class="link" data-forgot>Mot de passe oublié ?</button>${demo ? '' : '<button class="link" data-magic>Recevoir un lien de connexion</button>'}</div>
      <p class="small muted">Compte gratuit. En continuant, vous acceptez les <a href="#/legal" data-close>conditions d'utilisation</a> et la politique de confidentialité.</p>
      ${demo ? '<p class="demo-note">Mode démo : les comptes sont enregistrés dans ce navigateur uniquement. La connexion Google s\'active dès que Supabase est configuré.</p>' : noGoogle ? '<p class="small muted">Connexion Google bientôt disponible : utilisez votre e-mail en attendant.</p>' : ''}
    </div>`, { cls: 'auth-modal', label: 'Connexion à STREAMIX', onClose: () => resolve(done) });
    const el = m.el;
    const form = $('form', el), err = $('.err', el);
    const setTab = (t) => {
      tab = t;
      for (const b of $$('[data-tab]', el)) b.setAttribute('aria-selected', String(b.dataset.tab === t));
      $('.f-name', el).hidden = t !== 'signup';
      form.password.autocomplete = t === 'signup' ? 'new-password' : 'current-password';
      $('[type=submit]', el).textContent = t === 'signup' ? 'Créer mon compte gratuit' : 'Se connecter';
      err.hidden = true;
    };
    setTab(tab);
    const showErr = (msg) => { err.textContent = msg; err.hidden = false; };
    const busy = (b, on) => { b.disabled = on; b.classList.toggle('busy', on); };
    el.addEventListener('click', async (e) => {
      const t = e.target.closest('[data-tab]');
      if (t) return setTab(t.dataset.tab);
      if (e.target.closest('[data-google]')) {
        try { await auth.signInGoogle(); } catch (x) { showErr(x.message); }
        return;
      }
      if (e.target.closest('[data-forgot]')) {
        const email = form.email.value.trim();
        if (!email) return showErr('Saisissez d\'abord votre adresse e-mail.');
        try { await auth.resetPassword(email); toast('E-mail de réinitialisation envoyé.'); } catch (x) { showErr(x.message); }
        return;
      }
      if (e.target.closest('[data-magic]')) {
        const email = form.email.value.trim();
        if (!email) return showErr('Saisissez d\'abord votre adresse e-mail.');
        try { await auth.magicLink(email); showErr(''); err.hidden = true; toast('Lien de connexion envoyé : ouvrez votre boîte e-mail.'); } catch (x) { showErr(x.message); }
      }
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const email = form.email.value.trim(), password = form.password.value;
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return showErr('Adresse e-mail invalide.');
      if (password.length < (tab === 'signup' ? 8 : 1)) return showErr(tab === 'signup' ? 'Le mot de passe doit contenir au moins 8 caractères.' : 'Saisissez votre mot de passe.');
      const btn = $('[type=submit]', el);
      busy(btn, true);
      try {
        if (tab === 'signup') {
          const r = await auth.signUpEmail(email, password, form.name.value.trim());
          if (r === 'confirm') {
            $('.auth', el).innerHTML = `<h2>Vérifiez votre boîte e-mail</h2><p>Un lien de confirmation a été envoyé à <strong>${esc(email)}</strong>. Cliquez dessus pour activer votre compte gratuit.</p><button class="btn" data-close>Compris</button>`;
            return;
          }
          toast('Bienvenue sur STREAMIX !');
        } else {
          await auth.signInEmail(email, password);
          toast('Connexion réussie.');
        }
        done = true;
        m.close();
      } catch (x) {
        showErr(x.message || String(x));
      } finally {
        busy(btn, false);
      }
    });
  });
}

/** Exige un compte (gratuit) avant une action. */
export async function requireAuth(reason = 'Créez un compte gratuit ou connectez-vous pour regarder.') {
  if (auth.user) return true;
  return openAuth({ tab: 'signup', reason });
}

export function recoveryModal() {
  const m = modal(`<div class="auth"><h2>Nouveau mot de passe</h2>
    <form class="form"><label>Nouveau mot de passe<input name="pw" type="password" autocomplete="new-password" minlength="8" required></label>
    <p class="err" hidden></p><button class="btn block">Enregistrer</button></form></div>`, { label: 'Nouveau mot de passe' });
  $('form', m.el).addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await auth.updatePassword(e.target.pw.value); toast('Mot de passe modifié.'); m.close(); } catch (x) { const er = $('.err', m.el); er.textContent = x.message; er.hidden = false; }
  });
}

export async function loginView({ main, query }) {
  if (auth.user) { go(query.next ? decodeURIComponent(query.next) : '#/', { replace: true }); return; }
  main.innerHTML = `<section class="page narrow center"><h1>Connexion</h1><p class="muted">Connectez-vous pour regarder et retrouver votre liste sur tous vos appareils.</p></section>`;
  const ok = await openAuth({ tab: query.tab === 'signup' ? 'signup' : 'login' });
  if (ok) go(query.next ? decodeURIComponent(query.next) : '#/', { replace: true });
}

// ---------- profils ----------
export function pickProfile() {
  const s = store.state;
  const m = modal(`<div class="who"><h2>Qui regarde ?</h2><div class="who-grid">${s.profiles.map((p) => `<button data-pick="${esc(p.id)}">${avatarSvg(p.avatar, 96)}<span>${esc(p.name)}</span>${p.kids ? '<em>Enfants</em>' : ''}</button>`).join('')}</div><a class="btn ghost" href="#/profils" data-close>Gérer les profils</a></div>`, { cls: 'who-modal', label: 'Choix du profil' });
  m.el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-pick]');
    if (!b) return;
    store.useProfile(b.dataset.pick);
    sessionStorage.setItem('sx:picked', '1');
    m.close();
    rerender();
  });
}

function profileEditor(p = null) {
  const premium = auth.premium;
  const cur = p || { name: '', avatar: 'a1', kids: false, theme: 'aurora' };
  const m = modal(`<div class="pedit"><h2>${p ? 'Modifier le profil' : 'Nouveau profil'}</h2>
    <form class="form">
      <label>Nom<input name="name" maxlength="20" required value="${esc(cur.name)}"></label>
      <fieldset><legend>Avatar</legend><div class="av-grid">${AVATARS.map((a) => `<label class="av ${a.premium && !premium ? 'locked' : ''}"><input type="radio" name="avatar" value="${a.id}" ${cur.avatar === a.id ? 'checked' : ''} ${a.premium && !premium ? 'data-locked' : ''}>${avatarSvg(a.id, 56)}${a.premium && !premium ? `<span class="lk">${icon('lock')}</span>` : ''}</label>`).join('')}</div></fieldset>
      <fieldset><legend>Thème de couleur</legend><div class="th-grid">${THEMES.map((t) => `<label class="th ${t.premium && !premium ? 'locked' : ''}"><input type="radio" name="theme" value="${t.id}" ${cur.theme === t.id ? 'checked' : ''} ${t.premium && !premium ? 'data-locked' : ''}><i style="background:linear-gradient(120deg,${t.a},${t.b},${t.c})"></i><span>${t.label}${t.premium && !premium ? ' · Premium' : ''}</span></label>`).join('')}</div></fieldset>
      <label class="switch"><input type="checkbox" name="kids" ${cur.kids ? 'checked' : ''}><span></span> Profil enfants (dessins animés et titres familiaux uniquement)</label>
      <div class="btns"><button class="btn" type="submit">Enregistrer</button>${p && store.state.profiles.length > 1 ? '<button class="btn danger ghost" type="button" data-del>Supprimer le profil</button>' : ''}</div>
    </form></div>`, { label: 'Profil' });
  const form = $('form', m.el);
  form.addEventListener('change', (e) => {
    if (e.target.dataset.locked !== undefined && e.target.checked) {
      e.target.checked = false;
      const prev = form.querySelector(`input[name=${e.target.name}][value="${e.target.name === 'avatar' ? cur.avatar : cur.theme}"]`);
      if (prev) prev.checked = true;
      window.dispatchEvent(new CustomEvent('sx:upsell', { detail: 'themes' }));
    }
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const data = { name: form.name.value.trim() || 'Profil', avatar: form.avatar.value || 'a1', theme: form.theme.value || 'aurora', kids: form.kids.checked };
    if (p) store.updateProfile(p.id, data);
    else {
      const id = store.addProfile(data);
      store.updateProfile(id, { theme: data.theme });
      store.useProfile(id);
    }
    m.close();
    rerender();
    toast('Profil enregistré.');
  });
  $('[data-del]', m.el)?.addEventListener('click', () => {
    store.removeProfile(p.id);
    m.close();
    rerender();
    toast('Profil supprimé.');
  });
}

export async function profilesView({ main }) {
  if (!(await requireAuth('Connectez-vous pour gérer vos profils.'))) { go('#/', { replace: true }); return; }
  const s = store.state;
  const max = limits(auth.premium).profiles;
  main.innerHTML = `<section class="page narrow center"><h1>Profils</h1>
    <p class="muted">${auth.premium ? 'Jusqu\'à 5 profils, chacun avec sa liste, son historique et ses recommandations.' : 'L\'offre gratuite comprend 1 profil. Premium en permet 5, dont des profils enfants.'}</p>
    <div class="who-grid big">${s.profiles.map((p) => `<button data-edit="${esc(p.id)}" class="${p.id === s.activeProfile ? 'on' : ''}">${avatarSvg(p.avatar, 110)}<span>${esc(p.name)}</span>${p.kids ? '<em>Enfants</em>' : ''}<i class="edit">${icon('gear')} Modifier</i></button>`).join('')}
    <button data-add class="add">${icon('plus')}<span>Ajouter un profil</span>${s.profiles.length >= max ? `<em>${icon('lock')} Premium</em>` : ''}</button></div></section>`;
  main.querySelector('.who-grid').addEventListener('click', (e) => {
    const ed = e.target.closest('[data-edit]');
    if (ed) return profileEditor(s.profiles.find((p) => p.id === ed.dataset.edit));
    if (e.target.closest('[data-add]')) {
      if (s.profiles.length >= max) return window.dispatchEvent(new CustomEvent('sx:upsell', { detail: 'profiles' }));
      profileEditor(null);
    }
  });
}

// ---------- compte ----------
export async function accountView({ main, isCurrent }) {
  if (!(await requireAuth('Connectez-vous pour voir votre compte.'))) { go('#/', { replace: true }); return; }
  await auth.refreshEntitlement();
  const ent = auth.entitlement;
  const plan = ent ? planById(ent.plan) : null;
  const days = daysLeft(ent);
  const u = auth.user;
  const pays = await auth.payments();
  if (!isCurrent()) return;
  const status = auth.premium
    ? `<div class="plan-on"><span class="chip-premium">${icon('crown')} Premium ${esc(plan?.label || '')}</span>
       <p>${ent.lifetime ? 'Accès à vie : profitez de STREAMIX Premium sans limite de durée.' : `Actif jusqu'au <strong>${new Date(ent.expires_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}</strong> (${days} jour${days > 1 ? 's' : ''} restant${days > 1 ? 's' : ''}). Aucun renouvellement automatique.`}</p>
       ${ent.lifetime ? '' : '<a class="btn" href="#/premium">Prolonger mon accès</a>'}</div>`
    : `<div class="plan-off"><strong>Offre gratuite</strong><p class="muted">${ent?.expires_at ? `Votre accès Premium a pris fin le ${new Date(ent.expires_at).toLocaleDateString('fr-FR')}.` : 'Tout le catalogue en streaming, jusqu\'en 720p.'}</p><a class="btn-premium" href="#/premium">Découvrir Premium dès 2,99 €</a></div>`;
  const provider = u.provider === 'google' ? `${googleIcon()} Google` : `${icon('mail')} E-mail et mot de passe`;
  main.innerHTML = `<section class="page narrow"><h1>Mon compte</h1>
    ${auth.mode === 'demo' ? '<p class="demo-note">Mode démo : compte et paiements simulés dans ce navigateur. Configurez Supabase et Stripe pour la production (voir le README).</p>' : ''}
    <div class="panel acc-id">${avatarSvg(store.profile.avatar, 64)}<div><strong>${esc(u.name)}</strong><span>${esc(u.email)}</span><span class="prov">${provider}</span></div></div>
    <h2>Abonnement</h2><div class="panel">${status}</div>
    <h2>Mes achats</h2><div class="panel">${pays.length ? `<table class="pays"><thead><tr><th>Date</th><th>Pack</th><th>Montant</th></tr></thead><tbody>${pays.map((p) => `<tr><td>${new Date(p.created_at).toLocaleDateString('fr-FR')}</td><td>${esc(planById(p.plan)?.label || p.plan)}${p.demo ? ' <em class="muted">(démo)</em>' : ''}</td><td>${formatPrice(p.amount)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Aucun achat pour le moment.</p>'}</div>
    ${u.provider === 'google' ? '' : `<h2>Sécurité</h2><form class="panel form row-form" id="pw-form"><label>Nouveau mot de passe<input name="pw" type="password" autocomplete="new-password" minlength="8" required></label><button class="btn">Modifier</button><p class="err" hidden></p></form>`}
    <h2>Mes données</h2><div class="panel btns">
      <button class="btn ghost" data-export>Copier mes données (JSON)</button>
      <a class="btn ghost" href="#/parametres">Paramètres de lecture</a>
      <button class="btn ghost" data-signout>${icon('logout')} Se déconnecter</button></div>
  </section>`;
  $('#pw-form', main)?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const er = $('.err', e.target);
    try { await auth.updatePassword(e.target.pw.value); e.target.reset(); toast('Mot de passe modifié.'); er.hidden = true; } catch (x) { er.textContent = x.message; er.hidden = false; }
  });
  $('[data-export]', main).addEventListener('click', async () => {
    const data = JSON.stringify({ compte: { email: u.email, nom: u.name }, abonnement: ent, achats: pays, profils: store.state }, null, 2);
    try { await navigator.clipboard.writeText(data); toast('Données copiées dans le presse-papiers.'); } catch { toast('Copie impossible dans ce navigateur.'); }
  });
  $('[data-signout]', main).addEventListener('click', async () => { await auth.signOut(); toast('Vous êtes déconnecté.'); go('#/'); });
}

// ---------- paramètres ----------
export async function settingsView({ main }) {
  const s = store.settings;
  const opt = (name, val, label, cur) => `<label class="seg"><input type="radio" name="${name}" value="${val}" ${String(cur) === String(val) ? 'checked' : ''}><span>${label}</span></label>`;
  main.innerHTML = `<section class="page narrow"><h1>Paramètres</h1>
    <form class="panel form settings" id="settings">
      <label class="switch"><input type="checkbox" name="autoplayNext" ${s.autoplayNext ? 'checked' : ''}><span></span> Lire automatiquement l'épisode suivant</label>
      <fieldset><legend>Qualité par défaut</legend><div class="segs">${opt('quality', 'auto', 'Automatique', s.quality)}${opt('quality', 'max', `Maximale${auth.premium ? '' : ' (720p en gratuit)'}`, s.quality)}${opt('quality', '480', 'Économie (480p)', s.quality)}</div></fieldset>
      <label class="switch"><input type="checkbox" name="dataSaver" ${s.dataSaver ? 'checked' : ''}><span></span> Économiseur de données (jamais au-dessus de 480p)</label>
      <fieldset><legend>Taille des sous-titres</legend><div class="segs">${opt('subtitleSize', 's', 'Petite', s.subtitleSize)}${opt('subtitleSize', 'm', 'Moyenne', s.subtitleSize)}${opt('subtitleSize', 'l', 'Grande', s.subtitleSize)}</div></fieldset>
      <fieldset><legend>Fond des sous-titres</legend><div class="segs">${opt('subtitleBg', 'none', 'Aucun', s.subtitleBg)}${opt('subtitleBg', 'semi', 'Semi-transparent', s.subtitleBg)}${opt('subtitleBg', 'solid', 'Opaque', s.subtitleBg)}</div></fieldset>
      <fieldset><legend>Recherches récentes</legend><button type="button" class="btn ghost" data-clear-search>Effacer les recherches récentes</button></fieldset>
    </form>
    <h2>Raccourcis clavier du lecteur</h2>
    <div class="panel keys">${[
      ['Espace / K', 'Lecture ou pause'], ['← / J', 'Reculer de 10 s'], ['→ / L', 'Avancer de 10 s'], ['↑ / ↓', 'Volume'],
      ['M', 'Couper le son'], ['F', 'Plein écran'], ['C', 'Sous-titres'], ['N', 'Épisode suivant'], ['P', 'Image dans l\'image'],
      ['0 à 9', 'Aller à 0 %… 90 %'], ['< / >', 'Vitesse'], ['I', 'Infos techniques'], ['/', 'Rechercher (hors lecteur)'],
    ].map(([k, d]) => `<div><kbd>${esc(k)}</kbd><span>${esc(d)}</span></div>`).join('')}</div></section>`;
  const form = $('#settings', main);
  form.addEventListener('change', (e) => {
    const t = e.target;
    const v = t.type === 'checkbox' ? t.checked : t.value;
    store.setSetting(t.name, v);
    toast('Paramètre enregistré.');
  });
  $('[data-clear-search]', main).addEventListener('click', () => { store.data.searches = []; store.save('searches'); toast('Recherches effacées.'); });
}

export { PLANS };
