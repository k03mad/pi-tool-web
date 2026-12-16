import {days, hits, mcp} from '../search-api.ts';
import type {Result, SearchOptions} from '../types.ts';

export const tinyfish = async (opts: SearchOptions): Promise<Result> => {
  const {query, include, exclude, recency, signal} = opts;
  const args: Record<string, unknown> = {query};

  if (include.length > 0) {
    args['include_domains'] = include.join(',');
  }

  if (exclude.length > 0) {
    args['exclude_domains'] = exclude.join(',');
  }

  if (recency) {
    args['recency_minutes'] = days[recency] * 1440;
  }

  const raw = await mcp('https://agent.tinyfish.ai/mcp', 'search', args, signal, {
    'X-TinyFish-Access-Mode': 'keyless',
  });

  return hits(JSON.parse(raw).results, opts);
};
