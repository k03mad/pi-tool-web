import {duckduckgo} from '../engines/duckduckgo.ts';
import {exa} from '../engines/exa.ts';
import {isSubscription, openai, subscription} from '../engines/openai.ts';
import {tavily} from '../engines/tavily.ts';
import {tinyfish} from '../engines/tinyfish.ts';
import {you} from '../engines/you.ts';
import type {Provider} from '../lib/config.ts';
import {
  message,
  status,
  type Attempt,
  type Options,
  type Result,
  type SearchArgs,
} from '../lib/types.ts';

import {cooldown, timedOut} from './api.ts';

const engines = {openai, exa, you, tinyfish, tavily, duckduckgo};

const cooldowns = new Map<Provider, number>();

export const search = async (
  query: string,
  {args, ctx, signal, update, settings: {providers, openaiFamilies}}: Options<SearchArgs>,
): Promise<Result> => {
  const {provider = 'auto', domains = [], recency, numResults: limit = 5} = args;
  const registry = ctx.modelRegistry;

  if (provider !== 'auto' && !providers.includes(provider)) {
    throw new Error('Provider disabled in tool-web settings');
  }

  const order = provider === 'auto' ? providers : [provider];
  const include = domains.filter(d => !d.startsWith('-'));
  const exclude = domains.filter(d => d.startsWith('-')).map(d => d.slice(1));
  const attempts: Attempt[] = [];

  for (const name of order) {
    signal?.throwIfAborted();

    const model =
      name === 'openai' && isSubscription(ctx.model, registry)
        ? subscription(registry, openaiFamilies)
        : undefined;

    if (name === 'openai' && !model) {
      continue;
    }

    const label = model?.id ?? name;
    const attempt: Attempt = {label};
    const remaining = (cooldowns.get(name) ?? 0) - Date.now();

    if (provider === 'auto' && remaining > 0) {
      attempt.reason = 'cooldown';
      attempt.error = `Cooldown, retry in ${Math.ceil(remaining / 1000)}s`;
    }

    attempts.push(attempt);
    update({attempts});

    if (attempt.reason) {
      continue;
    }

    try {
      const result = await engines[name]({
        query,
        limit,
        recency,
        include,
        exclude,
        signal,
        model,
        registry,
      });

      if (provider !== 'auto') {
        cooldowns.delete(name);
      }

      return {...result, provider: name, attempts};
    } catch (err) {
      signal?.throwIfAborted();
      const delay = cooldown(err);

      if (delay) {
        cooldowns.set(name, Math.max(cooldowns.get(name) ?? 0, Date.now() + delay));
      }

      attempt.error = timedOut(err) ? 'timeout' : message(err).slice(0, 300);
      attempt.reason = status(err) || attempt.error.slice(0, 35);
    }
  }

  if (attempts.length === 0) {
    throw new Error(
      'OpenAI search requires an OpenAI chat with ChatGPT sign-in and a supported search model',
    );
  }

  throw new Error(attempts.map(a => `${a.label}: ${a.error}`).join('; '));
};
