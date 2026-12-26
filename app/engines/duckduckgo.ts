import {request} from '../lib/storage.ts';
import type {Result, SearchOptions} from '../lib/types.ts';
import {hits} from '../search/api.ts';

export const duckduckgo = async (opts: SearchOptions): Promise<Result> => {
  const {query, include, exclude, recency, signal} = opts;
  const sites = include.map(d => `site:${d}`).join(' OR ');

  const terms = [
    query,
    include.length > 1 ? `(${sites})` : sites,
    ...exclude.map(d => `-site:${d}`),
  ];

  const url = new URL('https://html.duckduckgo.com/html/');
  url.searchParams.set('q', terms.filter(Boolean).join(' '));

  if (recency) {
    url.searchParams.set('df', recency.charAt(0));
  }

  const html = await request(url.href, {headers: {Accept: 'text/html'}}, signal);
  const {parseHTML} = await import('linkedom');
  const doc = parseHTML(html).document;

  if (doc.querySelector('#challenge-form, .anomaly-modal')) {
    throw Object.assign(new Error('DuckDuckGo challenge'), {status: 429});
  }

  const rows = [];

  for (const result of doc.querySelectorAll('.result:not(.result--ad)')) {
    const link = result.querySelector('a.result__a[href]');

    const href = link?.getAttribute('href');

    if (!link || !href) {
      continue;
    }

    let target = URL.parse(href, url);

    if (target?.pathname === '/l/' && /(^|\.)duckduckgo\.com$/.test(target.hostname)) {
      target = URL.parse(target.searchParams.get('uddg') ?? '');
    }

    if (!target || !['http:', 'https:'].includes(target.protocol)) {
      continue;
    }

    rows.push({
      url: target.href,
      title: link.textContent.trim(),
      snippet: result.querySelector('.result__snippet')?.textContent ?? '',
    });
  }

  return hits(rows, opts);
};
