import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {syncBuiltinESMExports} from 'node:module';
import {PassThrough} from 'node:stream';
import {test} from 'node:test';
import threads from 'node:worker_threads';

import {Readability} from '@mozilla/readability';
import {getDocumentProxy} from 'unpdf';

import {fetchPage} from '../../app/fetch/page.ts';
import {options, respond, temporary} from '../helpers.ts';

const url = 'https://example.org/article';

const html = (source: string): Response =>
  new Response(source, {headers: {'Content-Type': 'text/html'}});

test('rejects file URLs', async t => {
  const opts = options(await temporary(t));

  respond(t);

  await assert.rejects(fetchPage('file:///tmp/file', opts), /HTTP/u);
});

test('restricts clone mode to GitHub', async t => {
  const opts = options(await temporary(t));
  respond(t);

  opts.args.mode = 'clone';

  await assert.rejects(fetchPage(url, opts), /Clone mode/u);
});

test('applies public URL checks in Jina mode', async t => {
  const opts = options(await temporary(t));
  respond(t);

  opts.args.mode = 'jina';

  await assert.rejects(fetchPage('https://localhost/', opts), /public URL/u);
});

test('bypasses GitHub processing for raw responses', async t => {
  const opts = options(await temporary(t));
  const repo = 'https://github.com/org/repo';

  respond(
    t,
    new Response('<html>raw</html>', {status: 404, headers: {'Content-Type': 'text/html'}}),
  );

  opts.args.mode = 'raw';

  const raw = await fetchPage(repo, opts);

  assert.equal(raw.text, '<html>raw</html>');
  assert.equal(raw.note, 'HTTP 404');
});

test('decodes the declared charset after stripping the fragment', async t => {
  const opts = options(await temporary(t));

  const takeRequest = respond(
    t,
    new Response(Buffer.from('# Café', 'latin1'), {
      headers: {'Content-Type': 'text/plain; charset=windows-1252'},
    }),
  );

  const first = await fetchPage(`${url}#part`, opts);

  assert.equal(first.title, 'Café');
  assert.equal(takeRequest().url, url);
});

test('strips inline images with an unsupported charset', async t => {
  const opts = options(await temporary(t));
  const image = `data:image/png;base64,${'a'.repeat(250)}`;

  respond(
    t,
    new Response(`![test](${image})`, {
      headers: {'Content-Type': 'text/plain; charset=unsupported'},
    }),
  );

  const nextPage = await fetchPage(`${url}/2`, opts);

  assert.equal(nextPage.text, '![test](data:(omitted))');
});

test('keeps inline images in raw mode', async t => {
  const opts = options(await temporary(t));
  const image = `data:image/png;base64,${'a'.repeat(250)}`;
  respond(t, new Response(image));
  opts.args.mode = 'raw';

  const raw = await fetchPage(url, opts);

  assert.equal(raw.text, image);
});

test('preserves navigation with resolved links in full mode', async t => {
  const opts = options(await temporary(t));
  opts.args.mode = 'full';

  respond(
    t,
    html(
      '<html><head><title> Full </title><base href="/docs/"></head><body><nav>Menu</nav><a href="intro">Start</a><script>hidden</script><style>hidden</style></body></html>',
    ),
  );

  const first = await fetchPage(url, opts);

  assert.equal(first.title, 'Full');
  assert.match(first.text, /Menu/u);
  assert.match(first.text, /https:\/\/example.org\/docs\/intro/u);
  assert.doesNotMatch(first.text, /hidden/u);
  assert.match(first.note ?? '', /JavaScript/u);
});

test('recovers from an invalid base URL', async t => {
  const opts = options(await temporary(t));
  opts.args.mode = 'full';

  respond(
    t,
    html(
      '<html><head><base href="http://["></head><body><a href="//[">Broken</a><a href="/ok">OK</a></body></html>',
    ),
  );

  const invalid = await fetchPage(`${url}/invalid`, opts);

  assert.ok(invalid.text.includes('[Broken](//[)'));
  assert.ok(invalid.text.includes('https://example.org/ok'));
});

test('rejects a script-only page', async t => {
  const opts = options(await temporary(t));
  opts.args.mode = 'full';

  respond(t, html('<html><body><script>app()</script></body></html>'));

  await assert.rejects(fetchPage(`${url}/empty`, opts), /No readable content/u);
});

test('prefers the article over navigation', async t => {
  const opts = options(await temporary(t));

  const paragraph =
    '<p>This option defines the time, in seconds, before the client closes a connection.</p>';

  respond(
    t,
    html(
      `<html><head><title>Guide</title></head><body><nav>Skip menu</nav><article>${paragraph.repeat(12)}</article></body></html>`,
    ),
  );

  const article = await fetchPage(url, opts);

  assert.doesNotMatch(article.text, /Skip menu/u);
  assert.match(article.text, /client closes/u);
});

for (const n of [3, 8]) {
  test(`recovers documentation with ${n} paragraphs`, async t => {
    const opts = options(await temporary(t));

    const paragraph =
      '<p>This option defines the time, in seconds, before the client closes a connection.</p>';

    const list = Array.from(
      {length: 50},
      (_, i) => `<li><a href="/reference/${i}">API reference chapter number ${i}</a></li>`,
    ).join('');

    const docs = `<html><head><title>Test</title></head><body><main><section><h2>Introduction</h2>${paragraph.repeat(n)}</section><section><h2>Settings</h2><ul>${list}</ul></section></main></body></html>`;

    respond(t, html(docs));

    const result = await fetchPage(`${url}/${n}`, opts);

    assert.match(result.text, /API reference chapter number 49/u);
  });
}

test('keeps a short readable page', async t => {
  const opts = options(await temporary(t));
  respond(t, html('<html><body><p>Short page</p></body></html>'));

  const short = await fetchPage(`${url}/short`, opts);

  assert.equal(short.text, 'Short page');
});

test('falls back to the original page if extraction fails and stops an unresponsive worker', async t => {
  const opts = options(await temporary(t));
  opts.signal = t.signal;

  respond(
    t,
    html('<html><body><p>Fallback</p></body></html>'),
    html('<html><body>Retry</body></html>'),
  );

  t.mock.method(Readability.prototype, 'parse', () => {
    throw new Error('Invalid document');
  });

  const launched = Promise.withResolvers<boolean>();
  let unavailable = false;
  const stop = t.mock.fn();

  class SlowWorker extends PassThrough {
    public stdout = new PassThrough();
    public stderr = new PassThrough();
    public constructor() {
      super();

      if (unavailable) {
        throw new Error('Worker unavailable');
      }

      launched.resolve(true);
    }
    public terminate(): Promise<number> {
      stop();
      this.emit('exit', 1);
      return Promise.resolve(1);
    }
  }

  const original = t.mock.property(
    threads,
    'Worker',
    SlowWorker as unknown as typeof threads.Worker,
  );

  syncBuiltinESMExports();

  t.after(() => {
    original.mock.restore();
    syncBuiltinESMExports();
  });

  t.mock.timers.enable({apis: ['setTimeout']});
  const pending = fetchPage(url, opts);
  await launched.promise;
  t.mock.timers.tick(10_000);

  const result = await pending;

  assert.equal(result.text, 'Fallback');
  assert.equal(stop.mock.callCount(), 1);

  unavailable = true;

  const retry = await fetchPage(`${url}/retry`, opts);

  assert.equal(retry.text, 'Retry');
});

test('decodes an HTML meta charset and uses the original body when there is no article', async t => {
  const opts = options(await temporary(t));
  t.mock.method(Readability.prototype, 'parse', () => null);
  const source = '<html><meta charset="windows-1252"><p>Café</p></html>';
  respond(t, new Response(Buffer.from(source, 'latin1'), {headers: {'Content-Type': 'text/html'}}));

  const page = await fetchPage(url, opts);

  assert.match(page.text, /Café/u);
});

test('saves an image without embedding it', async t => {
  const opts = options(await temporary(t));
  respond(t, new Response('png', {headers: {'Content-Type': 'image/png'}}));

  const image = await fetchPage(url, opts);

  assert.equal(image.title, 'image/png · 1 KiB');
  assert.equal(image.text, '');
  assert.match(image.note ?? '', /use read/u);
  assert.ok(image.file);
  assert.equal(await readFile(image.file, 'utf8'), 'png');
});

test('reports the path to a downloaded archive', async t => {
  const opts = options(await temporary(t));
  respond(t, new Response('zip', {headers: {'Content-Type': 'application/zip'}}));

  const archive = await fetchPage(`${url}/zip`, opts);

  assert.equal(archive.note, `Saved to ${archive.file}`);
});

// small PDF with two text pages and a blank page, generated entirely offline
const document = (): Buffer<ArrayBuffer> => {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 3 /Kids [3 0 R 4 0 R 5 0 R] /MediaBox [0 0 300 300] /Resources << /Font << /F1 6 0 R >> >> >>',
    ...[7, 8, 9].map(n => `<< /Type /Page /Parent 2 0 R /Contents ${n} 0 R >>`),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ...[
      'BT /F1 12 Tf 10 200 Td (First) Tj 0 -18 Td (Line) Tj ET',
      'BT /F1 12 Tf 10 200 Td (Second) Tj ET',
      ' ',
    ].map(content => `<< /Length ${content.length} >>\nstream\n${content}\nendstream`),
    '<< /Title (Guide) >>',
  ];

  let pdf = '%PDF-1.4\n';
  const offsets = ['0000000000 65535 f '];

  for (const [i, object] of objects.entries()) {
    offsets.push(`${String(pdf.length).padStart(10, '0')} 00000 n `);
    pdf += `${i + 1} 0 obj\n${object}\nendobj\n`;
  }

  const offset = pdf.length;
  pdf += `xref\n0 ${offsets.length}\n${offsets.join('\n')}\ntrailer\n<< /Size ${offsets.length} /Root 1 0 R /Info 10 0 R >>\nstartxref\n${offset}\n%%EOF`;
  return Buffer.from(pdf);
};

test('extracts PDF pages in document order', async t => {
  const opts = options(await temporary(t));
  respond(t, new Response(document(), {headers: {'Content-Type': 'application/pdf'}}));
  opts.signal = t.signal;

  const all = await fetchPage(url, opts);

  assert.equal(all.pages, '3/3 pages');
  assert.equal(all.title, 'Guide');
  assert.match(all.text, /First\nLine/u);
});

test('deduplicates overlapping page selections', async t => {
  const opts = options(await temporary(t));
  respond(t, new Response(document(), {headers: {'Content-Type': 'application/pdf'}}));
  opts.signal = t.signal;
  opts.args.pages = '2, 1-2';

  const selection = await fetchPage(url, opts);

  assert.equal(selection.pages, '2/3 pages');
  assert.ok(selection.text.indexOf('First') < selection.text.indexOf('Second'));
});

test('flags a page without a text layer', async t => {
  const opts = options(await temporary(t));
  respond(t, new Response(document(), {headers: {'Content-Type': 'application/pdf'}}));
  opts.signal = t.signal;
  opts.args.pages = '3';

  const blank = await fetchPage(url, opts);

  assert.match(blank.text, /No text layer/u);
});

for (const pages of ['a', '0', '3-1', '4']) {
  test(`rejects invalid PDF selection ${pages}`, async t => {
    const opts = options(await temporary(t));
    respond(t, new Response(document(), {headers: {'Content-Type': 'application/pdf'}}));
    opts.signal = t.signal;

    opts.args.pages = pages;
    await assert.rejects(fetchPage(url, opts), /page.*Original PDF/u);
  });
}

test('text extraction survives metadata failures', async t => {
  const opts = options(await temporary(t));
  const pdf = await getDocumentProxy(new Uint8Array(document()), {verbosity: 0});

  t.mock.method(Object.getPrototypeOf(pdf), 'getMetadata', () =>
    Promise.reject(new Error('Bad metadata')),
  );

  await pdf.loadingTask.destroy();
  respond(t, new Response(document(), {headers: {'Content-Type': 'application/pdf'}}));

  const page = await fetchPage(url, opts);

  assert.equal(page.title, '');
  assert.match(page.text, /First/u);
});
