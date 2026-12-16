import {hits, post} from '../search-api.ts';
import type {Result, SearchOptions} from '../types.ts';

export const tavily = async (opts: SearchOptions): Promise<Result> => {
  const {query, limit, include, exclude, recency, signal} = opts;

  const args: Record<string, unknown> = {
    query,
    max_results: limit,
    search_depth: 'basic',
    time_range: recency,
  };

  if (include.length > 0) {
    args['include_domains'] = include;
  }

  if (exclude.length > 0) {
    args['exclude_domains'] = exclude;
  }

  const raw = await post('https://api.tavily.com/search', args, signal, {
    'X-Tavily-Access-Mode': 'keyless',
  });

  return hits(JSON.parse(raw).results, opts);
};
