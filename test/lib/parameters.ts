import assert from 'node:assert/strict';
import {test} from 'node:test';

import {Check as check} from 'typebox/value';

import {fetchParams, searchParams} from '../../app/lib/parameters.ts';

test('accepts five queries with twenty results each', () => {
  const queries = ['one', 'two', 'three', 'four', 'five'];

  assert.ok(check(searchParams, {queries, numResults: 20, provider: 'auto', recency: 'week'}));
});

test('rejects a sixth search query', () => {
  const queries = ['one', 'two', 'three', 'four', 'five'];

  assert.ok(!check(searchParams, {queries: [...queries, 'extra']}));
});

test('rejects a whitespace-only query', () => {
  assert.ok(!check(searchParams, {queries: [' \n']}));
});

test('rejects more than twenty results', () => {
  const queries = ['one', 'two', 'three', 'four', 'five'];

  assert.ok(!check(searchParams, {queries, numResults: 21}));
});

test('rejects unknown search providers', () => {
  const queries = ['one', 'two', 'three', 'four', 'five'];

  assert.ok(!check(searchParams, {queries, provider: 'unknown'}));
});

test('rejects unsupported recency filters', () => {
  const queries = ['one', 'two', 'three', 'four', 'five'];

  assert.ok(!check(searchParams, {queries, recency: 'hour'}));
});

test('rejects fetch options in a search', () => {
  const queries = ['one', 'two', 'three', 'four', 'five'];

  assert.ok(!check(searchParams, {queries, mode: 'raw'}));
});

test('accepts ten URLs with the minimum inline budget', () => {
  const urls = Array.from({length: 10}, (_, i) => `https://example.org/${i}`);

  assert.ok(check(fetchParams, {urls, mode: 'raw', refresh: true, maxChars: 256}));
});

test('rejects an empty URL list', () => {
  assert.ok(!check(fetchParams, {urls: []}));
});

test('rejects an eleventh URL', () => {
  const urls = Array.from({length: 10}, (_, i) => `https://example.org/${i}`);

  assert.ok(!check(fetchParams, {urls: [...urls, 'https://example.org/more']}));
});

test('rejects an inline budget below 256 characters', () => {
  const urls = Array.from({length: 10}, (_, i) => `https://example.org/${i}`);

  assert.ok(!check(fetchParams, {urls, maxChars: 255}));
});

test('rejects unknown fetch modes', () => {
  const urls = Array.from({length: 10}, (_, i) => `https://example.org/${i}`);

  assert.ok(!check(fetchParams, {urls, mode: 'unknown'}));
});
