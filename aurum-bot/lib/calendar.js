// Calendrier économique : annonces à fort impact sur le dollar (source publique Forex Factory).
// Sert au « High Impact Guard » : pas de nouveau panier autour d'une annonce majeure.

const URL = 'https://nfs.faireconomy.media/ff_calendar_thisweek.json';

export class Calendar {
  constructor(fetchImpl = globalThis.fetch) {
    this.fetch = fetchImpl;
    this.events = [];
    this.loadedAt = 0;
    this.error = null;
  }

  toJSON() { return { events: this.events, loadedAt: this.loadedAt, error: this.error }; }
  restore(s) { if (s) Object.assign(this, { events: s.events || [], loadedAt: s.loadedAt || 0, error: s.error || null }); }

  async refresh(force = false) {
    if (!force && Date.now() - this.loadedAt < 30 * 60e3) return;
    this.loadedAt = Date.now();
    try {
      const r = await this.fetch(URL, { signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'Mozilla/5.0' } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const list = await r.json();
      this.events = list
        .filter((e) => e.country === 'USD' && /high|medium/i.test(e.impact))
        .map((e) => ({ title: e.title, time: Date.parse(e.date), impact: /high/i.test(e.impact) ? 'high' : 'medium', prev: e.previous || '', fcst: e.forecast || '', act: e.actual || '' }))
        .filter((e) => Number.isFinite(e.time))
        .sort((a, b) => a.time - b.time);
      this.error = null;
    } catch (e) {
      this.error = `Calendrier indisponible (${e.message})`;
    }
  }

  /** Prochaines annonces (y compris celle en cours dans la fenêtre de blocage). */
  upcoming(now = Date.now(), n = 6) {
    return this.events.filter((e) => e.time > now - 60 * 60e3).slice(0, n);
  }

  /** Annonce à fort impact qui bloque les entrées (avant / après en minutes). */
  block(now = Date.now(), before = 15, after = 15) {
    return this.events.find((e) => e.impact === 'high' && now >= e.time - before * 60e3 && now <= e.time + after * 60e3) || null;
  }

  nextHigh(now = Date.now()) {
    return this.events.find((e) => e.impact === 'high' && e.time > now) || null;
  }
}
