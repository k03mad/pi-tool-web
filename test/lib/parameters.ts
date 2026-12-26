import assert from 'node:assert/strict';
import {test} from 'node:test';

import {Check as check} from 'typebox/value';

import {fetchParams, searchParams} from '../../app/lib/parameters.ts';

test('search accepts up to five non-blank queries and twenty results per query', () => {
  const queries = ['one', 'two', 'three', 'four', 'five'];
  assert.ok(check(searchParams, {queries, numResults: 20, provider: 'auto', recency: 'week'}));
  assert.ok(!check(searchParams, {queries: [...queries, 'extra']}));
  assert.ok(!check(searchParams, {queries: [' \n']}));
  assert.ok(!check(searchParams, {queries, numResults: 21}));
  assert.ok(!check(searchParams, {queries, provider: 'unknown'}));
  assert.ok(!check(searchParams, {queries, recency: 'hour'}));
  assert.ok(!check(searchParams, {queries, mode: 'raw'}));
});

test('fetch enforces the batch and inline budget limits and rejects unknown modes', () => {
  const urls = Array.from({length: 10}, (_, i) => `https://example.org/${i}`);
  assert.ok(check(fetchParams, {urls, mode: 'raw', refresh: true, maxChars: 256}));
  assert.ok(!check(fetchParams, {urls: []}));
  assert.ok(!check(fetchParams, {urls: [...urls, 'https://example.org/more']}));
  assert.ok(!check(fetchParams, {urls, maxChars: 255}));
  assert.ok(!check(fetchParams, {urls, mode: 'unknown'}));
});
