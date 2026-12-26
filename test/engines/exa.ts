import assert from 'node:assert/strict';
import {test} from 'node:test';

import {exa} from '../../app/engines/exa.ts';
import {mcpText, query, respond} from '../helpers.ts';

const data = {results: [{url: 'https://example.org/', highlights: ['a', 'b']}]};

test('Exa uses the API key and a UTC publication cutoff when available', async t => {
  t.mock.property(process, 'env', {EXA_API_KEY: 'test'});
  t.mock.timers.enable({apis: ['Date'], now: Date.UTC(2026, 0, 8)});
  const takeRequest = respond(t, Response.json(data));

  const result = await exa(
    query({include: ['example.org'], exclude: ['old.org'], recency: 'week'}),
  );

  assert.match(result.text, /a … b/u);

  const request = takeRequest();

  assert.equal(request.headers.get('x-api-key'), 'test');

  assert.deepEqual(await request.json(), {
    query: 'example',
    type: 'auto',
    numResults: 3,
    includeDomains: ['example.org'],
    excludeDomains: ['old.org'],
    startPublishedDate: '2026-01-01T00:00:00.000Z',
    contents: {highlights: true},
  });
});

test('advanced keyless search falls back to domain-filtered sections on unsupported calls', async t => {
  t.mock.property(process, 'env', {});
  const sections = 'Title: A\nURL: https://example.org/a\nTitle: B\nURL: https://other.org/b';

  const takeRequest = respond(
    t,
    mcpText(JSON.stringify(data)),
    Response.json({error: {message: 'Unsupported'}}),
    mcpText(sections),
  );

  const first = await exa(query());

  assert.equal(first.count, 1);
  assert.match(takeRequest().url, /web_search_advanced_exa/u);

  const second = await exa(
    query({include: ['example.org'], exclude: ['other.org'], recency: 'day', signal: t.signal}),
  );

  assert.equal(second.text.trim(), 'Title: A\nURL: https://example.org/a');
  assert.match(takeRequest().url, /web_search_advanced_exa/u);

  const body = await takeRequest().json();

  assert.equal(body.params.name, 'web_search_exa');
  assert.equal(body.params.arguments.query, 'example site:example.org -site:other.org past day');
});

test('accepts plain links without domain restrictions', async t => {
  t.mock.property(process, 'env', {});
  const unsupported = new Error('Unsupported');

  respond(t, unsupported, mcpText('URL: https://example.org/'));

  assert.deepEqual(await exa(query()), {text: 'URL: https://example.org/', count: 1});
});

test('requires a source URL when excluding domains', async t => {
  t.mock.property(process, 'env', {});
  const unsupported = new Error('Unsupported');

  respond(t, unsupported, mcpText('plain'));

  await assert.rejects(exa(query({exclude: ['other.org']})), /No matching results/u);
});

test('rejects sources outside the included domains', async t => {
  t.mock.property(process, 'env', {});
  const unsupported = new Error('Unsupported');

  respond(t, unsupported, mcpText('Title: A\nURL: https://other.org'));

  await assert.rejects(exa(query({include: ['example.org']})), /No matching results/u);
});

test('does not retry quota failures through the other tool', async t => {
  t.mock.property(process, 'env', {});

  respond(t, new Response(null, {status: 429, headers: {'Retry-After': '0'}}));

  await assert.rejects(exa(query()), {status: 429});
});

test('does not retry a transient failure through the other tool', async t => {
  t.mock.property(process, 'env', {});

  respond(t, new Response(null, {status: 503}));

  await assert.rejects(exa(query()), {status: 503});
});
