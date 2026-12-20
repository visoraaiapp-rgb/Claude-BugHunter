import { App } from "@opentrader/bot";

const app = await App.create({
  server: {
    frontendDistPath: "../frontend",
    host: process.env.HOST || "localhost",
    port: Number(process.env.PORT) || 4000,
  },
});

/**
 * Offre gratuite de Render : le service s'endort après 15 min sans visite, ce
 * qui arrêterait les bots. Le serveur visite donc sa propre adresse publique
 * (RENDER_EXTERNAL_URL, fournie par Render, ou KEEPALIVE_URL) toutes les 10 min.
 */
const keepAliveUrl = process.env.KEEPALIVE_URL || process.env.RENDER_EXTERNAL_URL;
const keepAliveTimer = keepAliveUrl
  ? setInterval(
      () => {
        fetch(keepAliveUrl, { signal: AbortSignal.timeout(30_000) }).catch(() => {
          // un échec ponctuel n'est pas grave : nouvel essai dans 10 min
        });
      },
      10 * 60 * 1000,
    )
  : undefined;

async function shutdown() {
  if (keepAliveTimer) clearInterval(keepAliveTimer);
  await app.shutdown();
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
