import assert from 'node:assert/strict';
import {test} from 'node:test';

import {openai, subscription} from '../../app/engines/openai.ts';
import type {SearchOptions} from '../../app/lib/types.ts';
import {query, respond} from '../helpers.ts';

const model = {
  id: 'gpt-6-astra',
  provider: 'openai-codex',
  api: 'openai-codex-responses',
  baseUrl: 'https://example.org/',
};

const call = {type: 'web_search_call', status: 'completed'};

const options = (auth: object, oauth = true): SearchOptions =>
  query({
    model: model as SearchOptions['model'],
    registry: {
      getApiKeyAndHeaders: () => Promise.resolve(auth),
      isUsingOAuth: () => oauth,
    } as unknown as SearchOptions['registry'],
  });

test('selects OAuth chat models by configured family, numeric version and provider', () => {
  const models = [
    {...model, id: 'gpt-11-other'},
    {...model, id: 'gpt-6.2-astra'},
    {...model, id: 'gpt-6.10-astra', provider: 'openai'},
    {...model, id: 'gpt-6.10-astra', type: 'chat'},
    {...model, id: 'gpt-8-astra', type: 'image'},
    {...model, id: 'gpt-9-astra', provider: 'other'},
    {...model, id: 'gpt-10-astra'},
    {...model, id: 'custom'},
  ];

  const registry = {
    getAvailable: () => models,
    isUsingOAuth: ({id}: {id: string}) => id !== 'gpt-10-astra',
  } as unknown as SearchOptions['registry'];

  assert.equal(subscription(registry, ['missing', 'astra', 'other']), models[3]);
  assert.equal(subscription(registry, ['missing']), undefined);
});

test('requires a supported model', async t => {
  respond(t);

  await assert.rejects(openai(query()), /No supported/u);
});

test('rejects a failed sign-in', async t => {
  respond(t);

  await assert.rejects(openai(options({ok: false})), /sign-in/u);
});

test('rejects a session without an API key', async t => {
  respond(t);

  await assert.rejects(openai(options({ok: true})), /sign-in/u);
});

test('requires an OAuth session', async t => {
  respond(t);

  await assert.rejects(openai(options({ok: true, apiKey: 'key'}, false)), /sign-in/u);
});

test('streams citations, strips tracking, filters domains and preserves counts and usage', async t => {
  const payload = {'https://api.openai.com/auth': {chatgpt_account_id: 'account'}};
  const apiKey = `test.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.fixture`;
  const url = 'https://docs.org/page?utm_source=openai';

  const sources = [
    {},
    {url: 'invalid'},
    {url},
    {url: 'https://docs.org/2'},
    {url: 'https://docs.org/extra'},
  ];

  const part = {
    type: 'output_text',
    text: `[Docs](${url}) [Other](https://other.org/)`,
    annotations: [{url, title: 'Docs'}, {url: 'https://blocked.docs.org/'}],
  };

  const usage = {input_tokens: 32, output_tokens: 10};

  const stream = [
    {type: 'response.output_item.done', item: {...call, action: {sources}}},
    {type: 'response.output_item.done', item: {type: 'message', content: [part]}},
    {type: 'response.completed', response: {usage}},
  ]
    .map(event => `data: ${JSON.stringify(event)}`)
    .join('\n');

  const takeRequest = respond(t, new Response(stream));

  const result = await openai({
    ...options({ok: true, apiKey}),
    limit: 2,
    recency: 'day',
    include: ['docs.org'],
    exclude: ['blocked.docs.org'],
    signal: t.signal,
  });

  assert.deepEqual(result, {
    text: '[Docs](https://docs.org/page) Other\n\nSources:\n1. Docs\n   https://docs.org/page\n2. https://docs.org/2',
    count: 2,
    usage,
  });

  const request = takeRequest();

  assert.equal(request.url, 'https://example.org/codex/responses');
  assert.equal(request.headers.get('chatgpt-account-id'), 'account');
  assert.equal(request.headers.get('Authorization'), `Bearer ${apiKey}`);

  const body = await request.json();

  assert.deepEqual(body.tools, [{type: 'web_search', filters: {allowed_domains: ['docs.org']}}]);
  assert.match(body.instructions, /past day/u);
  assert.match(body.instructions, /Exclude these domains: blocked.docs.org/u);
});

test('uses the final response when item events are missing', async t => {
  const output = [
    {...call, action: {sources: [{url: 'https://docs.org'}]}},
    {type: 'message'},
    {type: 'message', content: [{type: 'output_text', text: 'Answer'}]},
  ];

  const takeRequest = respond(t, Response.json({output}));
  const baseUrl = 'https://custom.org/codex/responses';

  const result = await openai(options({ok: true, apiKey: 'opaque', baseUrl}));

  assert.match(result.text, /^Answer/u);
  assert.equal(takeRequest().url, baseUrl);
});

test('omits Codex headers for the regular Responses API', async t => {
  const output = [
    {...call, action: {sources: [{url: 'https://docs.org'}]}},
    {type: 'message'},
    {type: 'message', content: [{type: 'output_text', text: 'Answer'}]},
  ];

  const takeRequest = respond(t, Response.json({response: {output}}));
  const regular = options({ok: true, apiKey: 'other'});
  regular.model = {...model, api: 'openai-responses'} as SearchOptions['model'];

  await openai(regular);

  assert.equal(takeRequest().headers.get('originator'), null);
});

test('rejects a failed search call', async t => {
  const opts = options({ok: true, apiKey: 'test.invalid.token'});

  respond(t, Response.json({output: [{...call, status: 'failed'}]}));

  await assert.rejects(openai(opts), /No search performed/u);
});

test('rejects a search without citations', async t => {
  const opts = options({ok: true, apiKey: 'test.invalid.token'});

  respond(t, Response.json({output: [call]}));

  await assert.rejects(openai(opts), /No matching sources/u);
});

test('propagates a request error', async t => {
  const opts = options({ok: true, apiKey: 'test.invalid.token'});

  respond(t, Response.json({type: 'error', message: 'Bad request'}));

  await assert.rejects(openai(opts), /Bad request/u);
});

test('maps a streamed rate limit to HTTP 429', async t => {
  const opts = options({ok: true, apiKey: 'test.invalid.token'});

  respond(
    t,
    Response.json({
      type: 'response.failed',
      response: {error: {code: 'rate_limit_exceeded', message: 'Limit'}},
    }),
  );

  await assert.rejects(openai(opts), {status: 429, message: 'Limit'});
});

test('rejects an incomplete stream', async t => {
  const opts = options({ok: true, apiKey: 'test.invalid.token'});

  respond(t, Response.json({type: 'response.incomplete', error: {}}));

  await assert.rejects(openai(opts), /response.incomplete/u);
});
