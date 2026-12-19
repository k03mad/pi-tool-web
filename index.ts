import type {ExtensionAPI} from '@earendil-works/pi-coding-agent';

import {settings} from './app/config.ts';
import {fetchPage} from './app/fetch.ts';
import {fetchParams, searchParams} from './app/parameters.ts';
import {renderCall, renderResult} from './app/render.ts';
import {batch} from './app/results.ts';
import {search} from './app/search.ts';
import type {Details} from './app/types.ts';

export default function toolWeb(pi: ExtensionAPI): void {
  pi.on('session_start', async (_event, ctx) => {
    const config = await settings().catch(() => null);

    if (!config) {
      ctx.ui.notify(
        'tool-web: Cannot read ext-config.json settings. Fix the file and run /reload to enable web tools.',
        'error',
      );

      return;
    }

    const namespace = {
      name: 'web',
      description: 'Search and read web pages',
    };

    const exposure = pi.getActiveTools().includes('codemode') ? 'deferred' : 'direct';

    pi.registerTool<typeof searchParams, Details>({
      name: 'web_search',
      label: 'Web Search',
      namespace,
      exposure,
      description: 'Search the web in parallel for cited answers or links with snippets.',
      promptSnippet: 'Search the web',
      parameters: searchParams,
      execute: batch('queries', 3, search, config),
      renderCall: renderCall(true),
      renderResult,
    });

    pi.registerTool<typeof fetchParams, Details>({
      name: 'web_fetch',
      label: 'Web Fetch',
      namespace,
      exposure,
      description:
        'Read pages, PDFs or text; save binaries. GitHub: read files, directories with README and issue/PR threads via API by default.',
      promptSnippet: 'Read web pages, PDFs and GitHub repositories',
      parameters: fetchParams,
      execute: batch('urls', 4, fetchPage, config),
      renderCall: renderCall(false),
      renderResult,
    });
  });
}
