// Génère ADMIN_PASSWORD_HASH : npm run hash-password -- "mot-de-passe"
const { hashPassword } = require('../lib/auth');
const pw = process.argv[2];
if (!pw || pw.length < 10) {
  console.error('Donne un mot de passe d\'au moins 10 caractères : npm run hash-password -- "mot-de-passe"');
  process.exit(1);
}
console.log('ADMIN_PASSWORD_HASH=' + hashPassword(pw));
