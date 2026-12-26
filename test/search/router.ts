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

test('reports a missing subscription', async t => {
  const opts = setup(t, ['openai']);

  respond(t);

  await assert.rejects(search('query', opts), /No supported/u);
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
