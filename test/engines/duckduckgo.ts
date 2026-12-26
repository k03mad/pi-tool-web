import assert from 'node:assert/strict';
import {test} from 'node:test';

import {duckduckgo} from '../../app/engines/duckduckgo.ts';
import {query, respond} from '../helpers.ts';

test('DuckDuckGo unwraps redirect links and ignores ads, missing links and unsupported schemes', async t => {
  const html = `<div class="result result--ad"><a class="result__a" href="https://a.org/ad">Ad</a></div>
    <div class="result"></div>
    <div class="result"><a class="result__a" href="/l/">Missing target</a></div>
    <div class="result"><a class="result__a" href="mailto:a@a.org">Email</a></div>
    <div class="result"><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fa.org"> A </a>
    <span class="result__snippet">Example</span></div>
    <div class="result"><a class="result__a" href="https://b.org/l/">B</a></div>`;

  const takeRequest = respond(t, new Response(html));

  const result = await duckduckgo(
    query({include: ['a.org', 'b.org'], exclude: ['c.org'], recency: 'week'}),
  );

  assert.equal(result.text, '1. A\n   https://a.org/\n   Example\n\n2. B\n   https://b.org/l/');

  const params = new URL(takeRequest().url).searchParams;

  assert.equal(params.get('q'), 'example (site:a.org OR site:b.org) -site:c.org');
  assert.equal(params.get('df'), 'w');
});

test('ignores empty addresses instead of returning the search page itself', async t => {
  const html = `<div class="result"><a class="result__a" href="">Empty address</a></div>
    <div class="result"><a class="result__a" href="https://a.org/"></a></div>`;

  respond(t, new Response(html));

  const result = await duckduckgo(query());

  assert.equal(result.count, 1);
  assert.match(result.text, /https:\/\/a\.org\//u);
});

test('DuckDuckGo challenges trigger rate limiting', async t => {
  respond(t, new Response('<form id="challenge-form"></form>'));

  await assert.rejects(duckduckgo(query()), {status: 429});
});
