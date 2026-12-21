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
  const rarityDefs = rows(block(src, 'Rarities')).map((l) => ({
    id: str(l, 'Id'), name: str(l, 'Name'), nameEn: str(l, 'NameEn'), order: num(l, 'Order'), weight: num(l, 'Weight'),
  }));
  const rarities = rarityDefs.map((r) => r.id);
  // champs supplémentaires utilisés par la version web du jeu
  mutations.forEach((m, i) => {
    const l = rows(block(src, 'Mutations'))[i];
    m.nameEn = str(l, 'NameEn') || '';
    m.weight = num(l, 'Weight') || 0;
    m.seasonal = str(l, 'Seasonal') || null;
  });
  events.forEach((e, i) => {
    const l = rows(block(src, 'Events'))[i];
    Object.assign(e, {
      nameEn: str(l, 'NameEn'), descriptionEn: str(l, 'DescriptionEn'),
      luck: num(l, 'Luck') || 1, mutationMult: num(l, 'MutationMult') || 1,
      spawnRarity: str(l, 'SpawnRarity') || null,
      forceMutation: /ForceMutation/.test(l) ? { id: (l.match(/ForceMutation\s*=\s*\{\s*Id\s*=\s*"(\w+)"/) || [])[1], chance: num(l.split('ForceMutation')[1], 'Chance') } : null,
    });
  });
  const seasonal = {};
  for (const m of block(src, 'Seasonal').matchAll(/(\w+)\s*=\s*(true|false)/g)) seasonal[m[1]] = m[2] === 'true';
  const baseB = block(src, 'Base');
  const base = {};
  for (const m of baseB.matchAll(/(\w+)\s*=\s*([0-9.]+)/g)) base[m[1]] = Number(m[2]);
  const conveyor = {};
  for (const m of block(src, 'Conveyor').matchAll(/(\w+)\s*=\s*([0-9.]+)/g)) conveyor[m[1]] = Number(m[2]);
  const rebirths = block(src, 'Rebirths').split('\n').filter((l) => /Cost\s*=/.test(l)).map((l) => ({
    cost: Number((l.match(/Cost\s*=\s*([0-9.e]+)/) || [])[1]), rarity: str(l, 'Rarity'), count: num(l, 'Count'),
    totalBonus: num(l, 'TotalBonus'), slots: num(l, 'Slots'),
  }));
  const sub = block(src, 'Subscription');
  const subscription = {
    id: str(sub, 'Id') || '',
    price: str(sub, 'PriceText') || FALLBACK.subscription.price,
    incomeMult: num(sub, 'IncomeMult') || 1.5,
    extraSlots: num(sub, 'ExtraSlots') || 2,
  };
  const startingCash = Number((src.match(/Config\.StartingCash\s*=\s*(\d+)/) || [])[1]) || 50;
  if (!nuggets.length) return { ...FALLBACK, source: 'fallback' };
  return { startingCash, rarities, rarityDefs, seasonal, base, conveyor, rebirths, nuggets, mutations, events, subscription, source: 'Config.luau' };
}

module.exports = { loadGameConfig };
