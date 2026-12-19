// Envoi des signaux sur un canal ou une discussion Telegram (facultatif).
// TELEGRAM_BOT_TOKEN : jeton de @BotFather ; TELEGRAM_CHAT_ID : @canal ou id.

export function telegramConfigured(env = process.env) {
  return Boolean(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID);
}

export async function sendTelegram(html, env = process.env, fetchImpl = globalThis.fetch) {
  if (!telegramConfigured(env)) return false;
  const r = await fetchImpl(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text: html, parse_mode: 'HTML', disable_web_page_preview: true }),
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`Telegram ${r.status} : ${(await r.text()).slice(0, 150)}`);
  return true;
}
