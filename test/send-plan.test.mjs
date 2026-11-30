import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
import { mkdir } from 'node:fs/promises';
import { basename } from 'node:path';
import { pathToFileURL } from 'node:url';

const outDir = 'node_modules/.cache/pgp-plugin-tests';
async function load(entryPoint) {
  await mkdir(outDir, { recursive: true });
  const outfile = `${outDir}/${basename(entryPoint, '.ts')}.mjs`;
  await build({
    entryPoints: [entryPoint],
    bundle: true,
    outfile,
    format: 'esm',
    platform: 'node',
    logLevel: 'silent',
    external: ['openpgp', 'hash-wasm'],
    alias: { '@plugin-host': './test/stubs/plugin-host.mjs' },
  });
  return import(pathToFileURL(outfile).href);
}

const { planDeliveries } = await load('src/hooks/send-plan.ts');
const { wrapAsPgpMimeEncrypted, wrapAsPgpMimeSigned, wrapAsClearMessage } = await load('src/mime/builder.ts');

const keys = (...emails) => Object.fromEntries(emails.map((e) => [e, `KEY(${e})`]));
const headersOf = async (blob) => (await blob.text()).split('\r\n\r\n')[0];
const header = (headers, name) => headers.split('\r\n').find((l) => l.startsWith(`${name}: `))?.slice(name.length + 2);

test('a Bcc recipient without a key is never put in the To of another copy', () => {
  const plan = planDeliveries({
    to: ['alice@a.de'], cc: [], bcc: ['bob@b.de', 'carol@c.de'],
    encrypt: true, foundKeys: keys('alice@a.de'),
  });
  assert.deepEqual(plan.visiblePgp.to, ['alice@a.de']);
  assert.deepEqual(plan.visiblePgp.envelope, ['alice@a.de']);
  assert.equal(plan.visibleClear, null);
  assert.deepEqual(plan.bcc, [{ email: 'bob@b.de' }, { email: 'carol@c.de' }]);
});

test('Bcc recipients with a key get their own copy, encrypted to their key only', () => {
  const plan = planDeliveries({
    to: ['dave@d.de'], cc: [], bcc: ['bob@b.de', 'carol@c.de'],
    encrypt: true, foundKeys: keys('bob@b.de', 'carol@c.de'),
  });
  assert.equal(plan.visiblePgp, null);
  assert.deepEqual(plan.visibleClear.to, ['dave@d.de']);
  assert.deepEqual(plan.bcc, [
    { email: 'bob@b.de', key: 'KEY(bob@b.de)' },
    { email: 'carol@c.de', key: 'KEY(carol@c.de)' },
  ]);
});

test('the shared encrypted copy names only the keys of To and Cc recipients', () => {
  const plan = planDeliveries({
    to: ['alice@a.de'], cc: ['erin@e.de'], bcc: ['bob@b.de'],
    encrypt: true, foundKeys: keys('alice@a.de', 'erin@e.de', 'bob@b.de'),
  });
  assert.deepEqual(plan.visiblePgp.keys, ['KEY(alice@a.de)', 'KEY(erin@e.de)']);
  assert.deepEqual(plan.visiblePgp.to, ['alice@a.de']);
  assert.deepEqual(plan.visiblePgp.cc, ['erin@e.de']);
  assert.deepEqual(plan.bcc, [{ email: 'bob@b.de', key: 'KEY(bob@b.de)' }]);
});

test('a mixed To/Cc group moves its Cc to To, never its Bcc', () => {
  const plan = planDeliveries({
    to: ['alice@a.de'], cc: ['erin@e.de'], bcc: ['bob@b.de'],
    encrypt: true, foundKeys: keys('erin@e.de', 'bob@b.de'),
  });
  assert.deepEqual(plan.visiblePgp.to, ['erin@e.de']);
  assert.deepEqual(plan.visiblePgp.cc, []);
  assert.deepEqual(plan.visibleClear.to, ['alice@a.de']);
  assert.deepEqual(plan.visibleClear.cc, []);
});

test('only Bcc recipients: no shared copy at all', () => {
  const plan = planDeliveries({
    to: [], cc: [], bcc: ['bob@b.de', 'carol@c.de'],
    encrypt: true, foundKeys: keys('bob@b.de'),
  });
  assert.equal(plan.visiblePgp, null);
  assert.equal(plan.visibleClear, null);
  assert.equal(plan.bcc.length, 2);
});

test('without encryption, keys are ignored and To/Cc are kept as written', () => {
  const plan = planDeliveries({
    to: ['Alice <ALICE@a.de>'], cc: ['erin@e.de'], bcc: ['bob@b.de'],
    encrypt: false, foundKeys: keys('alice@a.de', 'bob@b.de'),
  });
  assert.equal(plan.visiblePgp, null);
  assert.deepEqual(plan.visibleClear.to, ['Alice <ALICE@a.de>']);
  assert.deepEqual(plan.visibleClear.envelope, ['alice@a.de', 'erin@e.de']);
  assert.deepEqual(plan.bcc, [{ email: 'bob@b.de' }]);
});

test('an address both in To and Bcc gets the To copy only', () => {
  const plan = planDeliveries({
    to: ['alice@a.de'], cc: [], bcc: ['Alice@a.de'],
    encrypt: true, foundKeys: keys('alice@a.de'),
  });
  assert.deepEqual(plan.bcc, []);
});

const from = { addr: 'me@m.de', name: 'Me' };

test('an empty To becomes undisclosed-recipients, for every kind of copy', async () => {
  for (const blob of [
    wrapAsPgpMimeEncrypted('ARMOR', { from, to: [], cc: [], subject: 's' }),
    wrapAsPgpMimeSigned('BODY', 'SIG', { from, to: [], cc: [], subject: 's' }),
    wrapAsClearMessage('Content-Type: text/plain\r\n\r\nhi', { from, to: [], cc: [], subject: 's' }),
  ]) {
    assert.equal(header(await headersOf(blob), 'To'), 'undisclosed-recipients:;');
  }
});

test('no Bcc header unless asked (only the copy kept in Sent)', async () => {
  const sent = await headersOf(wrapAsPgpMimeEncrypted('ARMOR', { from, to: ['a@a.de'], bcc: ['b@b.de'], subject: 's' }));
  assert.equal(header(sent, 'Bcc'), 'b@b.de');
  const wire = await headersOf(wrapAsPgpMimeEncrypted('ARMOR', { from, to: ['a@a.de'], subject: 's' }));
  assert.equal(header(wire, 'Bcc'), undefined);
});

test('recipients given as strings or objects are both written', async () => {
  const headers = await headersOf(wrapAsPgpMimeEncrypted('ARMOR', {
    from, to: ['a@a.de', { email: 'b@b.de', name: 'Bee' }], cc: ['c@c.de', { addr: 'd@d.de' }], subject: 's',
  }));
  assert.equal(header(headers, 'To'), 'a@a.de, "Bee" <b@b.de>');
  assert.equal(header(headers, 'Cc'), 'c@c.de, d@d.de');
});

test('a clear copy is the envelope headers followed by the MIME entity', async () => {
  const text = await wrapAsClearMessage('Content-Type: text/plain\r\n\r\nhello', {
    from, to: ['a@a.de'], subject: 's', messageId: '<x@m.de>', references: ['<r1@m.de>', '<r2@m.de>'],
  }).text();
  assert.match(text, /^From: "Me" <me@m\.de>\r\nTo: a@a\.de\r\n/);
  assert.match(text, /\r\nMessage-ID: <x@m\.de>\r\n/);
  assert.match(text, /\r\nReferences: <r1@m\.de> <r2@m\.de>\r\n/);
  assert.match(text, /\r\nMIME-Version: 1\.0\r\nContent-Type: text\/plain\r\n\r\nhello$/);
});
