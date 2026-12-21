// Lit ../src/shared/Config.luau pour connaître les nuggets, mutations,
// événements et l'abonnement (une seule source de vérité avec le jeu).
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const FALLBACK = {
  startingCash: 50,
  rarities: ['Common', 'Uncommon', 'Rare', 'Epic', 'Legendary', 'Mythic', 'Secret'],
  nuggets: [{ id: 'Nature', name: 'Nugget Nature', rarity: 'Common', income: 1 }],
  mutations: [{ id: 'None', name: 'Aucune', mult: 1 }],
  events: [],
  subscription: { id: '', price: '4,99 €/mois', incomeMult: 1.5, extraSlots: 2 },
};

function block(src, name) {
  const start = src.indexOf(`Config.${name} = {`);
  if (start < 0) return '';
  let depth = 0;
  for (let i = src.indexOf('{', start); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return src.slice(start, i + 1);
  }
  return '';
}

const str = (line, key) => (line.match(new RegExp(`\\b${key}\\s*=\\s*"([^"]*)"`)) || [])[1];
const num = (line, key) => {
  const m = line.match(new RegExp(`\\b${key}\\s*=\\s*([0-9.]+)`));
  return m ? Number(m[1]) : undefined;
};
const rows = (b) => b.split('\n').filter((l) => /^\s*\{\s*Id\s*=/.test(l));

function loadGameConfig(file = path.join(__dirname, '..', '..', 'src', 'shared', 'Config.luau')) {
  let src;
  try {
    src = fs.readFileSync(file, 'utf8');
  } catch {
    return { ...FALLBACK, source: 'fallback' };
  }
  const nuggets = rows(block(src, 'Nuggets')).map((l) => ({
    id: str(l, 'Id'), name: str(l, 'Name'), nameEn: str(l, 'NameEn'),
    rarity: str(l, 'Rarity'), price: num(l, 'Price'), income: num(l, 'Income'),
  }));
  const mutations = rows(block(src, 'Mutations')).map((l) => ({
    id: str(l, 'Id'), name: str(l, 'Name') || 'Aucune', mult: num(l, 'Mult') || 1,
  }));
  const events = rows(block(src, 'Events')).map((l) => ({
    id: str(l, 'Id'), name: str(l, 'Name'), description: str(l, 'Description'), duration: num(l, 'Duration'),
  }));
  const rarities = rows(block(src, 'Rarities')).map((l) => str(l, 'Id'));
  const sub = block(src, 'Subscription');
  const subscription = {
    id: str(sub, 'Id') || '',
    price: str(sub, 'PriceText') || FALLBACK.subscription.price,
    incomeMult: num(sub, 'IncomeMult') || 1.5,
    extraSlots: num(sub, 'ExtraSlots') || 2,
  };
  const startingCash = Number((src.match(/Config\.StartingCash\s*=\s*(\d+)/) || [])[1]) || 50;
  if (!nuggets.length) return { ...FALLBACK, source: 'fallback' };
  return { startingCash, rarities, nuggets, mutations, events, subscription, source: 'Config.luau' };
}

module.exports = { loadGameConfig };
