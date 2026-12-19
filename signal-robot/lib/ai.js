// Analyse IA (facultative) via l'API Claude d'Anthropic.
// ANTHROPIC_API_KEY active la fonction ; AI_MODEL change le modèle.
// L'IA ne déclenche jamais un trade seule : elle commente un signal calculé
// par le moteur technique et peut, si l'option est cochée, le rejeter.

export const DEFAULT_MODEL = 'claude-sonnet-5-5';

export function aiConfigured(env = process.env) {
  return Boolean(env.ANTHROPIC_API_KEY);
}

async function ask(prompt, env, fetchImpl, maxTokens = 600) {
  const r = await fetchImpl('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': env.ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model: env.AI_MODEL || DEFAULT_MODEL,
      max_tokens: maxTokens,
      messages: [{ role: 'user', content: prompt }],
    }),
    signal: AbortSignal.timeout(45000),
  });
  if (!r.ok) throw new Error(`API Claude ${r.status} : ${(await r.text()).slice(0, 200)}`);
  const j = await r.json();
  return (j.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
}

/** Résumé compact des dernières bougies pour le prompt. */
export function marketDigest(candles, n = 60) {
  return candles.slice(-n).map((c) => `${new Date(c.time * 1000).toISOString().slice(0, 16)} O${c.open} H${c.high} L${c.low} C${c.close}`).join('\n');
}

/** Avis sur un signal : { verdict: 'VALIDER'|'REJETER', confidence, comment }. */
export async function reviewSignal(sig, candles, meta, env = process.env, fetchImpl = globalThis.fetch) {
  const prompt = `Tu es un analyste de trading prudent. Un moteur technique vient d'émettre ce signal sur ${meta.name || meta.epic} en ${meta.tf} :
${JSON.stringify({ side: sig.side, entry: sig.entry, sl: sig.sl, tp1: sig.tp1, tp2: sig.tp2, tp3: sig.tp3, score: `${sig.score}/${sig.maxScore}`, raisons: sig.reasons })}

Dernières bougies (UTC) :
${marketDigest(candles)}

Évalue la structure du marché (tendance, supports/résistances proches, position du stop et des objectifs). Ne prédis pas l'avenir avec certitude.
Réponds UNIQUEMENT par un objet JSON : {"verdict":"VALIDER" ou "REJETER","confidence":0-100,"comment":"une ou deux phrases en français"}`;
  const text = await ask(prompt, env, fetchImpl, 300);
  return parseReview(text);
}

export function parseReview(text) {
  const m = text.match(/\{[\s\S]*\}/);
  try {
    const j = JSON.parse(m ? m[0] : text);
    const verdict = String(j.verdict || '').toUpperCase().startsWith('REJ') ? 'REJETER' : 'VALIDER';
    const confidence = Math.max(0, Math.min(100, Math.round(+j.confidence || 0)));
    return { verdict, confidence, comment: String(j.comment || '').slice(0, 400) };
  } catch {
    return { verdict: 'VALIDER', confidence: 0, comment: `Réponse IA illisible : ${text.slice(0, 200)}` };
  }
}

/** Analyse libre d'un marché (bouton « Analyse IA »). */
export async function analyzeMarket(candles, meta, indicators, env = process.env, fetchImpl = globalThis.fetch) {
  const prompt = `Analyse technique en français de ${meta.name || meta.epic} (${meta.tf}).
Indicateurs sur la dernière bougie clôturée : ${JSON.stringify(indicators)}
Dernières bougies (UTC) :
${marketDigest(candles, 80)}

Donne : 1) tendance et structure, 2) niveaux clés, 3) scénario haussier et baissier avec invalidation, 4) ce qui ferait émettre un signal. Sois concis (15 lignes max.) et rappelle qu'il ne s'agit pas d'un conseil financier.`;
  return ask(prompt, env, fetchImpl, 900);
}
