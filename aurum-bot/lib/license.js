// Licence AURUM X4 : version FREE (limitée) ou LIFETIME (tout débloqué, à vie).
// Seules les empreintes SHA-256 des codes sont stockées ici : le code lui-même ne peut pas
// être retrouvé en lisant le dépôt.

import crypto from 'node:crypto';

const LIFETIME_HASHES = [
  '6fa4a31fc7ac64c67cff2274452023d8096876fbf28186260a98a0f6baf62ea5',
];

/** Ce que la version FREE autorise. */
export const FREE = { epics: ['GOLD'], modes: ['auto'], live: false };

export const LOCKED_FEATURES = [
  'Robot BTCUSD (bitcoin)',
  'Mode « Marché volatil »',
  'Trading sur le compte RÉEL',
];

export function normalize(code) {
  return String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function isLifetimeCode(code) {
  const h = Buffer.from(crypto.createHash('sha256').update(normalize(code)).digest('hex'));
  return LIFETIME_HASHES.some((x) => crypto.timingSafeEqual(Buffer.from(x), h));
}
