import assert from 'node:assert/strict';
import {test} from 'node:test';

import {tinyfish} from '../../app/engines/tinyfish.ts';
import {mcpText, query, respond} from '../helpers.ts';

test('TinyFish passes comma-separated domains and converts recency to minutes', async t => {
  t.mock.property(process, 'env', {});
  const data = JSON.stringify({results: [{url: 'https://example.org/', snippet: 'Found'}]});
  const takeRequest = respond(t, mcpText(data), mcpText(data));
  const result = await tinyfish(query());
  assert.match(result.text, /Found/u);
  assert.equal(takeRequest().headers.get('X-TinyFish-Access-Mode'), 'keyless');
  process.env['TINYFISH_API_KEY'] = 'test';

  await tinyfish(
    query({include: ['example.org', 'test.org'], exclude: ['other.org'], recency: 'day'}),
  );

  const request = takeRequest();
  assert.equal(request.headers.get('X-API-Key'), 'test');
  const body = await request.json();

  assert.deepEqual(body.params.arguments, {
    query: 'example',
    include_domains: 'example.org,test.org',
    exclude_domains: 'other.org',
    recency_minutes: 1440,
  });
});
