// Phase 48: Tests der Firestore Security Rules gegen den Firestore-Emulator.
// Start: npm test (in deploy/firebase), das startet den Emulator ueber firebase emulators:exec.
'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const { doc, getDoc, setDoc, updateDoc, deleteDoc, collection, getDocs, serverTimestamp, runTransaction } = require('firebase/firestore');

const PROJECT = 'demo-beat-architekt';
let env;

function patternDoc(overrides = {}) {
  return {
    name: 'Techno 128',
    data: JSON.stringify({ id: 'p1', name: 'Techno 128', grid: { kick: [1, 0, 0, 0] } }),
    rev: 1,
    lastModified: '2026-12-18T10:00:00.000Z',
    deleted: false,
    updatedAt: serverTimestamp(),
    ...overrides
  };
}

before(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
  env = await initializeTestEnvironment({
    projectId: PROJECT,
    firestore: { host, port: Number(port), rules: fs.readFileSync(path.join(__dirname, '..', 'firestore.rules'), 'utf8') }
  });
});

after(async () => { if (env) await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); });

const alice = () => env.authenticatedContext('alice').firestore();
const bob = () => env.authenticatedContext('bob').firestore();
const anon = () => env.unauthenticatedContext().firestore();

test('eigener Pfad: anlegen, lesen, auflisten, aendern und loeschen', async () => {
  const db = alice();
  const ref = doc(db, 'users/alice/patterns/p1');
  await assertSucceeds(setDoc(ref, patternDoc()));
  await assertSucceeds(getDoc(ref));
  await assertSucceeds(getDocs(collection(db, 'users/alice/patterns')));
  await assertSucceeds(setDoc(ref, patternDoc({ rev: 2, name: 'Techno 130' })));
  await assertSucceeds(deleteDoc(ref));
});

test('fremde uid: lesen, auflisten, anlegen, aendern und loeschen werden abgewiesen', async () => {
  await env.withSecurityRulesDisabled(async ctx => {
    await setDoc(doc(ctx.firestore(), 'users/alice/patterns/p1'), { ...patternDoc(), updatedAt: new Date() });
  });
  const db = bob();
  await assertFails(getDoc(doc(db, 'users/alice/patterns/p1')));
  await assertFails(getDocs(collection(db, 'users/alice/patterns')));
  await assertFails(setDoc(doc(db, 'users/alice/patterns/p2'), patternDoc()));
  await assertFails(setDoc(doc(db, 'users/alice/patterns/p1'), patternDoc({ rev: 2 })));
  await assertFails(updateDoc(doc(db, 'users/alice/patterns/p1'), { rev: 2, updatedAt: serverTimestamp() }));
  await assertFails(deleteDoc(doc(db, 'users/alice/patterns/p1')));
});

test('ohne Anmeldung ist nichts erlaubt', async () => {
  const db = anon();
  await assertFails(getDoc(doc(db, 'users/alice/patterns/p1')));
  await assertFails(setDoc(doc(db, 'users/alice/patterns/p1'), patternDoc()));
});

test('ausserhalb von users/{uid}/patterns ist alles gesperrt, auch fuer die eigene uid', async () => {
  const db = alice();
  await assertFails(setDoc(doc(db, 'users/alice'), { name: 'Alice' }));
  await assertFails(getDoc(doc(db, 'users/alice')));
  await assertFails(setDoc(doc(db, 'patterns/p1'), patternDoc()));
  await assertFails(getDocs(collection(db, 'patterns')));
  await assertFails(setDoc(doc(db, 'users/alice/andere/x'), patternDoc()));
});

test('Revision: Anlegen nur mit rev 1, jede Aenderung genau +1', async () => {
  const db = alice();
  const ref = doc(db, 'users/alice/patterns/p1');
  await assertFails(setDoc(ref, patternDoc({ rev: 2 })));
  await assertSucceeds(setDoc(ref, patternDoc({ rev: 1 })));
  await assertFails(setDoc(ref, patternDoc({ rev: 1 })));
  await assertFails(setDoc(ref, patternDoc({ rev: 3 })));
  await assertSucceeds(setDoc(ref, patternDoc({ rev: 2 })));
});

test('Form: nur die sechs Felder, richtige Typen, Serverzeit, Groessengrenze', async () => {
  const db = alice();
  const ref = doc(db, 'users/alice/patterns/p1');
  await assertFails(setDoc(ref, { ...patternDoc(), extra: 'x' }));
  const { deleted, ...ohneDeleted } = patternDoc();
  await assertFails(setDoc(ref, ohneDeleted));
  await assertFails(setDoc(ref, patternDoc({ rev: '1' })));
  await assertFails(setDoc(ref, patternDoc({ data: { grid: [] } })));
  await assertFails(setDoc(ref, patternDoc({ updatedAt: new Date('2020-01-01') })));
  await assertFails(setDoc(ref, patternDoc({ name: 'x'.repeat(201) })));
  await assertFails(setDoc(ref, patternDoc({ data: 'x'.repeat(900001) })));
  await assertSucceeds(setDoc(ref, patternDoc({ data: 'x'.repeat(900000) })));
});

test('Pattern-ID: nur Buchstaben, Ziffern, _ . - und hoechstens 100 Zeichen', async () => {
  const db = alice();
  await assertSucceeds(setDoc(doc(db, 'users/alice/patterns/1734520000000_ab12cd34e'), patternDoc()));
  await assertFails(setDoc(doc(db, 'users/alice/patterns/' + 'a'.repeat(101)), patternDoc()));
  await assertFails(setDoc(doc(db, 'users/alice/patterns/p%20x'), patternDoc()));
});

test('Grabstein: geloeschte Patterns tragen weder Name noch Inhalt', async () => {
  const db = alice();
  const ref = doc(db, 'users/alice/patterns/p1');
  await assertSucceeds(setDoc(ref, patternDoc()));
  await assertFails(setDoc(ref, patternDoc({ rev: 2, deleted: true })));
  await assertSucceeds(setDoc(ref, patternDoc({ rev: 2, deleted: true, name: '', data: '' })));
});

test('gleichzeitige Aenderung: von zwei Transaktionen auf derselben Revision gewinnt genau eine', async () => {
  const a = alice(), b = env.authenticatedContext('alice').firestore();
  await assertSucceeds(setDoc(doc(a, 'users/alice/patterns/p1'), patternDoc()));
  // Beide Geraete kennen rev 1 und wollen rev 2 schreiben; die App schreibt nur, wenn die gelesene Revision ihrer Basis entspricht
  const write = (db, name) => runTransaction(db, async tx => {
    const ref = doc(db, 'users/alice/patterns/p1');
    const snap = await tx.get(ref);
    if (snap.data().rev !== 1) return 'konflikt';
    tx.set(ref, patternDoc({ rev: 2, name }));
    return 'geschrieben';
  });
  // Die verlierende Seite liest entweder schon rev 2 (Konflikt in der App) oder scheitert an der Regel rev == alt + 1;
  // ueberschreiben kann sie nie
  const settled = await Promise.allSettled([write(a, 'Geraet A'), write(b, 'Geraet B')]);
  const outcome = settled.map(r => (r.status === 'fulfilled' ? r.value : r.reason.code));
  assert.equal(outcome.filter(o => o === 'geschrieben').length, 1, JSON.stringify(outcome));
  const loser = outcome.find(o => o !== 'geschrieben');
  assert.ok(['konflikt', 'permission-denied', 'aborted'].includes(loser), loser);
  const final = (await getDoc(doc(a, 'users/alice/patterns/p1'))).data();
  assert.equal(final.rev, 2);
  assert.equal(final.name, outcome[0] === 'geschrieben' ? 'Geraet A' : 'Geraet B');
});
