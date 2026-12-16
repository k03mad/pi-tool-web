import {allowed, cooldown, days, hits, mcp, post} from '../search-api.ts';
import type {Result, SearchOptions} from '../types.ts';

export const exa = async (opts: SearchOptions): Promise<Result> => {
  const {query, limit, include, exclude, recency, signal} = opts;
  const args: Record<string, unknown> = {query, type: 'auto', numResults: limit};

  if (include.length > 0) {
    args['includeDomains'] = include;
  }

  if (exclude.length > 0) {
    args['excludeDomains'] = exclude;
  }

  if (recency) {
    args['startPublishedDate'] = new Date(Date.now() - days[recency] * 86_400_000).toISOString();
  }

  if (process.env['EXA_API_KEY']) {
    const raw = await post(
      'https://api.exa.ai/search',
      {...args, contents: {highlights: true}},
      signal,
      {'x-api-key': process.env['EXA_API_KEY']},
    );

    return hits(JSON.parse(raw).results, opts);
  }

  const call = (name: string, params: unknown): Promise<string> =>
    mcp(`https://mcp.exa.ai/mcp?tools=${name}`, name, params, signal);

  try {
    const raw = await call('web_search_advanced_exa', {
      ...args,
      enableHighlights: true,
      textMaxCharacters: 1,
    });

    return hits(JSON.parse(raw).results, opts);
  } catch (err) {
    signal?.throwIfAborted();

    if (cooldown(err) || (err instanceof Error && 'status' in err && err.status === 429)) {
      throw err;
    }

    const terms = [
      query,
      ...include.map(d => `site:${d}`),
      ...exclude.map(d => `-site:${d}`),
      recency && `past ${recency}`,
    ];

    const text = await call('web_search_exa', {
      query: terms.filter(Boolean).join(' '),
      numResults: limit,
    });

    const sections = text.split(/(?=^Title: )/m);

    if (!sections.some(section => section.startsWith('Title: '))) {
      if (include.length > 0 || exclude.length > 0) {
        throw new Error('No matching results', {cause: err});
      }

      return {text, count: text.match(/^URL:/gm)?.length};
    }

    const matches = sections
      .filter(s => allowed(s.match(/^URL:\s*(\S+)/m)?.[1], include, exclude))
      .slice(0, limit);

    if (matches.length === 0) {
      throw new Error('No matching results', {cause: err});
    }

    return {text: matches.join('\n'), count: matches.length};
  }
};
