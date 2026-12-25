// État local de l'utilisateur : profils, ma liste, progression, historique, notes, réglages.
// Stocké dans le navigateur et synchronisé avec Supabase (table user_state) quand un compte est connecté.

export const AVATARS = [
  { id: 'a1', colors: ['#00F0FF', '#6C5CFF'], shape: 'circle' },
  { id: 'a2', colors: ['#FF3DCB', '#6C5CFF'], shape: 'tri' },
  { id: 'a3', colors: ['#3DD68C', '#00B3FF'], shape: 'square' },
  { id: 'a4', colors: ['#FFB020', '#FF5C3D'], shape: 'hex' },
  { id: 'a5', colors: ['#A64DFF', '#FF3D8B'], shape: 'ring', premium: true },
  { id: 'a6', colors: ['#00F0FF', '#FF3DCB'], shape: 'orbit', premium: true },
  { id: 'a7', colors: ['#F4F6FF', '#5C7CFF'], shape: 'star', premium: true },
  { id: 'a8', colors: ['#FFE14D', '#00E0B0'], shape: 'diamond', premium: true },
];

export const THEMES = [
  { id: 'aurora', label: 'Aurore', a: '#00F0FF', b: '#6C5CFF', c: '#FF3DCB' },
  { id: 'ice', label: 'Glacier', a: '#9BE7FF', b: '#3B82F6', c: '#22D3EE', premium: true },
  { id: 'solar', label: 'Solaire', a: '#FFD24D', b: '#FF7A3D', c: '#FF3D6E', premium: true },
  { id: 'jade', label: 'Jade', a: '#5CFFB0', b: '#00B3A4', c: '#3D8BFF', premium: true },
  { id: 'crimson', label: 'Carmin', a: '#FF6B8B', b: '#E11D48', c: '#A21CAF', premium: true },
];

export const DEFAULT_SETTINGS = {
  autoplayNext: true,
  quality: 'auto', // auto | max | 480
  dataSaver: false,
  subtitleSize: 'm',
  subtitleBg: 'semi',
  speed: 1,
  volume: 1,
  muted: false,
};

const uid = () => Math.random().toString(36).slice(2, 10);

export function emptyState(name = 'Moi') {
  const id = uid();
  return {
    v: 1,
    profiles: [{ id, name, avatar: 'a1', kids: false, theme: 'aurora' }],
    activeProfile: id,
    data: { [id]: emptyProfileData() },
    settings: { ...DEFAULT_SETTINGS },
    updatedAt: 0,
  };
}

export const emptyProfileData = () => ({ list: [], progress: {}, history: [], ratings: {}, searches: [] });

/** Fusionne deux états (distant puis local) sans rien perdre : unions et entrées les plus récentes. */
export function mergeState(a, b) {
  if (!a?.profiles?.length) return b;
  if (!b?.profiles?.length) return a;
  const out = structuredClone(a);
  for (const p of b.profiles) {
    if (!out.profiles.some((x) => x.id === p.id)) {
      // le profil invité local fusionne dans le profil principal distant
      const target = out.profiles[0].id;
      out.data[target] = mergeProfileData(out.data[target] || emptyProfileData(), b.data?.[p.id] || emptyProfileData());
    } else {
      out.data[p.id] = mergeProfileData(out.data[p.id] || emptyProfileData(), b.data?.[p.id] || emptyProfileData());
    }
  }
  out.updatedAt = Math.max(a.updatedAt || 0, b.updatedAt || 0);
  return out;
}

export function mergeProfileData(a, b) {
  const list = [...a.list];
  for (const x of b.list || []) if (!list.some((y) => y.id === x.id)) list.push(x);
  const progress = { ...a.progress };
  for (const [k, v] of Object.entries(b.progress || {})) {
    if (!progress[k] || (v.at || 0) > (progress[k].at || 0)) progress[k] = v;
  }
  const seen = new Set();
  const history = [...(a.history || []), ...(b.history || [])]
    .sort((x, y) => y.at - x.at)
    .filter((h) => { const k = `${h.id}#${h.ep || 0}`; return seen.has(k) ? false : seen.add(k); })
    .slice(0, 300);
  return {
    list,
    progress,
    history,
    ratings: { ...(b.ratings || {}), ...(a.ratings || {}) },
    searches: [...new Set([...(a.searches || []), ...(b.searches || [])])].slice(0, 10),
  };
}

/** Résumé d'un titre conservé dans l'état (pour afficher sans recharger). */
export const brief = (item) => ({
  id: item.id, title: item.title, thumb: item.thumb || item.poster || '', year: item.year || null,
  kindLabel: item.kindLabel || '', palette: item.palette,
});

const KEY = (u) => `streamix:state:${u || 'guest'}`;

class Store {
  constructor() {
    this.userId = null;
    this.state = this.load(null);
    this.listeners = new Set();
    this.remote = null; // { pull(): Promise<state|null>, push(state): Promise }
    this._t = null;
  }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(what) { for (const fn of this.listeners) fn(what); }

  load(userId) {
    try {
      const raw = localStorage.getItem(KEY(userId));
      if (raw) {
        const s = JSON.parse(raw);
        if (s?.profiles?.length) {
          s.settings = { ...DEFAULT_SETTINGS, ...s.settings };
          return s;
        }
      }
    } catch { /* stockage indisponible */ }
    return emptyState();
  }

  save(what = 'state') {
    this.state.updatedAt = Date.now();
    try { localStorage.setItem(KEY(this.userId), JSON.stringify(this.state)); } catch { /* quota */ }
    this.emit(what);
    if (this.remote) {
      clearTimeout(this._t);
      this._t = setTimeout(() => this.remote.push(this.state).catch(() => {}), 1500);
    }
  }

  /** Bascule sur l'état d'un compte (ou invité si null) et fusionne avec l'état distant. */
  async switchUser(userId, remote = null, displayName = '') {
    const guest = this.userId === null ? this.state : null;
    this.userId = userId;
    this.remote = remote;
    let s = this.load(userId);
    if (userId && remote) {
      try {
        const r = await remote.pull();
        if (r?.profiles?.length) s = mergeState(r, s);
      } catch { /* hors ligne : état local */ }
    }
    if (userId && guest && guest.updatedAt) s = mergeState(s, guest);
    if (userId && displayName && s.profiles.length === 1 && s.profiles[0].name === 'Moi') s.profiles[0].name = displayName.split(' ')[0];
    s.settings = { ...DEFAULT_SETTINGS, ...s.settings };
    this.state = s;
    if (userId && guest) try { localStorage.removeItem(KEY(null)); } catch { /* rien */ }
    this.save('user');
  }

  get profile() {
    const s = this.state;
    return s.profiles.find((p) => p.id === s.activeProfile) || s.profiles[0];
  }
  get data() {
    const id = this.profile.id;
    this.state.data[id] ||= emptyProfileData();
    return this.state.data[id];
  }
  get settings() { return this.state.settings; }

  setSetting(k, v) { this.state.settings[k] = v; this.save('settings'); }

  // ----- profils -----
  addProfile({ name, avatar = 'a1', kids = false }) {
    const id = uid();
    this.state.profiles.push({ id, name: name.slice(0, 20) || 'Profil', avatar, kids, theme: 'aurora' });
    this.state.data[id] = emptyProfileData();
    this.save('profiles');
    return id;
  }
  updateProfile(id, patch) {
    const p = this.state.profiles.find((x) => x.id === id);
    if (!p) return;
    Object.assign(p, patch);
    if (p.name) p.name = p.name.slice(0, 20);
    this.save('profiles');
  }
  removeProfile(id) {
    if (this.state.profiles.length <= 1) return;
    this.state.profiles = this.state.profiles.filter((p) => p.id !== id);
    delete this.state.data[id];
    if (this.state.activeProfile === id) this.state.activeProfile = this.state.profiles[0].id;
    this.save('profiles');
  }
  useProfile(id) {
    if (!this.state.profiles.some((p) => p.id === id)) return;
    this.state.activeProfile = id;
    this.save('profile');
  }

  // ----- ma liste -----
  inList(id) { return this.data.list.some((x) => x.id === id); }
  /** Ajoute ou retire ; retourne true si le titre est maintenant dans la liste, ou 'full'. */
  toggleList(item, max = Infinity) {
    const l = this.data.list;
    const i = l.findIndex((x) => x.id === item.id);
    if (i >= 0) { l.splice(i, 1); this.save('list'); return false; }
    if (l.length >= max) return 'full';
    l.unshift({ ...brief(item), at: Date.now() });
    this.save('list');
    return true;
  }

  // ----- progression et historique -----
  progressOf(id, ep = 0) { return this.data.progress[`${id}#${ep}`] || null; }
  /** Dernier épisode regardé d'un titre. */
  lastEpisode(id) {
    let best = null;
    for (const v of Object.values(this.data.progress)) if (v.id === id && (!best || v.at > best.at)) best = v;
    return best;
  }
  setProgress(item, ep, t, d) {
    if (!d || !isFinite(d)) return;
    const key = `${item.id}#${ep}`;
    this.data.progress[key] = { ...brief(item), ep, t: Math.floor(t), d: Math.floor(d), at: Date.now(), epTitle: item.episodes?.[ep]?.title || '' };
    const h = this.data.history;
    const i = h.findIndex((x) => x.id === item.id && (x.ep || 0) === ep);
    if (i >= 0) h.splice(i, 1);
    h.unshift({ ...brief(item), ep, at: Date.now(), epTitle: item.episodes?.length > 1 ? item.episodes[ep]?.title : '' });
    if (h.length > 300) h.length = 300;
    this.save('progress');
  }
  continueWatching() {
    return Object.values(this.data.progress)
      .filter((p) => p.d > 0 && p.t > 20 && p.t / p.d < 0.95)
      .sort((a, b) => b.at - a.at)
      .filter((p, i, arr) => arr.findIndex((x) => x.id === p.id) === i)
      .slice(0, 20);
  }
  removeProgress(id) {
    for (const k of Object.keys(this.data.progress)) if (this.data.progress[k].id === id) delete this.data.progress[k];
    this.save('progress');
  }
  clearHistory() { this.data.history = []; this.data.progress = {}; this.save('progress'); }

  rate(id, v) {
    if (this.data.ratings[id] === v) delete this.data.ratings[id];
    else this.data.ratings[id] = v;
    this.save('ratings');
  }

  addSearch(q) {
    const s = this.data.searches.filter((x) => x !== q);
    s.unshift(q);
    this.data.searches = s.slice(0, 10);
    this.save('searches');
  }
}

export const store = new Store();
