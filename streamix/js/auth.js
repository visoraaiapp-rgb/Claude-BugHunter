// Comptes STREAMIX : connexion Google ou e-mail (Supabase Auth), droits Premium et synchronisation.
// Sans configuration Supabase, l'application passe en « mode démo » : comptes e-mail locaux au navigateur,
// paiements simulés. Ce mode sert à essayer l'application, pas à la mettre en production.

import { grant, isPremium } from './plans.js';

const LS = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* quota */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* rien */ } },
};

async function loadConfig() {
  try {
    const r = await fetch('/api/config', { signal: AbortSignal.timeout(5000) });
    if (r.ok && (r.headers.get('content-type') || '').includes('json')) return await r.json();
  } catch { /* serveur statique : mode démo */ }
  return { supabaseUrl: '', supabaseAnonKey: '', payments: false };
}

async function pbkdf2(password, salt) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: enc.encode(salt), iterations: 120000, hash: 'SHA-256' }, key, 256);
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const randomId = () => crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2);

function userFromSupabase(u) {
  if (!u) return null;
  const meta = u.user_metadata || {};
  return {
    id: u.id,
    email: u.email,
    name: meta.full_name || meta.name || (u.email || '').split('@')[0],
    avatar: meta.avatar_url || meta.picture || '',
    provider: u.app_metadata?.provider || 'email',
  };
}

export const auth = {
  mode: 'demo',
  config: null,
  sb: null,
  user: null,
  entitlement: null,
  listeners: new Set(),

  get premium() { return isPremium(this.entitlement); },
  get paymentsLive() { return this.mode === 'supabase' && !!this.config?.payments; },
  /** Comptes réels (Supabase) mais Stripe pas encore configuré : achats fermés, pas de simulation. */
  get paymentsSoon() { return this.mode === 'supabase' && !this.config?.payments; },

  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); },
  emit(evt) { for (const fn of this.listeners) fn(evt); },

  async init() {
    this.config = await loadConfig();
    const { supabaseUrl, supabaseAnonKey } = this.config;
    if (supabaseUrl && supabaseAnonKey && window.supabase?.createClient) {
      this.mode = 'supabase';
      this.sb = window.supabase.createClient(supabaseUrl, supabaseAnonKey, {
        auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
      });
      // fournisseurs activés dans Supabase (Google peut ne pas être encore configuré)
      const settings = fetch(`${supabaseUrl}/auth/v1/settings`, { headers: { apikey: supabaseAnonKey } })
        .then((r) => (r.ok ? r.json() : null)).catch(() => null);
      const [{ data }, st] = await Promise.all([
        this.sb.auth.getSession(),
        Promise.race([settings, new Promise((r) => setTimeout(() => r(null), 2500))]),
      ]);
      this.googleEnabled = st ? !!st.external?.google : null; // null : inconnu, on laisse essayer
      this.user = userFromSupabase(data.session?.user);
      // nettoie ?code=… laissé par la redirection OAuth / lien magique
      if (location.search.includes('code=')) history.replaceState(null, '', location.pathname + location.hash);
      this.sb.auth.onAuthStateChange(async (event, session) => {
        if (event === 'PASSWORD_RECOVERY') { this.emit('recovery'); return; }
        const next = userFromSupabase(session?.user);
        if ((next?.id || null) !== (this.user?.id || null)) {
          this.user = next;
          await this.refreshEntitlement();
          this.emit('user');
        }
      });
    } else {
      this.mode = 'demo';
      const sess = LS.get('streamix:demo:session');
      const acc = sess && LS.get('streamix:demo:accounts', {})[sess.email];
      this.user = acc ? { id: acc.id, email: sess.email, name: acc.name, avatar: '', provider: 'email' } : null;
    }
    await this.refreshEntitlement();
  },

  // ----- connexion -----
  async signInGoogle() {
    if (this.mode !== 'supabase') throw new Error('La connexion Google nécessite Supabase : renseignez SUPABASE_URL et SUPABASE_ANON_KEY (voir le README).');
    if (this.googleEnabled === false) throw new Error('La connexion Google arrive bientôt. En attendant, utilisez votre adresse e-mail.');
    const { error } = await this.sb.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: `${location.origin}/`, queryParams: { prompt: 'select_account' } },
    });
    if (error) throw error;
  },

  async signInEmail(email, password) {
    email = email.trim().toLowerCase();
    if (this.mode === 'supabase') {
      const { data, error } = await this.sb.auth.signInWithPassword({ email, password });
      if (error) throw new Error(frError(error));
      this.user = userFromSupabase(data.user);
    } else {
      const acc = LS.get('streamix:demo:accounts', {})[email];
      if (!acc || (await pbkdf2(password, acc.salt)) !== acc.hash) throw new Error('E-mail ou mot de passe incorrect.');
      LS.set('streamix:demo:session', { email });
      this.user = { id: acc.id, email, name: acc.name, avatar: '', provider: 'email' };
    }
    await this.refreshEntitlement();
    this.emit('user');
  },

  /** Inscription. Retourne 'confirm' si un e-mail de confirmation a été envoyé. */
  async signUpEmail(email, password, name) {
    email = email.trim().toLowerCase();
    if (password.length < 8) throw new Error('Le mot de passe doit contenir au moins 8 caractères.');
    if (this.mode === 'supabase') {
      const { data, error } = await this.sb.auth.signUp({
        email, password, options: { data: { full_name: name }, emailRedirectTo: `${location.origin}/` },
      });
      if (error) throw new Error(frError(error));
      if (!data.session) return 'confirm';
      this.user = userFromSupabase(data.user);
    } else {
      const accounts = LS.get('streamix:demo:accounts', {});
      if (accounts[email]) throw new Error('Un compte existe déjà avec cet e-mail.');
      const salt = randomId();
      accounts[email] = { id: randomId(), name: name || email.split('@')[0], salt, hash: await pbkdf2(password, salt) };
      LS.set('streamix:demo:accounts', accounts);
      LS.set('streamix:demo:session', { email });
      this.user = { id: accounts[email].id, email, name: accounts[email].name, avatar: '', provider: 'email' };
    }
    await this.refreshEntitlement();
    this.emit('user');
    return 'ok';
  },

  async magicLink(email) {
    if (this.mode !== 'supabase') throw new Error('Le lien de connexion par e-mail nécessite Supabase.');
    const { error } = await this.sb.auth.signInWithOtp({ email: email.trim().toLowerCase(), options: { emailRedirectTo: `${location.origin}/` } });
    if (error) throw new Error(frError(error));
  },

  async resetPassword(email) {
    if (this.mode !== 'supabase') throw new Error('La réinitialisation par e-mail nécessite Supabase.');
    const { error } = await this.sb.auth.resetPasswordForEmail(email.trim().toLowerCase(), { redirectTo: `${location.origin}/` });
    if (error) throw new Error(frError(error));
  },

  async updatePassword(password) {
    if (password.length < 8) throw new Error('Le mot de passe doit contenir au moins 8 caractères.');
    if (this.mode === 'supabase') {
      const { error } = await this.sb.auth.updateUser({ password });
      if (error) throw new Error(frError(error));
    } else {
      const accounts = LS.get('streamix:demo:accounts', {});
      const acc = accounts[this.user.email];
      acc.salt = randomId();
      acc.hash = await pbkdf2(password, acc.salt);
      LS.set('streamix:demo:accounts', accounts);
    }
  },

  async signOut() {
    if (this.mode === 'supabase') await this.sb.auth.signOut();
    else LS.del('streamix:demo:session');
    this.user = null;
    this.entitlement = null;
    this.emit('user');
  },

  async accessToken() {
    if (this.mode !== 'supabase') return null;
    const { data } = await this.sb.auth.getSession();
    return data.session?.access_token || null;
  },

  // ----- Premium -----
  async refreshEntitlement() {
    if (!this.user) { this.entitlement = null; return null; }
    if (this.mode === 'supabase') {
      const { data, error } = await this.sb.from('entitlements').select('plan, expires_at, lifetime').eq('user_id', this.user.id).maybeSingle();
      this.entitlement = error ? LS.get(`streamix:ent:${this.user.id}`) : data;
      if (!error) LS.set(`streamix:ent:${this.user.id}`, data);
    } else {
      this.entitlement = LS.get(`streamix:demo:ent:${this.user.id}`);
    }
    this.emit('entitlement');
    return this.entitlement;
  },

  async payments() {
    if (!this.user) return [];
    if (this.mode === 'supabase') {
      const { data } = await this.sb.from('payments').select('id, plan, amount, currency, created_at').order('created_at', { ascending: false }).limit(50);
      return data || [];
    }
    return LS.get(`streamix:demo:payments:${this.user.id}`, []);
  },

  /** Lance l'achat d'un pack. En production : redirection vers Stripe Checkout. */
  async checkout(planId, { waiver } = {}) {
    if (!this.user) throw new Error('Connectez-vous pour acheter un pack.');
    if (this.paymentsSoon) throw new Error('Les paiements ouvrent bientôt : les packs ne sont pas encore en vente.');
    if (this.paymentsLive) {
      const token = await this.accessToken();
      const r = await fetch('/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ plan: planId, waiver: !!waiver }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.url) throw new Error(j.error || 'Paiement indisponible pour le moment.');
      location.assign(j.url);
      return 'redirect';
    }
    // mode démo : paiement simulé
    const ent = grant(this.entitlement, planId);
    LS.set(`streamix:demo:ent:${this.user.id}`, ent);
    const pays = LS.get(`streamix:demo:payments:${this.user.id}`, []);
    const { PLANS } = await import('./plans.js');
    pays.unshift({ id: `demo_${Date.now()}`, plan: planId, amount: PLANS.find((p) => p.id === planId).price, currency: 'eur', created_at: new Date().toISOString(), demo: true });
    LS.set(`streamix:demo:payments:${this.user.id}`, pays);
    await this.refreshEntitlement();
    return 'demo';
  },

  /** Lecture/écriture de l'état synchronisé (table user_state). */
  remote() {
    if (this.mode !== 'supabase' || !this.user) return null;
    const uid = this.user.id;
    return {
      pull: async () => {
        const { data } = await this.sb.from('user_state').select('data').eq('user_id', uid).maybeSingle();
        return data?.data || null;
      },
      push: async (state) => {
        await this.sb.from('user_state').upsert({ user_id: uid, data: state, updated_at: new Date().toISOString() });
      },
    };
  },
};

function frError(e) {
  const m = String(e?.message || e);
  if (/invalid login credentials/i.test(m)) return 'E-mail ou mot de passe incorrect.';
  if (/email not confirmed/i.test(m)) return 'Confirmez d\'abord votre adresse e-mail (lien reçu par e-mail).';
  if (/already registered|already exists/i.test(m)) return 'Un compte existe déjà avec cet e-mail.';
  if (/rate limit|too many/i.test(m)) return 'Trop de tentatives : réessayez dans quelques minutes.';
  if (/password should be at least/i.test(m)) return 'Le mot de passe est trop court.';
  if (/unable to validate email|invalid email/i.test(m)) return 'Adresse e-mail invalide.';
  if (/not authorized|error sending/i.test(m)) return 'L\'e-mail n\'a pas pu être envoyé pour le moment. Réessayez plus tard.';
  if (/provider is not enabled|unsupported provider/i.test(m)) return 'Ce mode de connexion n\'est pas encore activé.';
  if (/signups not allowed/i.test(m)) return 'Les inscriptions sont fermées pour le moment.';
  return m;
}
