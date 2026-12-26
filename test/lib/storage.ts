import assert from 'node:assert/strict';
import {mkdir, readdir, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {test} from 'node:test';

import type {ExtensionContext} from '@earendil-works/pi-coding-agent';

import {cacheableURL, download, hash, request, save, sessionDir} from '../../app/lib/storage.ts';
import {options, respond, temporary} from '../helpers.ts';

const url = new URL('https://example.org/article');

const ctx = (id: string): ExtensionContext =>
  ({sessionManager: {getSessionId: () => id}}) as ExtensionContext;

test('uses a safe session ID as the directory name', t => {
  const env = {...process.env};
  delete env['PI_SESSION_TEMP'];
  t.mock.property(process, 'env', env);

  assert.equal(sessionDir(ctx('abc-123')), path.join(tmpdir(), 'abc-123', 'tool-web'));
});

test('keeps an unsafe session ID inside the fallback directory', t => {
  const env = {...process.env};
  delete env['PI_SESSION_TEMP'];
  t.mock.property(process, 'env', env);

  assert.equal(sessionDir(ctx('../escape')), path.join(tmpdir(), hash('../escape'), 'tool-web'));
});

test('uses the configured temp directory', t => {
  const env = {...process.env};
  delete env['PI_SESSION_TEMP'];
  t.mock.property(process, 'env', env);

  env['PI_SESSION_TEMP'] = path.join(tmpdir(), 'custom');

  assert.equal(sessionDir(ctx('abc')), path.join(env['PI_SESSION_TEMP'], 'tool-web'));
});

test('failed writes leave no partial files and preserve previous content', async t => {
  const root = await temporary(t);
  const file = path.join(root, 'result');

  await save(file, 'original', t.signal);

  await assert.rejects(save(file, 'replacement', AbortSignal.abort()), {name: 'AbortError'});
  assert.equal(await readFile(file, 'utf8'), 'original');

  const dir = path.join(root, 'dir');

  await mkdir(dir);

  await assert.rejects(save(dir, 'not a directory', t.signal));

  const files = await readdir(root);

  assert.deepEqual(files.toSorted(), ['dir', 'result']);
});

for (const host of ['foo.localhost', '127.0.0.2', '[::1]', '[::ffff:7f00:1]', '0.0.0.0']) {
  test(`excludes ${host} from the cache`, () => {
    assert.ok(!cacheableURL(new URL(`http://${host}/`)));
  });
}

test('never caches GitHub issues', () => {
  assert.ok(!cacheableURL(new URL('https://github.com/org/repo/issues/12')));
});

test('never caches pull requests', () => {
  assert.ok(!cacheableURL(new URL('https://www.github.com/org/repo/pull/42')));
});

test('caches GitHub file URLs', () => {
  assert.ok(cacheableURL(new URL('https://github.com/org/repo/blob/main/file')));
});

test('caches ordinary public URLs', () => {
  assert.ok(cacheableURL(url));
});

test('reports the HTTP status with Retry-After', async t => {
  const response = new Response('Later', {status: 429, headers: {'Retry-After': '20'}});

  respond(t, response);

  await assert.rejects(request(url.href, {}, t.signal), {status: 429, retryAfter: '20'});
  assert.ok(response.bodyUsed);
});

test('accepts an empty success response', async t => {
  respond(t, new Response(null, {status: 204}));

  assert.equal(await request(url.href, {}, undefined, 5), '');
});

test('rejects an excessive Content-Length before reading', async t => {
  const large = new Response('short', {headers: {'Content-Length': '10485761'}});

  respond(t, large);

  await assert.rejects(request(url.href, {}, t.signal), /exceeds 10 MiB/u);
  assert.ok(large.bodyUsed);
});

test('limits streamed responses without a declared length', async t => {
  const streamed = new Response(new Uint8Array(10 * 1024 * 1024 + 1));

  respond(t, streamed);

  await assert.rejects(request(url.href, {}, t.signal), /exceeds 10 MiB/u);
});

test('reuses cached text and invalidates it when a refresh returns no-store', async t => {
  const opts = options(await temporary(t));

  respond(
    t,
    new Response('first'),
    new Response('private', {headers: {'Cache-Control': 'private, NO-STORE'}}),
    new Response('third'),
  );

  const first = await download(url, opts);

  assert.equal(first.cached, false);

  const second = await download(url, opts);

  assert.ok(second.cached);
  assert.equal(second.data.toString(), 'first');

  const fresh = await download(url, {...opts, args: {...opts.args, refresh: true}});

  assert.equal(fresh.file, undefined);
  assert.equal(fresh.data.toString(), 'private');

  const third = await download(url, opts);

  assert.equal(third.data.toString(), 'third');
});

for (const invalid of ['{', JSON.stringify({kind: 'text', name: '../secret'})]) {
  test(`repairs invalid metadata ${invalid}`, async t => {
    const opts = options(await temporary(t));
    const meta = path.join(opts.root, 'pages', `${hash(`clean:${url.href}`)}.json`);
    respond(t, new Response('replacement'));
    await save(path.join(opts.root, 'secret'), 'private contents', t.signal);

    await save(meta, invalid, t.signal);
    const result = await download(url, opts);
    assert.equal(result.cached, false);
    assert.equal(result.data.toString(), 'replacement');
  });
}

test('surfaces filesystem errors when reading metadata', async t => {
  const opts = options(await temporary(t));
  const meta = path.join(opts.root, 'pages', `${hash(`clean:${url.href}`)}.json`);
  respond(t);
  await mkdir(meta, {recursive: true});

  await assert.rejects(download(url, opts), {code: 'EISDIR'});
});

test('caches PDFs recognized by their final URL', async t => {
  const opts = options(await temporary(t));
  const pdf = new Response('pdf', {headers: {'Content-Type': 'application/octet-stream'}});
  Object.defineProperty(pdf, 'url', {value: 'https://example.org/document.pdf'});
  respond(t, pdf);

  const file = await download(url, {...opts, signal: t.signal});

  assert.equal(file.kind, 'pdf');
  assert.ok(file.file?.endsWith('.pdf'));

  const cached = await download(url, opts);

  assert.ok(cached.cached);
  assert.equal(cached.file, file.file);
  assert.equal(cached.data.toString(), 'pdf');
});

test('saves opaque downloads as binary files', async t => {
  const opts = options(await temporary(t));
  respond(t, new Response('binary', {headers: {'Content-Type': 'application/octet-stream'}}));

  const binary = await download(new URL('https://example.org/data.zip'), opts);

  assert.equal(binary.kind, 'binary');
  assert.ok(binary.file?.endsWith('.bin'));
});

test('detects a PDF by MIME type even with parameters and no file extension', async t => {
  const opts = options(await temporary(t));
  respond(t, new Response('pdf', {headers: {'Content-Type': 'Application/PDF ; version=1.7'}}));

  const result = await download(url, opts);

  assert.equal(result.kind, 'pdf');
  assert.ok(result.file?.endsWith('.pdf'));
});

test('treats a response without a content type as text', async t => {
  const opts = options(await temporary(t));
  respond(t, new Response(Buffer.from('no header')));

  const result = await download(url, opts);

  assert.equal(result.kind, 'text');
  assert.equal(result.type, '');
  assert.equal(result.data.toString(), 'no header');
});

test('rejects HTTP errors in full mode', async t => {
  const opts = options(await temporary(t));
  respond(t, new Response('not found', {status: 404}));

  opts.args.mode = 'full';

  await assert.rejects(download(url, opts), /HTTP 404/u);
});

test('preserves HTTP error content in raw mode', async t => {
  const opts = options(await temporary(t));
  respond(t, new Response('not found', {status: 404}));
  opts.args.mode = 'raw';

  const raw = await download(url, opts);

  assert.equal(raw.httpError, 'HTTP 404');
  assert.equal(raw.data.toString(), 'not found');
  assert.equal(raw.file, undefined);
});

test('rejects a challenge even in raw mode', async t => {
  const opts = options(await temporary(t));
  respond(t, new Response('blocked', {headers: {'cf-mitigated': 'challenge'}}));

  opts.args.mode = 'raw';

  await assert.rejects(download(url, opts), /Cloudflare challenge/u);
});

test('aborts stalled downloads at the text and file deadlines', async t => {
  const opts = options(await temporary(t));
  opts.args.refresh = true;
  t.mock.timers.enable({apis: ['setTimeout']});

  t.mock.method(
    globalThis,
    'fetch',
    (_url: URL, {signal}: {signal: AbortSignal}) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), {once: true});
      }),
  );

  const page = download(url, opts);
  const pdf = download(new URL('https://example.org/document.pdf'), opts);
  t.mock.timers.tick(30_000);

  await assert.rejects(page, /Download timed out/u);

  t.mock.timers.tick(30_000);

  await assert.rejects(pdf, /Download timed out/u);
});
