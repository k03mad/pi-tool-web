import type {Result, SearchOptions} from '../lib/types.ts';
import {allowed, events, post} from '../search/api.ts';

const cleanURL = (url: string): string => {
  const parsed = URL.parse(url);

  if (parsed?.searchParams.get('utm_source') === 'openai') {
    parsed.searchParams.delete('utm_source');
  }

  return parsed?.href ?? url;
};

interface Source {
  url?: string;
  title?: string;
}

export interface Item {
  type: string;
  status?: string;
  action?: {sources?: Source[]};
  content?: {type: string; text?: string; annotations?: Source[]}[];
}

export const isSubscription = (
  model: SearchOptions['model'],
  registry: SearchOptions['registry'],
): boolean =>
  model !== undefined &&
  (model.provider === 'openai' || model.provider === 'openai-codex') &&
  registry.isUsingOAuth(model);

export const subscription = (
  registry: SearchOptions['registry'],
  families: readonly string[],
): SearchOptions['model'] => {
  const models = registry
    .getAvailable()
    .filter(m => (!m.type || m.type === 'chat') && isSubscription(m, registry));

  models.sort(
    (a, b) =>
      b.id.localeCompare(a.id, 'en', {numeric: true}) || b.provider.localeCompare(a.provider),
  );

  for (const family of families) {
    const model = models.find(m => /^gpt-\d+(?:\.\d+)*-(.+)$/.exec(m.id)?.[1] === family);

    if (model) {
      return model;
    }
  }

  return undefined;
};

export const openai = async ({
  query,
  model,
  registry,
  limit,
  recency,
  include,
  exclude,
  signal,
}: SearchOptions): Promise<Result> => {
  if (!model) {
    throw new Error('No supported ChatGPT subscription model');
  }

  const auth = await registry.getApiKeyAndHeaders(model);
  signal?.throwIfAborted();

  if (!auth.ok || !auth.apiKey || !registry.isUsingOAuth(model)) {
    throw new Error('ChatGPT sign-in unavailable');
  }

  const headers: Record<string, string> = {
    ...auth.headers,
    'Authorization': `Bearer ${auth.apiKey}`,
    'OpenAI-Beta': 'responses=experimental',
  };

  let url = (auth.baseUrl || model.baseUrl).replace(/\/+$/, '');

  if (model.api === 'openai-codex-responses') {
    headers['originator'] = 'pi';
    const payload = auth.apiKey.split('.')[1];

    if (payload) {
      try {
        const id = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))[
          'https://api.openai.com/auth'
        ]?.chatgpt_account_id;

        if (id) {
          headers['chatgpt-account-id'] = id;
        }
      } catch {}
    }

    if (!/\/codex(\/responses)?$/.test(url)) {
      url += '/codex';
    }
  }

  if (!url.endsWith('/responses')) {
    url += '/responses';
  }

  const tool = {
    type: 'web_search',
    ...(include.length > 0 ? {filters: {allowed_domains: include}} : {}),
  };

  const instructions = [
    'Search the web. Answer concisely in the query language without preamble or conclusion.',
    'Prefer primary sources and official documentation. Keep technical names, versions, dates and useful code examples.',
    `Ground every claim in the results. Cite up to ${limit} distinct sources inline. Say when evidence is insufficient.`,
    recency && `Use sources from the past ${recency}.`,
    exclude.length > 0 && `Exclude these domains: ${exclude.join(', ')}.`,
  ]
    .filter(Boolean)
    .join(' ');

  const text = await post(
    url,
    {
      model: model.id,
      instructions,
      input: [{role: 'user', content: [{type: 'input_text', text: query}]}],
      tools: [tool],
      tool_choice: 'required',
      include: ['web_search_call.action.sources'],
      stream: true,
      store: false,
    },
    signal,
    headers,
    60,
  );

  let items: Item[] = [],
    usage;

  for (const event of events(text)) {
    if (
      event.type === 'error' ||
      event.type === 'response.failed' ||
      event.type === 'response.incomplete'
    ) {
      const detail = event.response?.error ?? event.error ?? event;
      const error: Error & {status?: number} = new Error(detail.message || event.type);

      if (['rate_limit_exceeded', 'usage_limit_reached'].includes(detail.code ?? '')) {
        error.status = 429;
      }

      throw error;
    }

    if (event.type === 'response.output_item.done' && event.item) {
      items.push(event.item);
    }

    const response = event.response ?? event;

    if (response.output?.length) {
      items = response.output;
    }

    if (response.usage) {
      ({usage} = response);
    }
  }

  if (!items.some(i => i.type === 'web_search_call' && i.status !== 'failed')) {
    throw new Error('No search performed');
  }

  const parts = items
    .filter(i => i.type === 'message')
    .flatMap(i => i.content ?? [])
    .filter(p => p.type === 'output_text');

  const sources = new Map<string, string | undefined>();

  for (const {url: link, title} of [
    ...parts.flatMap(p => p.annotations ?? []),
    ...items.flatMap(i => i.action?.sources ?? []),
  ]) {
    if (!link || sources.size >= limit) {
      continue;
    }

    const clean = cleanURL(link);

    if (allowed(clean, include, exclude)) {
      sources.set(clean, title || sources.get(clean));
    }
  }

  if (sources.size === 0) {
    throw new Error('No matching sources');
  }

  const answer = parts
    .map(p => p.text)
    .join('\n')
    .replaceAll(/\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)/g, (_, title: string, link: string) => {
      const clean = cleanURL(link);
      return sources.has(clean) ? `[${title}](${clean})` : title;
    });

  const list = [...sources].map(
    ([link, title], i) => `${i + 1}. ${title ? `${title}\n   ` : ''}${link}`,
  );

  return {text: `${answer}\n\nSources:\n${list.join('\n')}`.trim(), count: sources.size, usage};
};
