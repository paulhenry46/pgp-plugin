import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';

async function loadMimeParse() {
  const { outputFiles } = await build({
    entryPoints: ['src/mime/parse.ts'],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    logLevel: 'silent',
  });
  const source = Buffer.from(outputFiles[0].contents).toString('base64');
  return import(`data:text/javascript;base64,${source}`);
}

const { parseMime } = await loadMimeParse();

function toBytes(mime) {
  return new TextEncoder().encode(mime.replace(/\n/g, '\r\n'));
}

function decodeDataUrl(dataUrl) {
  const [, b64] = dataUrl.split(',');
  return Buffer.from(b64, 'base64').toString('utf8');
}

test('inline notes.txt after HTML body is listed as attachment instead of disappearing', () => {
  const mime = [
    'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="mix"',
    '',
    '--mix',
    'Content-Type: text/html; charset=utf-8',
    '',
    '<p>Hello body</p>',
    '--mix',
    'Content-Type: text/plain; charset=utf-8; name="notes.txt"',
    'Content-Disposition: inline; filename="notes.txt"',
    '',
    'Secret notes',
    '--mix--',
  ].join('\n');

  const res = parseMime(toBytes(mime));
  assert.equal(res.html, '<p>Hello body</p>');
  assert.equal(res.text, '');
  assert.equal(res.attachments.length, 1);
  assert.equal(res.attachments[0].name, 'notes.txt');
  assert.equal(decodeDataUrl(res.attachments[0].dataUrl), 'Secret notes');
});

test('inline page.html after HTML body does not overwrite message body', () => {
  const mime = [
    'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="mix"',
    '',
    '--mix',
    'Content-Type: text/html; charset=utf-8',
    '',
    '<p>Main message</p>',
    '--mix',
    'Content-Type: text/html; charset=utf-8',
    'Content-Disposition: inline; filename="page.html"',
    '',
    '<h1>Attached page</h1>',
    '--mix--',
  ].join('\n');

  const res = parseMime(toBytes(mime));
  assert.equal(res.html, '<p>Main message</p>');
  assert.equal(res.attachments.length, 1);
  assert.equal(res.attachments[0].name, 'page.html');
  assert.equal(decodeDataUrl(res.attachments[0].dataUrl), '<h1>Attached page</h1>');
});

test('named text part with no Content-Disposition after multipart/alternative is attachment', () => {
  const mime = [
    'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="outer"',
    '',
    '--outer',
    'Content-Type: multipart/alternative; boundary="alt"',
    '',
    '--alt',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'Plain fallback',
    '--alt',
    'Content-Type: text/html; charset=utf-8',
    '',
    '<p>Rich body</p>',
    '--alt--',
    '--outer',
    'Content-Type: text/plain; charset=utf-8; name="notes.txt"',
    '',
    'Notes without disposition',
    '--outer--',
  ].join('\n');

  const res = parseMime(toBytes(mime));
  assert.equal(res.text, 'Plain fallback');
  assert.equal(res.html, '<p>Rich body</p>');
  assert.equal(res.attachments.length, 1);
  assert.equal(res.attachments[0].name, 'notes.txt');
  assert.equal(decodeDataUrl(res.attachments[0].dataUrl), 'Notes without disposition');
});

test('multipart/related keeps first HTML part as body', () => {
  const mime = [
    'MIME-Version: 1.0',
    'Content-Type: multipart/related; boundary="rel"',
    '',
    '--rel',
    'Content-Type: text/html; charset=utf-8',
    'Content-Disposition: inline; filename="index.html"',
    '',
    '<img src="cid:logo">',
    '--rel',
    'Content-Type: image/png; name="logo.png"',
    'Content-Disposition: inline; filename="logo.png"',
    'Content-Transfer-Encoding: base64',
    '',
    'iVBORw0KGgo=',
    '--rel--',
  ].join('\n');

  const res = parseMime(toBytes(mime));
  assert.equal(res.html, '<img src="cid:logo">');
  assert.equal(res.attachments.length, 1);
  assert.equal(res.attachments[0].name, 'logo.png');
});

test('RFC 2047 encoded name parameter is decoded without RFC 2231 corruption', () => {
  const mime = [
    'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="mix"',
    '',
    '--mix',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'Body',
    '--mix',
    'Content-Type: text/plain; name="=?UTF-8?Q?r=C3=A9sum=C3=A9.txt?="',
    'Content-Disposition: inline',
    '',
    'CV',
    '--mix--',
  ].join('\n');

  const res = parseMime(toBytes(mime));
  assert.equal(res.attachments.length, 1);
  assert.equal(res.attachments[0].name, 'résumé.txt');
});

test('explicit Content-Disposition: attachment at index 0 stays an attachment', () => {
  const mime = [
    'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="mix"',
    '',
    '--mix',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Disposition: attachment; filename="readme.txt"',
    '',
    'Read me',
    '--mix--',
  ].join('\n');

  const res = parseMime(toBytes(mime));
  assert.equal(res.text, '');
  assert.equal(res.attachments.length, 1);
  assert.equal(res.attachments[0].name, 'readme.txt');
});