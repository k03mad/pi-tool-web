import assert from 'node:assert/strict';
import dns from 'node:dns/promises';
import {mkdir, writeFile} from 'node:fs/promises';
import {syncBuiltinESMExports} from 'node:module';
import path from 'node:path';
import {test, type TestContext} from 'node:test';

import {jina} from '../../app/engines/jina.ts';
import {hash} from '../../app/lib/storage.ts';
import type {Options} from '../../app/lib/types.ts';
import {options, respond, temporary} from '../helpers.ts';

const url = new URL('https://example.org/article');

const setup = async (t: TestContext, addresses: string[] = ['93.184.216.34']): Promise<Options> => {
  t.mock.property(process, 'env', {...process.env, JINA_API_KEY: ''});

  const lookup = t.mock.method(dns, 'lookup', () =>
    Promise.resolve(addresses.map(address => ({address, family: address.includes(':') ? 6 : 4}))),
  );

  syncBuiltinESMExports();

  t.after(() => {
    lookup.mock.restore();
    syncBuiltinESMExports();
  });

  return options(await temporary(t));
};

for (const input of [
  'https://user@example.org',
  'https://:password@example.org',
  'https://example.org/?token=test',
]) {
  test(`rejects credentials in ${input}`, async t => {
    const opts = await setup(t);

    respond(t);

    await assert.rejects(jina(new URL(input), opts), /credentials/u);
  });
}

for (const host of [
  'localhost',
  'service',
  'project.internal',
  'blocked.org',
  'docs.blocked.org.',
]) {
  test(`blocks forwarding to ${host}`, async t => {
    const opts = await setup(t);

    respond(t);

    opts.settings.jinaBlockedDomains = ['blocked.org'];

    await assert.rejects(jina(new URL(`https://${host}`), opts), /public URL/u);
  });
}

test('rejects page selection in Reader mode', async t => {
  const opts = await setup(t);

  respond(t);

  opts.args.pages = '1';

  await assert.rejects(jina(url, opts), /PDF pages/u);
});

test('requires at least one DNS result', async t => {
  const addresses: string[] = [];
  const opts = await setup(t, addresses);

  respond(t);

  await assert.rejects(jina(url, opts), /public address/u);
});

for (const ip of ['127.0.0.1', '::1', '2001:db8::1']) {
  test(`rejects a mixed DNS response containing ${ip}`, async t => {
    const addresses: string[] = [];
    const opts = await setup(t, addresses);
    respond(t);

    addresses.splice(0, addresses.length, '93.184.216.34', ip);
    await assert.rejects(jina(url, opts), /public address/u);
  });
}

test('reuses the session cache and explicitly refreshes both caches with authentication', async t => {
  const opts = await setup(t, ['2606:4700:4700::1111']);
  const page = {title: 'Title', text: 'Article'};

  const takeRequest = respond(
    t,
    Response.json({code: 200, data: {title: page.title, content: page.text}}),
    Response.json({code: 200, data: {content: 'Fresh'}}),
  );

  assert.deepEqual(await jina(url, opts), page);

  const request = takeRequest();

  assert.equal(request.url, `https://r.jina.ai/${url.href}`);
  assert.equal(request.headers.get('Authorization'), null);
  assert.equal(request.headers.get('DNT'), '1');
  assert.deepEqual(await jina(url, opts), {...page, cached: true});

  opts.args.refresh = true;
  process.env['JINA_API_KEY'] = 'test';

  const fresh = await jina(url, opts);

  assert.equal(fresh.text, 'Fresh');

  const refresh = takeRequest();

  assert.equal(refresh.headers.get('Authorization'), 'Bearer test');
  assert.equal(refresh.headers.get('X-No-Cache'), 'true');
});

test('does not cache live discussions or send a cancelled request', async t => {
  const opts = await setup(t);
  const issue = new URL('https://github.com/org/repo/issues/1');
  respond(t, Response.json({code: 200, data: {content: 'Issue'}}));
  await jina(issue, opts);

  opts.signal = AbortSignal.abort();

  await assert.rejects(jina(issue, opts), {name: 'AbortError'});
});

test('distinguishes malformed cache entries from disk failures', async t => {
  const opts = await setup(t);
  const file = path.join(opts.root, 'pages', `jina-${hash(url.href)}.json`);
  await mkdir(file, {recursive: true});

  respond(t, Response.json({code: 200, data: {content: 'Recovered'}}));

  await assert.rejects(jina(url, opts), {code: 'EISDIR'});

  await writeFile(
    path.join(opts.root, 'pages', `jina-${hash('https://example.org/new')}.json`),
    '{',
  );

  const result = await jina(new URL('https://example.org/new'), opts);

  assert.equal(result.text, 'Recovered');
});

test('explains how to set a missing Reader key', async t => {
  const opts = await setup(t);

  respond(t, new Response(null, {status: 401}));

  await assert.rejects(jina(url, opts), /Set JINA_API_KEY/u);
});

test('explains how to fix an invalid Reader key', async t => {
  const opts = await setup(t);

  respond(t, new Response(null, {status: 401}));

  process.env['JINA_API_KEY'] = 'invalid';

  await assert.rejects(jina(url, opts), /Check JINA_API_KEY/u);
});

test('preserves upstream server errors', async t => {
  const opts = await setup(t);

  respond(t, new Response(null, {status: 503}));

  await assert.rejects(jina(url, opts), {status: 503});
});

test('reports the Reader error message', async t => {
  const opts = await setup(t);

  respond(t, Response.json({code: 400, message: 'Bad URL'}));

  await assert.rejects(jina(url, opts), /Bad URL/u);
});

test('rejects a missing Reader payload', async t => {
  const opts = await setup(t);

  respond(t, Response.json({code: 200}));

  await assert.rejects(jina(url, opts), /no content/u);
});

test('rejects blank Reader content', async t => {
  const opts = await setup(t);

  respond(t, Response.json({code: 200, data: {content: '  '}}));

  await assert.rejects(jina(url, opts), /no content/u);
});
