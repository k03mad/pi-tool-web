import assert from 'node:assert/strict';
import {test} from 'node:test';

import {allowed, cooldown, events, hits, mcp, timedOut} from '../../app/search/api.ts';
import {query, respond} from '../helpers.ts';

const endpoint = 'https://example.org/mcp';

const failure = (status: number, retryAfter?: string): Error =>
  Object.assign(new Error('Unavailable'), {status, retryAfter});

test('converts Retry-After seconds to milliseconds', () => {
  assert.equal(cooldown(failure(429, '12')), 12_000);
});

test('computes the remaining delay for an HTTP date', t => {
  t.mock.timers.enable({apis: ['Date'], now: Date.UTC(2026, 0, 1)});

  assert.equal(cooldown(failure(429, 'Thu, 01 Jan 2026 00:01:30 GMT')), 90_000);
});

test('clamps past dates to zero', t => {
  t.mock.timers.enable({apis: ['Date'], now: Date.UTC(2026, 0, 1)});

  assert.equal(cooldown(failure(429, 'Wed, 31 Dec 2025 23:59:00 GMT')), 0);
});

test('uses the default delay for malformed Retry-After', () => {
  assert.equal(cooldown(failure(429, 'bad')), 60_000);
});

test('uses the default delay for missing Retry-After', () => {
  assert.equal(cooldown(failure(429)), 60_000);
});

test('recognizes connection timeouts inside a cause', () => {
  const cause = Object.assign(new Error('Connection'), {code: 'UND_ERR_CONNECT_TIMEOUT'});

  assert.ok(timedOut(new Error('Failed', {cause})));
  assert.ok(!timedOut(new Error('Failed', {cause: new Error('Other')})));
});

test('retries transient errors after one minute', () => {
  assert.equal(cooldown(new DOMException('Deadline', 'TimeoutError')), 60_000);
  assert.equal(cooldown(failure(503)), 60_000);
});

test('waits fifteen minutes after authorization failures', () => {
  assert.equal(cooldown(failure(401)), 900_000);
  assert.equal(cooldown(failure(403)), 900_000);
});

test('does not delay retries for bad queries', () => {
  assert.equal(cooldown(failure(404)), 0);
  assert.equal(cooldown('bad query'), 0);
});

test('accepts a plain JSON response', () => {
  assert.deepEqual(events('{"ok":true}'), [{ok: true}]);
});

test('reads SSE frames through the final marker', () => {
  assert.deepEqual(events(': comment\r\ndata: {"id":1}\r\ndata:\ndata:{"id":2}\ndata: [DONE]'), [
    {id: 1},
    {id: 2},
  ]);
});

test('rejects a malformed SSE payload', () => {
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

test('exposes MCP protocol errors', async t => {
  respond(t, Response.json({error: {message: 'Invalid call'}}));

  await assert.rejects(mcp(endpoint, 'search', {}, t.signal), /Invalid call/u);
});

test('maps MCP rate limits to HTTP 429', async t => {
  respond(t, Response.json({result: {_meta: {'ai.exa/rateLimited': true}}}));

  await assert.rejects(mcp(endpoint, 'search', {}, t.signal), {status: 429});
});

test('propagates tool failures', async t => {
  respond(t, Response.json({result: {isError: true, content: [{type: 'text', text: 'Rejected'}]}}));

  await assert.rejects(mcp(endpoint, 'search', {}, t.signal), /Rejected/u);
});

test('rejects missing MCP results', async t => {
  respond(t, Response.json({}));

  await assert.rejects(mcp(endpoint, 'search', {}, t.signal), /No results/u);
});

for (const url of [
  undefined,
  'not a URL',
  'file:///tmp/x',
  'https://a@site.org',
  'https://:b@site.org',
]) {
  test(`rejects unsafe result URL ${url}`, () => {
    assert.ok(!allowed(url, [], []));
  });
}

test('matches subdomains case-insensitively', () => {
  assert.ok(allowed('https://docs.site.org', ['SITE.org'], []));
});

test('requires a domain boundary', () => {
  assert.ok(!allowed('https://notsite.org', ['site.org'], []));
});

test('prioritizes exclusions over inclusions', () => {
  assert.ok(!allowed('https://docs.site.org', ['site.org'], ['docs.site.org']));
});

test('formats the first matching results after filtering', () => {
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
});

test('reports an empty result set', () => {
  assert.throws(() => hits([], query()), /No matching results/u);
});
