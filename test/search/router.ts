import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';

import type {ExtensionContext} from '@earendil-works/pi-coding-agent';

import type {Provider} from '../../app/lib/config.ts';
import type {Options, SearchArgs} from '../../app/lib/types.ts';
import {search} from '../../app/search/router.ts';
import {respond} from '../helpers.ts';

const setup = (t: TestContext, providers: Provider[]): Options<SearchArgs> => {
  t.mock.property(process, 'env', {});

  return {
    root: '',
    args: {queries: ['query']},
    ctx: {modelRegistry: {getAvailable: () => []}} as unknown as ExtensionContext,
    signal: t.signal,
    update: (): void => undefined,
    settings: {providers, openaiFamilies: ['astra'], jinaBlockedDomains: []},
  };
};

const success = (): Response => Response.json({results: [{url: 'https://docs.org'}]});

const chat = (provider: string | undefined, oauth = true): ExtensionContext => {
  const model = provider && {provider, id: 'chat'};

  return {
    model,
    modelRegistry: {
      getAvailable: () => [
        {provider: 'openai-codex', id: 'gpt-6-astra', baseUrl: 'https://example.org'},
      ],
      isUsingOAuth: (candidate: unknown) => candidate !== model || oauth,
      getApiKeyAndHeaders: () => Promise.resolve({ok: true, apiKey: 'test'}),
    },
  } as unknown as ExtensionContext;
};

for (const [label, provider, oauth] of [
  ['a DeepSeek chat', 'deepseek', true],
  ['an API-key OpenAI chat', 'openai', false],
  ['no active model', undefined, true],
] as const) {
  test(`auto skips an available ChatGPT subscription with ${label}`, async t => {
    const opts = setup(t, ['openai', 'tavily']);
    opts.ctx = chat(provider, oauth);
    const takeRequest = respond(t, success());

    const result = await search('query', opts);

    assert.equal(result.provider, 'tavily');
    assert.deepEqual(result.attempts, [{label: 'tavily'}]);
    assert.equal(takeRequest().url, 'https://api.tavily.com/search');
  });

  test(`explicit OpenAI search sends no request with ${label}`, async t => {
    const opts = setup(t, ['openai', 'tavily']);
    opts.ctx = chat(provider, oauth);
    opts.args.provider = 'openai';
    const fetch = t.mock.method(globalThis, 'fetch', success);

    await assert.rejects(search('query', opts), /OpenAI chat/u);

    assert.equal(fetch.mock.callCount(), 0);
  });
}

for (const provider of ['openai', 'openai-codex']) {
  test(`auto uses a Codex subscription for a signed-in ${provider} chat`, async t => {
    const opts = setup(t, ['openai', 'tavily']);
    opts.ctx = chat(provider);

    const output = [
      {type: 'web_search_call', action: {sources: [{url: 'https://docs.org'}]}},
      {type: 'message', content: [{type: 'output_text', text: 'Answer'}]},
    ];

    const takeRequest = respond(t, Response.json({output}));

    const result = await search('query', opts);

    const request = await takeRequest().json();
    assert.equal(result.provider, 'openai');
    assert.equal(request.model, 'gpt-6-astra');
  });
}

test('passes include and exclude domains to the first available provider', async t => {
  const opts = setup(t, ['openai', 'tavily', 'exa']);
  process.env['EXA_API_KEY'] = 'test';
  t.mock.timers.enable({apis: ['Date'], now: 1000});
  const takeRequest = respond(t, success());
  opts.args.domains = ['docs.org', '-blocked.org'];

  const first = await search('query', opts);

  assert.equal(first.provider, 'tavily');

  const request = await takeRequest().json();

  assert.deepEqual(request.include_domains, ['docs.org']);
  assert.deepEqual(request.exclude_domains, ['blocked.org']);
});

test('a successful explicit retry clears the automatic cooldown', async t => {
  const opts = setup(t, ['openai', 'tavily', 'exa']);
  process.env['EXA_API_KEY'] = 'test';
  t.mock.timers.enable({apis: ['Date'], now: 1000});
  respond(t, new Response(null, {status: 429}), success(), success(), success(), success());

  const first = await search('query', opts);

  assert.equal(first.provider, 'exa');
  assert.equal(first.attempts?.[0]?.reason, 429);

  t.mock.timers.tick(1000);

  const second = await search('query', opts);

  assert.deepEqual(second.attempts?.[0], {
    label: 'tavily',
    reason: 'cooldown',
    error: 'Cooldown, retry in 59s',
  });

  opts.args.provider = 'tavily';

  const retry = await search('query', opts);

  assert.equal(retry.provider, 'tavily');

  opts.args.provider = 'auto';

  const automatic = await search('query', opts);

  assert.deepEqual(automatic.attempts, [{label: 'tavily'}]);
});

test('reports when no subscription model matches the configured search families', async t => {
  const opts = setup(t, ['openai']);
  opts.ctx = chat('openai');
  opts.settings.openaiFamilies = ['luna'];

  respond(t);

  await assert.rejects(search('query', opts), /supported search model/u);
});

test('refuses a disabled provider', async t => {
  const opts = setup(t, ['openai']);
  respond(t);

  opts.args.provider = 'exa';

  await assert.rejects(search('query', opts), /Provider disabled/u);
});

test('an explicit provider never falls back and identifies the selected subscription model', async t => {
  const opts = setup(t, ['openai', 'tavily']);
  opts.args.provider = 'openai';

  opts.ctx = {
    model: {provider: 'openai'},
    modelRegistry: {
      getAvailable: () => [{provider: 'openai', id: 'gpt-6-astra'}],
      isUsingOAuth: () => true,
      getApiKeyAndHeaders: () => Promise.resolve({ok: false}),
    },
  } as unknown as ExtensionContext;

  respond(t);

  await assert.rejects(search('query', opts), {
    message: 'gpt-6-astra: ChatGPT sign-in unavailable',
  });
});

test('reports every failed attempt', async t => {
  const opts = setup(t, ['you', 'tinyfish']);

  respond(t, new DOMException('Deadline', 'TimeoutError'), new Error('Unavailable'));

  await assert.rejects(search('query', opts), {message: 'you: timeout; tinyfish: Unavailable'});
});

test('propagates cancellation without retrying', async t => {
  const opts = setup(t, ['you', 'tinyfish']);
  respond(t);

  opts.signal = AbortSignal.abort();

  await assert.rejects(search('query', opts), {name: 'AbortError'});
});
