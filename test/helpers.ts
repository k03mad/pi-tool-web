import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import type {TestContext} from 'node:test';

import type {ExtensionContext} from '@earendil-works/pi-coding-agent';

import type {Options, SearchOptions} from '../app/lib/types.ts';

export const temporary = async (t: TestContext): Promise<string> => {
  const root = await mkdtemp(path.join(tmpdir(), 'pi-web-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  return root;
};

export const options = (root: string): Options => ({
  root,
  args: {urls: ['https://example.org/article']},
  ctx: {} as ExtensionContext,
  settings: {providers: [], openaiFamilies: [], jinaBlockedDomains: []},
  signal: undefined,
  update: (): void => undefined,
});

export const query = (overrides: Partial<SearchOptions> = {}): SearchOptions => ({
  query: 'example',
  limit: 3,
  include: [],
  exclude: [],
  recency: undefined,
  signal: undefined,
  registry: {} as SearchOptions['registry'],
  model: undefined,
  ...overrides,
});

export const respond = (t: TestContext, ...responses: (Response | Error)[]): (() => Request) => {
  const requests: Request[] = [];

  t.mock.method(globalThis, 'fetch', (input: string | URL, init: RequestInit) => {
    requests.push(new Request(input, init));
    const response = responses.shift();
    assert.ok(response, `Unexpected request to ${input}`);
    return response instanceof Error ? Promise.reject(response) : Promise.resolve(response);
  });

  return () => {
    const request = requests.shift();
    assert.ok(request, 'Expected a request');
    return request;
  };
};

export const mcpText = (text: string): Response =>
  Response.json({result: {content: [{type: 'text', text}]}});
