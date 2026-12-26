import assert from 'node:assert/strict';
import {test} from 'node:test';

import {allowed, cooldown, events, hits, mcp, timedOut} from '../../app/search/api.ts';
import {query, respond} from '../helpers.ts';

const endpoint = 'https://example.org/mcp';

const failure = (status: number, retryAfter?: string): Error =>
  Object.assign(new Error('Unavailable'), {status, retryAfter});

test('honors Retry-After seconds and HTTP dates and never returns a negative delay', t => {
  t.mock.timers.enable({apis: ['Date'], now: Date.UTC(2026, 0, 1)});
  assert.equal(cooldown(failure(429, '12')), 12_000);
  assert.equal(cooldown(failure(429, 'Thu, 01 Jan 2026 00:01:30 GMT')), 90_000);
  assert.equal(cooldown(failure(429, 'Wed, 31 Dec 2025 23:59:00 GMT')), 0);
  assert.equal(cooldown(failure(429, 'bad')), 60_000);
  assert.equal(cooldown(failure(429)), 60_000);
});

test('distinguishes auth, timeouts and transient failures from non-retryable errors', () => {
  const cause = Object.assign(new Error('Connection'), {code: 'UND_ERR_CONNECT_TIMEOUT'});
  assert.ok(timedOut(new Error('Failed', {cause})));
  assert.ok(!timedOut(new Error('Failed', {cause: new Error('Other')})));
  assert.equal(cooldown(new DOMException('Deadline', 'TimeoutError')), 60_000);
  assert.equal(cooldown(failure(503)), 60_000);
  assert.equal(cooldown(failure(401)), 900_000);
  assert.equal(cooldown(failure(403)), 900_000);
  assert.equal(cooldown(failure(404)), 0);
  assert.equal(cooldown('bad query'), 0);
});

test('accepts JSON and SSE with CRLF, comments, empty frames and a final marker', () => {
  assert.deepEqual(events('{"ok":true}'), [{ok: true}]);

  assert.deepEqual(events(': comment\r\ndata: {"id":1}\r\ndata:\ndata:{"id":2}\ndata: [DONE]'), [
    {id: 1},
    {id: 2},
  ]);

  assert.throws(() => events('data: {'), SyntaxError);
});

test('sends an MCP tool call and joins only text content from its result', async t => {
  const content = [{type: 'text', text: 'first'}, {type: 'image'}, {type: 'text', text: 'second'}];
  const stream = `data: {}\ndata: ${JSON.stringify({result: {content}})}\n`;
  const takeRequest = respond(t, new Response(stream));
  assert.equal(await mcp(endpoint, 'search', {q: 'abc'}, t.signal), 'first\nsecond');
  const request = takeRequest();
  assert.equal(request.method, 'POST');
  assert.equal(request.redirect, 'error');

  assert.deepEqual(await request.json(), {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: {name: 'search', arguments: {q: 'abc'}},
  });
});

test('reports protocol errors, provider limits and empty MCP results', async t => {
  respond(
    t,
    Response.json({error: {message: 'Invalid call'}}),
    Response.json({result: {_meta: {'ai.exa/rateLimited': true}}}),
    Response.json({result: {isError: true, content: [{type: 'text', text: 'Rejected'}]}}),
    Response.json({}),
  );

  await assert.rejects(mcp(endpoint, 'search', {}, t.signal), /Invalid call/u);
  await assert.rejects(mcp(endpoint, 'search', {}, t.signal), {status: 429});
  await assert.rejects(mcp(endpoint, 'search', {}, t.signal), /Rejected/u);
  await assert.rejects(mcp(endpoint, 'search', {}, t.signal), /No results/u);
});

test('checks domain boundaries, credentials, exclusions and HTTP protocols', () => {
  for (const url of [
    undefined,
    'not a URL',
    'file:///tmp/x',
    'https://a@site.org',
    'https://:b@site.org',
  ]) {
    assert.ok(!allowed(url, [], []));
  }

  assert.ok(allowed('https://docs.site.org', ['SITE.org'], []));
  assert.ok(!allowed('https://notsite.org', ['site.org'], []));
  assert.ok(!allowed('https://docs.site.org', ['site.org'], ['docs.site.org']));
});

test('filters before limiting and formats snippets, dates and untitled links', () => {
  const result = hits(
    [
      {url: 'https://other.org'},
      {
        url: 'https://a.org',
        title: 'A',
        publishedDate: '2025-01-02T12:00Z',
        highlights: ['a   b', 'c'],
      },
      {url: 'https://a.org/2'},
      {url: 'https://a.org/3', published_date: '2024-12-01', content: 'Body'},
      {url: 'https://a.org/4', snippet: 'ignored'},
    ],
    query({include: ['a.org']}),
  );

  assert.equal(result.count, 3);

  assert.equal(
    result.text,
    '1. A (2025-01-02)\n   https://a.org\n   a b … c\n\n2. https://a.org/2\n   https://a.org/2\n\n3. https://a.org/3 (2024-12-01)\n   https://a.org/3\n   Body',
  );

  assert.throws(() => hits([], query()), /No matching results/u);
});
