import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {test, type TestContext} from 'node:test';

import type {AgentToolResult, ExtensionContext} from '@earendil-works/pi-coding-agent';

import {batch} from '../../app/lib/results.ts';
import type {Details, Result} from '../../app/lib/types.ts';
import {temporary} from '../helpers.ts';

const settings = {providers: [], openaiFamilies: [], jinaBlockedDomains: []};
const ctx = {sessionManager: {getSessionId: () => 'example'}} as ExtensionContext;

const isolate = async (t: TestContext): Promise<string> => {
  const root = await temporary(t);
  t.mock.property(process, 'env', {...process.env, PI_SESSION_TEMP: root});
  return root;
};

const content = (result: AgentToolResult<Details>): string => {
  const [block] = result.content;
  assert.equal(block?.type, 'text');
  return block.text;
};

test('deduplicates queries, bounds parallelism and returns input order despite out-of-order completion', async t => {
  const first = Promise.withResolvers<Result>();
  const second = Promise.withResolvers<Result>();
  const started: string[] = [];
  const updates: AgentToolResult<Details>[] = [];

  const run = batch(
    'queries',
    2,
    (input, {update}) => {
      started.push(input);
      update({status: 'searching'});

      if (input === 'one') {
        return first.promise;
      }

      if (input === 'two') {
        return second.promise;
      }

      first.resolve({
        text: 'first',
        usage: {input_tokens: 9, input_tokens_details: {cached_tokens: 3}},
      });

      return Promise.reject(new Error('offline'));
    },
    settings,
  );

  const pending = run(
    'id',
    {queries: [' one ', 'two', 'one', 'three']},
    t.signal,
    update => updates.push(update),
    ctx,
  );

  assert.deepEqual(started, ['one', 'two']);

  second.resolve({text: 'second', usage: {output_tokens: 4}});

  const result = await pending;

  assert.deepEqual(started, ['one', 'two', 'three']);
  assert.equal(result.isError, false);

  assert.equal(
    content(result),
    '## one\n\nfirst\n\n---\n\n## two\n\nsecond\n\n---\n\n## three\n\nError: offline',
  );

  assert.equal(result.usage?.totalTokens, 13);
  assert.equal(result.usage?.input, 6);
  assert.equal(result.usage?.cacheRead, 3);
  assert.equal(result.usage?.output, 4);
  assert.equal(updates[0]?.details.rows[1]?.status, 'queued');
  assert.equal(updates.at(-1)?.details.rows[2]?.error, 'offline');
});

test('marks total failure and limits error messages', async t => {
  const run = batch('urls', 1, () => Promise.reject(new Error('x'.repeat(1500))), settings);

  const result = await run('id', {urls: ['url']}, t.signal, undefined, ctx);

  assert.ok(result.isError);
  assert.equal(result.details.rows[0]?.error?.length, 1200);
  assert.equal(result.usage, undefined);
});

test('does not deliver stale updates or convert a cancellation into a result', async t => {
  const controller = new AbortController();

  const run = batch(
    'urls',
    1,
    (_input, {update}) => {
      controller.abort();
      update({status: 'late'});
      return Promise.reject(new Error('stale'));
    },
    settings,
  );

  const onUpdate = t.mock.fn();

  const pending = run('id', {urls: ['url']}, controller.signal, onUpdate, ctx);

  await assert.rejects(pending, {name: 'AbortError'});
  assert.equal(onUpdate.mock.callCount(), 0);
});

test('normalizes titles and formats notes for downloads without inline content', async t => {
  const updates: AgentToolResult<Details>[] = [];

  const run = batch(
    'urls',
    1,
    () => Promise.resolve({title: '  A\n file ', note: 'Saved', text: ''}),
    settings,
  );

  const result = await run('id', {urls: ['url']}, t.signal, update => updates.push(update), ctx);

  assert.equal(content(result), '# A file\nurl\nSaved');
  assert.equal(content(updates[0] as AgentToolResult<Details>), 'Fetching…');
});

test('preserves short pages and saves the full text of longer pages', async t => {
  await isolate(t);
  const long = 'a'.repeat(3000);

  const run = batch(
    'urls',
    2,
    input => Promise.resolve({text: input === 'small' ? 'short' : long}),
    settings,
  );

  const result = await run(
    'id',
    {urls: ['large', 'small'], maxChars: 1024},
    t.signal,
    undefined,
    ctx,
  );

  const [large, small] = result.details.rows;

  assert.ok(large?.output);
  assert.equal(await readFile(large.output, 'utf8'), long);
  assert.equal(small?.shown, 5);
  assert.ok(large.shown > 0 && large.shown < long.length);
  assert.ok(content(result).length <= 1024);
  assert.match(content(result), /# small\n\nshort$/u);
});

test('saves one complete batch when the individual file links cannot fit', async t => {
  await isolate(t);
  const queries = ['first', 'second', 'third', 'fourth', 'fifth'];
  const text = 'result'.repeat(100);
  const run = batch('queries', 2, () => Promise.resolve({text}), settings);
  const result = await run('id', {queries, maxChars: 256}, t.signal, undefined, ctx);

  const {output, rows} = result.details;

  assert.ok(output);

  assert.equal(
    await readFile(output, 'utf8'),
    queries.map(q => `## ${q}\n\n${text}`).join('\n\n---\n\n'),
  );

  assert.ok(rows.every(row => row.shown === 0));
  assert.ok(content(result).length <= 256);
});

for (const [prefix, shown] of [
  [`${'a'.repeat(350)}\n`, 350],
  [`${'b'.repeat(399)}🎉`, 399],
  ['c', 400],
] as const) {
  test(`cuts output at ${shown} characters without splitting Unicode`, async t => {
    const root = await isolate(t);
    const limit = 400;
    const file = path.join(root, 'tool-web', 'pages', `search-${'0'.repeat(20)}.md`);
    const maxChars = limit + `\n\n[Showing 1000 of 1000 chars. Full text: ${file}]`.length;
    const run = batch('queries', 1, text => Promise.resolve({text}), settings);

    const result = await run(
      'id',
      {queries: [prefix.padEnd(1000, 'x')], maxChars},
      t.signal,
      undefined,
      ctx,
    );

    assert.equal(result.details.rows[0]?.shown, shown);
    assert.ok(content(result).isWellFormed());
  });
}
