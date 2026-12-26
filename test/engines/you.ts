import assert from 'node:assert/strict';
import {test} from 'node:test';

import {you} from '../../app/engines/you.ts';
import {mcpText, query, respond} from '../helpers.ts';

test('You restricts a single site directly', async t => {
  t.mock.property(process, 'env', {});
  const web = [{url: 'https://web.org', snippets: ['one', 'two']}];
  const takeRequest = respond(t, mcpText(JSON.stringify({results: {web}})));

  const first = await you(query({include: ['web.org']}));

  assert.match(first.text, /one … two/u);

  const free = takeRequest();

  assert.equal(free.url, 'https://api.you.com/mcp/free');

  const body = await free.json();

  assert.deepEqual(body.params.arguments, {query: 'site:web.org example', count: 3});
});

test('You combines web and news before filtering', async t => {
  t.mock.property(process, 'env', {});
  const web = [{url: 'https://web.org', snippets: ['one', 'two']}];
  const news = [{url: 'https://news.org', description: 'Today', page_age: '2025-12-10'}];
  const takeRequest = respond(t, mcpText(JSON.stringify({results: {web, news}})));
  process.env['YDC_API_KEY'] = 'test';

  const result = await you(query({include: ['web.org', 'news.org'], recency: 'month'}));

  assert.equal(result.count, 2);
  assert.match(result.text, /2025-12-10/u);

  const paid = takeRequest();

  assert.equal(paid.headers.get('Authorization'), 'Bearer test');

  const filtered = await paid.json();

  assert.deepEqual(filtered.params.arguments, {query: 'example', count: 30, freshness: 'month'});
});

test('You handles news-only results', async t => {
  t.mock.property(process, 'env', {});
  const news = [{url: 'https://news.org', description: 'Today', page_age: '2025-12-10'}];
  respond(t, mcpText(JSON.stringify({results: {news}})));

  const last = await you(query({exclude: ['web.org']}));

  assert.match(last.text, /Today/u);
});
