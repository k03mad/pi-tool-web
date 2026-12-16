import {hits, mcp} from '../search-api.ts';
import type {Result, SearchOptions} from '../types.ts';

export const you = async (opts: SearchOptions): Promise<Result> => {
  const {query, limit, include, exclude, recency, signal} = opts;
  const key = process.env['YDC_API_KEY']?.trim();

  const args = {
    query: include.length === 1 ? `site:${include[0]} ${query}` : query,
    count: include.length > 1 || exclude.length > 0 ? Math.max(30, limit) : limit,
    freshness: recency,
  };

  const raw = await mcp(
    key ? 'https://api.you.com/mcp' : 'https://api.you.com/mcp/free',
    'you-search',
    args,
    signal,
    key ? {Authorization: `Bearer ${key}`} : undefined,
  );

  const {web = [], news = []} = JSON.parse(raw).results;

  const rows = [...web, ...news].map(
    (r: {
      url: string;
      title: string;
      page_age: string;
      snippets: string[];
      description: string;
    }) => ({
      url: r.url,
      title: r.title,
      date: r.page_age,
      highlights: r.snippets,
      text: r.description,
    }),
  );

  return hits(rows, opts);
};
