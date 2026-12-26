import assert from 'node:assert/strict';
import {test} from 'node:test';

import {tavily} from '../../app/engines/tavily.ts';
import {query, respond} from '../helpers.ts';

test('Tavily searches without credentials', async t => {
  t.mock.property(process, 'env', {});
  const data = {results: [{url: 'https://example.org/', content: 'Found'}]};
  const takeRequest = respond(t, Response.json(data));

  const result = await tavily(query());

  assert.match(result.text, /Found/u);
  assert.equal(takeRequest().headers.get('X-Tavily-Access-Mode'), 'keyless');
});

test('Tavily sends filters with a trimmed API key', async t => {
  t.mock.property(process, 'env', {});
  const data = {results: [{url: 'https://example.org/', content: 'Found'}]};
  const takeRequest = respond(t, Response.json(data));
  process.env['TAVILY_API_KEY'] = ' test ';
  await tavily(query({include: ['example.org'], exclude: ['other.org'], recency: 'week'}));

  const request = takeRequest();

  assert.equal(request.headers.get('Authorization'), 'Bearer test');

  assert.deepEqual(await request.json(), {
    query: 'example',
    max_results: 3,
    search_depth: 'basic',
    time_range: 'week',
    include_domains: ['example.org'],
    exclude_domains: ['other.org'],
  });
});
