import type {Result, SearchOptions} from '../lib/types.ts';
import {hits, post} from '../search/api.ts';

export const tavily = async (opts: SearchOptions): Promise<Result> => {
  const {query, limit, include, exclude, recency, signal} = opts;
  const key = process.env['TAVILY_API_KEY']?.trim();

  const args = {
    query,
    max_results: limit,
    search_depth: 'basic',
    time_range: recency,
    include_domains: include.length > 0 ? include : undefined,
    exclude_domains: exclude.length > 0 ? exclude : undefined,
  };

  const raw = await post(
    'https://api.tavily.com/search',
    args,
    signal,
    key ? {Authorization: `Bearer ${key}`} : {'X-Tavily-Access-Mode': 'keyless'},
  );

  return hits(JSON.parse(raw).results, opts);
};
