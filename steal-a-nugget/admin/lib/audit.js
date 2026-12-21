// Journal des actions admin (fichier JSON Lines local).
'use strict';
const fs = require('node:fs');
const path = require('node:path');

function createAudit(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });

  function log(user, action, details = {}) {
    const entry = { at: new Date().toISOString(), user, action, details };
    fs.appendFileSync(file, JSON.stringify(entry) + '\n');
    return entry;
  }

  function list(limit = 200) {
    let text = '';
    try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }
    const lines = text.trim().split('\n').filter(Boolean);
    return lines.slice(-limit).reverse().map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  }

  return { log, list };
}

module.exports = { createAudit };
