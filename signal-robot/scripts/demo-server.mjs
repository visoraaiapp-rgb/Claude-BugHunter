// Démo hors ligne : interface complète avec un faux compte Capital.com.
// npm run demo  →  http://127.0.0.1:8788
import http from 'node:http';
import { createApp } from '../server.js';
import { MockCapital, synthCandles } from '../tests/mock-capital.mjs';
import { allSignals } from '../lib/signals.js';

const mock = new MockCapital({ candles: synthCandles(1000) });
const app = createApp({ env: { CAPITAL_ENV: 'demo' }, stateFile: null, clientFactory: () => mock });
app.bot.updateSettings({ params: { minScore: 2 } });
// quelques signaux historiques pour remplir le flux
for (const sig of allSignals(mock.candles, 'scalper', { minScore: 2 }).slice(-4)) {
  await app.bot.onSignal(mock, { epic: 'GOLD', name: 'Or (XAU/USD)' }, sig, mock.candles.slice(0, sig.index + 1));
}
const port = +process.env.PORT || 8788;
http.createServer(app.handle).listen(port, '127.0.0.1', () => console.log(`Démo hors ligne sur http://127.0.0.1:${port} (données synthétiques)`));
