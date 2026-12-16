import type {
  AgentToolResult,
  Theme,
  ToolRenderResultOptions,
} from '@earendil-works/pi-coding-agent';
import {Text, stripTerminalSequences, truncateToWidth, visibleWidth} from '@earendil-works/pi-tui';

import type {Details, Row, SearchArgs, FetchArgs} from './types.ts';

const clean = (value: unknown): string =>
  stripTerminalSequences(String(value ?? '')).replaceAll(
    /[\p{Cc}\u202A-\u202E\u2066-\u2069]/gu,
    ' ',
  );

const plain = (text: unknown): string =>
  String(text ?? '')
    .split('\n')
    .map(line => clean(line))
    .join('\n');

const shortURL = (url: unknown): string => clean(url).replace(/^https?:\/\//i, '');
const join = (parts: unknown[]): string => parts.filter(Boolean).join(' · ');
const chars = (n: number): string => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
const seconds = (ms: number): string => `${(ms / 1000).toFixed(ms < 100 ? 2 : 1)}s`;

type CallArgs = Partial<SearchArgs & FetchArgs> & {query?: string; url?: string};

export const renderCall =
  (searching: boolean): ((args: CallArgs, theme: Theme, context: {expanded: boolean}) => Text) =>
  (args: CallArgs, theme: Theme, context: {expanded: boolean}): Text => {
    const items = searching ? (args.queries ?? args.query) : (args.urls ?? args.url);
    const list = Array.isArray(items) ? items : [items];
    const name = searching ? 'search' : 'fetch';

    const single = searching ? `"${clean(list[0])}"` : shortURL(list[0]);
    const label = list.length > 1 ? `${list.length} ${searching ? 'queries' : 'URLs'}` : single;

    const filters = searching
      ? [args.recency, ...[args.domains ?? []].flat()]
      : [args.mode !== 'auto' && args.mode, args.pages, args.refresh && 'refresh'];

    const meta = clean(join(filters));
    const prompt = context?.expanded ? label : stripTerminalSequences(truncateToWidth(label, 100));

    const text = `${theme.fg('toolTitle', theme.bold(name))} ${theme.fg(
      'accent',
      prompt,
    )}${meta ? theme.fg('muted', `  ${meta}`) : ''}`;

    return new Text(text, 0, 0);
  };

const summary = (row: Row, searching: boolean, many: boolean): string => {
  if (searching) {
    const chain = row.attempts
      ?.map(a => (a.error ? `${a.label} (${a.reason})` : a.label))
      .join(' → ');

    if (row.status) {
      return `${chain || row.status}…`;
    }

    const noun = row.provider === 'openai' ? 'source' : 'result';
    const count = row.count && `${row.count} ${noun}${row.count > 1 ? 's' : ''}`;
    return join([chain || row.error, count, row.output && 'truncated', seconds(row.ms)]);
  }

  if (row.status) {
    return `${row.status}…`;
  }

  if (row.error) {
    return join([row.error.slice(0, 100), seconds(row.ms)]);
  }

  const size =
    row.shown < row.chars ? `${chars(row.shown)} / ${chars(row.chars)}` : chars(row.chars);

  return join([
    row.repo || (!many && row.title),
    row.cloneError && 'GitHub API',
    row.cached ? 'cached' : row.repo && 'cloned',
    row.pages,
    row.chars && `${size} chars`,
    seconds(row.ms),
  ]);
};

export const renderResult = (
  result: AgentToolResult<Details>,
  {expanded, isPartial}: ToolRenderResultOptions,
  theme: Theme,
  context: {isError: boolean},
): Text => {
  const {rows, searching, output} = result.details ?? {};

  const body = (): string =>
    plain(result.content?.[0]?.type === 'text' ? result.content[0].text : '');

  if (!rows) {
    return new Text(theme.fg(context?.isError ? 'error' : 'toolOutput', body()), 0, 0);
  }

  const many = rows.length > 1;
  const labels = rows.map(r => (searching ? `"${clean(r.input)}"` : shortURL(r.input)));
  const width = Math.min(55, Math.max(...labels.map(label => visibleWidth(label))));

  const lines = rows.map((row, i) => {
    const outcome = row.error ? theme.fg('error', '✗') : theme.fg('success', '✓');
    const icon = row.status ? theme.fg('dim', '…') : outcome;

    const label = many
      ? `${stripTerminalSequences(truncateToWidth(labels[i] ?? '', width, '…', true))}  `
      : '';

    const meta = clean(summary(row, Boolean(searching), many));
    return `  ${icon} ${label}${theme.fg(row.error ? 'error' : 'muted', meta)}`;
  });

  if (output) {
    lines.push(theme.fg('dim', '  Full output saved'));
  }

  if (expanded && !isPartial) {
    for (const row of rows) {
      for (const attempt of row.attempts ?? []) {
        if (attempt.error) {
          lines.push(theme.fg('warning', clean(`  ${attempt.label}: ${attempt.error}`)));
        }
      }

      if (row.cloneError) {
        lines.push(theme.fg('warning', clean(`  git: ${row.cloneError}`)));
      }

      if (output) {
        lines.push(theme.fg('dim', clean(join([row.input, row.file]))));
      }
    }

    lines.push('', theme.fg('toolOutput', body()));
  }

  return new Text(lines.join('\n'), 0, 0);
};
