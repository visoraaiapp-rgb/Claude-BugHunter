// Calendrier économique : annonces à fort impact sur le dollar (source publique Forex Factory).
// Sert au « High Impact Guard » (pas de nouvelle entrée autour d'une annonce majeure) et aux alertes.
// Les annonces passées restent affichées 48 h puis s'effacent (archive gardée même après le
// changement de semaine de la source).

const URL = 'https://nfs.faireconomy.media/ff_calendar_thisweek.json';
export const KEEP_MS = 48 * 3600e3;
const key = (e) => `${e.time}|${e.title}`;

export class Calendar {
  constructor(fetchImpl = globalThis.fetch) {
    this.fetch = fetchImpl;
    this.events = [];
    this.loadedAt = 0;
    this.error = null;
  }

  toJSON() { return { events: this.events, loadedAt: this.loadedAt, error: this.error }; }
  restore(s) { if (s) Object.assign(this, { events: s.events || [], loadedAt: s.loadedAt || 0, error: s.error || null }); }

  /** Annonces passées de plus de 48 h retirées. */
  prune(now = Date.now()) {
    this.events = this.events.filter((e) => e.time > now - KEEP_MS);
  }

  /** Fusionne une nouvelle liste : les annonces connues sont mises à jour, l'archive des 48 h est gardée. */
  merge(list, now = Date.now()) {
    const m = new Map(this.events.map((e) => [key(e), e]));
    for (const e of list) {
      const old = m.get(key(e));
      // la source n'a pas le chiffre réel : celui lu à la source officielle est gardé
      m.set(key(e), { ...old, ...e, act: e.act || old?.act || '' });
    }
    this.events = [...m.values()].sort((a, b) => a.time - b.time);
    this.prune(now);
  }

  async refresh(force = false, now = Date.now()) {
    this.prune(now);
    if (!force && now - this.loadedAt < 30 * 60e3) return;
    this.loadedAt = now;
    try {
      const r = await this.fetch(URL, { signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'Mozilla/5.0' } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const list = await r.json();
      this.merge(list
        .filter((e) => e.country === 'USD' && /high|medium/i.test(e.impact))
        .map((e) => ({ title: e.title, time: Date.parse(e.date), impact: /high/i.test(e.impact) ? 'high' : 'medium', prev: e.previous || '', fcst: e.forecast || '', act: e.actual || '' }))
        .filter((e) => Number.isFinite(e.time)), now);
      this.error = null;
    } catch (e) {
      this.error = `Calendrier indisponible (${e.message})`;
    }
  }

  /** Prochaines annonces (y compris celle en cours dans la fenêtre de blocage). */
  upcoming(now = Date.now(), n = 6) {
    return this.events.filter((e) => e.time > now - 60 * 60e3).slice(0, n);
  }

  /** Toutes les annonces gardées : passées (48 h au plus) et à venir. */
  recent(now = Date.now()) {
    return this.events.filter((e) => e.time > now - KEEP_MS);
  }

  /** Annonces à fort impact publiées depuis moins de `within` ms (pour les alertes). */
  justReleased(now = Date.now(), within = 10 * 60e3) {
    return this.events.filter((e) => e.impact === 'high' && e.time <= now && now - e.time < within);
  }

  /** Prochaine annonce à fort impact d'ici `ms` (pour une alerte à la seconde près). */
  dueWithin(now = Date.now(), ms = 60e3) {
    return this.events.find((e) => e.impact === 'high' && e.time > now && e.time <= now + ms) || null;
  }

  /** Annonce à fort impact qui bloque les entrées (avant / après en minutes). */
  block(now = Date.now(), before = 15, after = 15) {
    return this.events.find((e) => e.impact === 'high' && now >= e.time - before * 60e3 && now <= e.time + after * 60e3) || null;
  }

  nextHigh(now = Date.now()) {
    return this.events.find((e) => e.impact === 'high' && e.time > now) || null;
  }
}
