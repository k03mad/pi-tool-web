import {days, hits, mcp} from '../search-api.ts';
import type {Result, SearchOptions} from '../types.ts';

export const tinyfish = async (opts: SearchOptions): Promise<Result> => {
  const {query, include, exclude, recency, signal} = opts;
  const key = process.env['TINYFISH_API_KEY']?.trim();

  const args = {
    query,
    include_domains: include.length > 0 ? include.join(',') : undefined,
    exclude_domains: exclude.length > 0 ? exclude.join(',') : undefined,
    recency_minutes: recency ? days[recency] * 1440 : undefined,
  };

  const raw = await mcp(
    'https://agent.tinyfish.ai/mcp',
    'search',
    args,
    signal,
    key ? {'X-API-Key': key} : {'X-TinyFish-Access-Mode': 'keyless'},
  );

  return hits(JSON.parse(raw).results, opts);
};
