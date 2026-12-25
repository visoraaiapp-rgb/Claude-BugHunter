import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripHtml, parseYear, parseLength, genresFromSubjects, kindFromCollections, cleanQuery, normalizeDoc, episodesFromFiles, normalizeMetadata, buildQuery, searchUrl, normalizeCurated, mergeSameLength } from '../js/catalog.js';

test('nettoyage du texte et des dates', () => {
  assert.equal(stripHtml('<p>Un <b>film</b> &amp; plus</p><br>fin'), 'Un film & plus\n\nfin');
  assert.equal(parseYear('1968-10-01'), 1968);
  assert.equal(parseYear(['circa 1922']), 1922);
  assert.equal(parseYear('inconnu'), null);
  assert.equal(parseLength('01:36:05'), 5765);
  assert.equal(parseLength('83:20'), 5000);
  assert.equal(parseLength('5025.3'), 5025.3);
});

test('genres, rubriques et requêtes', () => {
  assert.deepEqual(genresFromSubjects(['Horror; Zombies', 'Science Fiction']), ['Horreur', 'Science-fiction']);
  assert.equal(kindFromCollections(['classic_tv', 'television']), 'serie');
  assert.equal(kindFromCollections('feature_films'), 'film');
  assert.equal(cleanQuery('night (of) "the" living*dead:'), 'night of the living dead');
  const q = buildQuery({ section: 'films', genre: 'horreur', decade: 1960, text: 'night' });
  assert.match(q, /collection:feature_films/);
  assert.match(q, /subject:\(horror\)/);
  assert.match(q, /year:\[1960 TO 1969\]/);
  assert.match(q, /-subject:\(adult/);
  assert.match(buildQuery({ text: '1950' }), /year:1950/);
  assert.match(buildQuery({ kids: true, section: 'films' }), /collection:classic_cartoons/);
  const u = new URL(searchUrl({ q: 'x', sort: 'downloads desc', page: 2 }));
  assert.equal(u.searchParams.get('page'), '2');
  assert.equal(u.searchParams.get('output'), 'json');
});

test('document de recherche normalisé', () => {
  const c = normalizeDoc({ identifier: 'abc_1950', title: 'Le Film', year: '1950', description: '<i>Résumé</i>', subject: 'western', downloads: 42, collection: ['feature_films'] });
  assert.equal(c.id, 'ia:abc_1950');
  assert.equal(c.kind, 'film');
  assert.equal(c.synopsis, 'Résumé');
  assert.deepEqual(c.genres, ['Western']);
  assert.match(c.thumb, /services\/img\/abc_1950$/);
});

test('fichiers regroupés en épisodes avec qualités', () => {
  const files = [
    { name: 'ep01.mpeg', format: 'MPEG2', source: 'original', length: '1500' },
    { name: 'ep01.mp4', format: 'h.264', source: 'derivative', original: 'ep01.mpeg', height: '480', length: '1500.2' },
    { name: 'ep01_512kb.mp4', format: '512Kb MPEG4', source: 'derivative', original: 'ep01.mpeg' },
    { name: 'ep02.mpeg', format: 'MPEG2', source: 'original' },
    { name: 'ep02.mp4', format: 'h.264', source: 'derivative', original: 'ep02.mpeg', length: '1400' },
    { name: 'trailer.mp4', format: 'MPEG4', source: 'original', length: '45' },
    { name: 'cover.jpg', format: 'JPEG', source: 'original', size: '90000' },
  ];
  const eps = episodesFromFiles('serie_x', files);
  assert.equal(eps.length, 2, 'la bande-annonce courte est écartée');
  assert.equal(eps[0].title, 'ep01');
  assert.equal(episodesFromFiles('s', [{ name: 'a.mpeg', format: 'MPEG2', source: 'original', title: 'Le pilote' }, { name: 'a.mp4', format: 'h.264', source: 'derivative', original: 'a.mpeg' }])[0].title, 'Le pilote', 'titre lu sur le fichier d\'origine');
  assert.deepEqual(eps[0].sources.map((s) => s.height), [480, 240]);
  assert.equal(eps[0].sources[0].src, 'https://archive.org/download/serie_x/ep01.mp4');
  assert.equal(eps[1].duration, 1400);
  const meta = normalizeMetadata('serie_x', { metadata: { title: 'Série X', collection: 'classic_tv', mediatype: 'movies', director: 'A. B.' }, files });
  assert.equal(meta.kind, 'serie');
  assert.equal(meta.episodes.length, 2);
  assert.equal(meta.credits['Réalisation'], 'A. B.');
  assert.match(meta.backdrop, /cover\.jpg$/);
});

test('un film en plusieurs formats devient un seul épisode', () => {
  const files = [
    { name: 'film.avi', format: 'Cinepack', source: 'original', length: '5400' },
    { name: 'film.mp4', format: 'h.264', source: 'derivative', original: 'film.avi', height: '480', length: '5400' },
    { name: 'film_hd.mp4', format: 'MPEG4', source: 'original', height: '1080', length: '5398' },
  ];
  const meta = normalizeMetadata('f', { metadata: { title: 'Le Film', collection: 'feature_films', mediatype: 'movies' }, files });
  assert.equal(meta.episodes.length, 1);
  assert.equal(meta.episodes[0].title, 'Le Film');
  assert.deepEqual(meta.episodes[0].sources.map((s) => s.height), [1080, 480]);
  // deux parties de durées différentes restent séparées
  assert.equal(mergeSameLength([{ duration: 3000, sources: [] }, { duration: 2400, sources: [] }]).length, 2);
});

test('catalogue maison valide', () => {
  const data = JSON.parse(readFileSync(new URL('../data/catalog.json', import.meta.url)));
  const ids = new Set();
  for (const t of data.titles) {
    assert.ok(t.id && !ids.has(t.id), `identifiant unique : ${t.id}`);
    ids.add(t.id);
    assert.ok(t.title && t.synopsis, `titre et résumé : ${t.id}`);
    assert.ok(t.license?.name && t.license?.attribution, `licence renseignée : ${t.id}`);
    assert.ok(t.sources.length || t.ia, `source vidéo : ${t.id}`);
    for (const s of t.sources) assert.match(s.src, /^https:\/\//);
    const n = normalizeCurated(t);
    assert.equal(n.id, `c:${t.id}`);
    assert.ok(n.episodes.length >= 1);
  }
});
