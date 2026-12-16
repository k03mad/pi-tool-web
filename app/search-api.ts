import type {Item} from './engines/openai.ts';
import {request} from './storage.ts';
import {type Usage, status, type SearchOptions} from './types.ts';

interface Hit {
  url: string;
  title?: string;
  publishedDate?: string;
  published_date?: string;
  date?: string;
  highlights?: string[];
  text?: string;
  content?: string;
  snippet?: string;
}

export const days = {day: 1, week: 7, month: 30, year: 365};

export const timedOut = (error: unknown): boolean =>
  error instanceof Error &&
  (error.name === 'TimeoutError' ||
    (error.cause instanceof Error &&
      'code' in error.cause &&
      error.cause.code === 'UND_ERR_CONNECT_TIMEOUT'));

export const cooldown = (error: unknown): number => {
  const code = status(error);

  const retryAfter =
    error instanceof Error && 'retryAfter' in error && typeof error.retryAfter === 'string'
      ? error.retryAfter
      : '';

  if (code === 401 || code === 403) {
    return 15 * 60_000;
  }

  if (code === 429) {
    if (retryAfter && /^\d+$/.test(retryAfter)) {
      return Number(retryAfter) * 1000;
    }

    const date = Date.parse(retryAfter);
    return Number.isFinite(date) ? Math.max(0, date - Date.now()) : 60_000;
  }

  if ((code ?? 0) >= 500 || timedOut(error)) {
    return 60_000;
  }

  return 0;
};

export const post = (
  url: string,
  body: unknown,
  signal: AbortSignal | undefined,
  headers: Record<string, string> = {},
  seconds = 20,
): Promise<string> =>
  request(
    url,
    {
      method: 'POST',
      redirect: 'error',
      body: JSON.stringify(body),
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json, text/event-stream',
        ...headers,
      },
    },
    signal,
    seconds,
  );

interface StreamEvent {
  type?: string;
  error?: {message?: string; code?: string};
  result?: {
    content?: {type: string; text: string}[];
    isError?: boolean;
    _meta?: {'ai.exa/rateLimited'?: boolean};
  };
  response?: StreamEvent;
  output?: Item[];
  item?: Item;
  usage?: Usage;
  message?: string;
  code?: string;
}

export const events = (text: string): StreamEvent[] => {
  const data = [];

  for (const frame of text.split(/\r?\n/)) {
    if (!frame.startsWith('data:')) {
      continue;
    }

    const json = frame.slice(5).trim();

    if (json && json !== '[DONE]') {
      data.push(JSON.parse(json));
    }
  }

  return data.length > 0 ? data : [JSON.parse(text)];
};

export const mcp = async (
  url: string,
  name: string,
  args: unknown,
  signal: AbortSignal | undefined,
  headers?: Record<string, string>,
): Promise<string> => {
  const raw = await post(
    url,
    {jsonrpc: '2.0', id: 1, method: 'tools/call', params: {name, arguments: args}},
    signal,
    headers,
  );

  const {error, result} = events(raw).find(e => e.result || e.error) ?? {};

  if (error) {
    throw new Error(error.message);
  }

  if (result?._meta?.['ai.exa/rateLimited']) {
    throw Object.assign(new Error('rate limit'), {status: 429});
  }

  const text = result?.content
    ?.filter((c: {type: string}) => c.type === 'text')
    .map((c: {text: string}) => c.text)
    .join('\n')
    .trim();

  if (!text || result?.isError) {
    throw new Error(text || 'No results');
  }

  return text;
};

export const allowed = (url: string | undefined, include: string[], exclude: string[]): boolean => {
  const parsed = url ? URL.parse(url) : null;

  if (
    !parsed ||
    !['http:', 'https:'].includes(parsed.protocol) ||
    parsed.username ||
    parsed.password
  ) {
    return false;
  }

  const host = parsed.hostname;

  const match = (d: string): boolean =>
    host === d.toLowerCase() || host.endsWith(`.${d.toLowerCase()}`);

  return (
    (include.length === 0 || include.some(domain => match(domain))) &&
    !exclude.some(domain => match(domain))
  );
};

export const hits = (
  results: Hit[],
  {limit, include, exclude}: SearchOptions,
): {text: string; count: number} => {
  const rows = results?.filter(r => allowed(r.url, include, exclude)).slice(0, limit);

  if (!rows?.length) {
    throw new Error('No matching results');
  }

  const text = rows
    .map((r, i) => {
      const date = r.publishedDate ?? r.published_date ?? r.date;

      const snippet = (r.highlights?.join(' … ') || r.text || r.content || r.snippet || '')
        .replaceAll(/\s+/g, ' ')
        .trim()
        .slice(0, 600);

      return `${i + 1}. ${r.title || r.url}${date ? ` (${date.slice(0, 10)})` : ''}\n   ${r.url}${snippet ? `\n   ${snippet}` : ''}`;
    })
    .join('\n\n');

  return {text, count: rows.length};
};
