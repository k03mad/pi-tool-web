import assert from 'node:assert/strict';
import {test} from 'node:test';

import type {AgentToolResult, Theme} from '@earendil-works/pi-coding-agent';
import type {Component} from '@earendil-works/pi-tui';

import {renderCall, renderResult} from '../../app/lib/render.ts';
import type {Details, Row} from '../../app/lib/types.ts';

const theme = {
  fg: (_color: string, text: string) => text,
  bold: (text: string) => text,
} as Theme;

const text = (component: Component): string =>
  component
    .render(200)
    .map(line => line.trimEnd())
    .join('\n')
    .trim();

const row = (fields: Partial<Row>): Row => ({
  input: 'https://a.org',
  chars: 0,
  shown: 0,
  ms: 15,
  ...fields,
});

const result = (details: Details, expanded = false, isPartial = false): string =>
  text(
    renderResult(
      {details, content: [{type: 'text', text: 'first\nsecond'}]},
      {expanded, isPartial},
      theme,
      {isError: false},
    ),
  );

test('labels search calls with their filters', () => {
  const search = renderCall(true);
  const collapsed = {expanded: false};

  assert.equal(text(search({}, theme, collapsed)), 'search ""');

  assert.equal(
    text(search({queries: ['a', 'b'], recency: 'day', domains: ['a.org']}, theme, collapsed)),
    'search 2 queries  day · a.org',
  );
});

test('shows the host for a single fetch', () => {
  const fetch = renderCall(false);
  const collapsed = {expanded: false};

  assert.equal(
    text(fetch({urls: ['https://a.org'], mode: 'clean'}, theme, collapsed)),
    'fetch a.org',
  );
});

test('labels a batch with the selected fetch options', () => {
  const fetch = renderCall(false);
  const collapsed = {expanded: false};

  assert.equal(
    text(fetch({urls: ['a', 'b'], mode: 'raw', pages: '1', refresh: true}, theme, collapsed)),
    'fetch 2 URLs  raw · 1 · refresh',
  );
});

test('sanitizes and truncates collapsed search prompts', () => {
  const search = renderCall(true);
  const collapsed = {expanded: false};
  const args = {queries: [`\u001B[31mred\u001B[0m\u202E${'x'.repeat(110)}`]};

  assert.equal(text(search(args, theme, collapsed)), `search "red ${'x'.repeat(94)}…`);
  assert.equal(text(search(args, theme, {expanded: true})), `search "red ${'x'.repeat(110)}"`);
});

test('keeps the ellipsis in the accent color of a shortened URL', t => {
  t.mock.method(theme, 'fg', (color: string, value: string) =>
    color === 'accent' ? `[${value}]` : value,
  );

  const fetch = renderCall(false);
  const urls = [`https://a.org/${'x'.repeat(120)}`];

  const call = fetch({urls}, theme, {expanded: false});

  assert.equal(text(call), `fetch [a.org/${'x'.repeat(93)}…]`);
});

test('renders running searches and hides partial output even when expanded', () => {
  const rows = [
    row({input: 'a', status: 'queued'}),
    row({input: 'b', status: 'active', attempts: [{label: 'exa'}]}),
  ];

  assert.equal(result({rows, searching: true}, true, true), '… "a"  queued…\n  … "b"  exa…');
});

test('shows provider failures only in expanded details', () => {
  const attempts = [{label: 'exa', reason: 429, error: 'slow down'}, {label: 'openai'}];
  const rows = [row({provider: 'openai', attempts, count: 1, output: 'file', ms: 1200})];
  const details = {rows, searching: true};

  const summary = '✓ exa (429) → openai · 1 source · truncated · 1.2s';

  assert.equal(result(details), summary);
  assert.equal(result(details, true), `${summary}\n  exa: slow down\n\nfirst\nsecond`);
});

test('counts search results without provider details', () => {
  assert.equal(result({rows: [row({count: 2})], searching: true}), '✓ 2 results · 0.01s');
});

test('shows the failure instead of a source count', () => {
  assert.match(result({rows: [row({error: 'offline'})], searching: true}), /✗ offline/u);
});

test('summarizes a mixed batch of downloads', () => {
  const rows = [
    row({input: 'one', status: 'downloading'}),
    row({input: 'two', error: 'bad'}),
    row({input: 'pdf', file: 'file.pdf', pages: '2/4 pages', cached: true, shown: 40, chars: 2000}),
    row({input: 'git', repo: 'org/repo'}),
  ];

  const output = result({rows, searching: false, output: 'batch.md'}, true);

  assert.ok(output.includes('… one  downloading…'));
  assert.ok(output.includes('✗ two  bad'));
  assert.match(output, /cached · 2\/4 pages · 40 \/ 2.0k chars/u);
  assert.match(output, /org\/repo · cloned/u);
  assert.match(output, /Full output saved/u);
  assert.match(output, /pdf · file.pdf/u);
});

test('shows the character count for an inline page', () => {
  assert.equal(
    result({rows: [row({title: 'Page', chars: 50, shown: 50})], searching: false}),
    '✓ Page · 50 chars · 0.01s',
  );
});

test('shows Pi execution errors with empty details before any web results exist', t => {
  const opts = {expanded: false, isPartial: false};

  const error: AgentToolResult<Record<string, never>> = {
    content: [{type: 'text', text: 'Operation aborted'}],
    details: {},
  };

  const fg = t.mock.method(theme, 'fg');

  assert.equal(text(renderResult(error, opts, theme, {isError: true})), 'Operation aborted');
  assert.deepEqual(fg.mock.calls[0]?.arguments, ['error', 'Operation aborted']);
});
