import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: ['src/mime/builder.ts'],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'browser',
  logLevel: 'silent',
  // builder.ts only needs generateUUID; the host-dependent imports of util.ts are stubbed.
  plugins: [{
    name: 'stub-util',
    setup(b) {
      b.onResolve({ filter: /util\.ts$/ }, () => ({ path: 'util', namespace: 'stub' }));
      b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
        contents: 'export const generateUUID = () => crypto.randomUUID();',
      }));
    },
  }],
});
const source = Buffer.from(outputFiles[0].contents).toString('base64');
const { buildMimeMessage } = await import(`data:text/javascript;base64,${source}`);

const parsed = await build({
  entryPoints: ['src/mime/parse.ts'],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'browser',
  logLevel: 'silent',
});
const { parseMime } = await import(`data:text/javascript;base64,${Buffer.from(parsed.outputFiles[0].contents).toString('base64')}`);

test('bodies are sent as quoted-printable and decode unchanged', () => {
  const textBody = 'bonjour\nà tous = 100 %  \t\nFrom here\n' + 'x'.repeat(75) + 'From there 🙂';
  const htmlBody = `<p>${'é'.repeat(3000)}</p>`;
  for (const withHeaders of [true, false]) {
    const bytes = buildMimeMessage({
      from: { addr: 'a@example.org' },
      to: ['b@example.org'],
      subject: 'test',
      textBody,
      htmlBody,
    }, withHeaders);
    const raw = new TextDecoder().decode(bytes);
    const lines = raw.split('\r\n');

    assert.match(raw, /^[\x00-\x7f]*$/);
    assert.match(raw, /Content-Transfer-Encoding: quoted-printable/);
    assert.ok(lines.every((line) => line.length <= 998));
    assert.ok(lines.every((line) => !line.startsWith('From ') && !/[ \t]$/.test(line.replace(/^[\w-]+:.*$/, ''))));

    const result = parseMime(bytes);
    // mimetext leaves a blank line before the next boundary, with or without encoding.
    const trim = (value) => value.replace(/\r\n$/, "");
    assert.equal(trim(result.text), textBody.replaceAll('\n', '\r\n'));
    assert.equal(trim(result.html), htmlBody);
  }
});
