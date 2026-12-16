import paths from 'node:path';

import type {Usage as PiUsage} from '@earendil-works/pi-ai';
import type {
  AgentToolResult,
  AgentToolUpdateCallback,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';

import type {Settings} from './config.ts';
import {hash, save, sessionDir} from './storage.ts';
import {message, type Row, type Options, type Result, type Usage, type Details} from './types.ts';

type Execute<A> = (
  _id: string,
  args: A,
  signal: AbortSignal | undefined,
  onUpdate: AgentToolUpdateCallback<Details> | undefined,
  ctx: ExtensionContext,
) => Promise<AgentToolResult<Details>>;

const separator = '\n\n---\n\n';
const part = (text: string): {type: 'text'; text: string} => ({type: 'text' as const, text});

const cut = (text: string, limit: number): string => {
  const line = text.lastIndexOf('\n', limit);

  if (line > limit * 0.8) {
    return text.slice(0, line);
  }

  return text.slice(0, /[\uD800-\uDBFF]/.test(text.charAt(limit - 1)) ? limit - 1 : limit);
};

const format = async (
  rows: Row[],
  contents: string[],
  {root, signal, args}: Pick<Options<{maxChars?: number}>, 'root' | 'signal' | 'args'>,
  searching: boolean,
): Promise<{text: string; output?: string}> => {
  const budget = args.maxChars ?? (searching ? 30_000 : 50_000);

  const blocks = rows.map((row, i) => {
    const heading = row.title ? `# ${row.title}\n${row.input}` : `# ${row.input}`;
    const query = rows.length > 1 ? `## ${row.input}` : '';
    const title = searching ? query : heading;
    const head = [title, row.note].filter(Boolean).join('\n');
    const body = contents[i] ?? '';
    const prefix = head && body ? `${head}\n\n` : head;
    row.chars = body.length;
    row.shown = body.length;
    return {row, prefix, body, text: prefix + body};
  });

  const full = blocks.map(b => b.text).join(separator);

  if (full.length <= budget) {
    return {text: full};
  }

  const path = (text: string): string =>
    paths.join(root, 'pages', `${searching ? 'search' : 'page'}-${hash(text)}.md`);

  let left =
    budget -
    separator.length * (blocks.length - 1) -
    blocks.reduce((n, b) => n + b.prefix.length, 0);

  const sorted = [...blocks].toSorted((a, b) => a.body.length - b.body.length);

  for (const [i, block] of sorted.entries()) {
    const {row, body, prefix} = block;
    const share = Math.floor(left / (sorted.length - i));

    if (body.length > share) {
      const file = path(body);

      const tail = (n: number): string =>
        `\n\n[Showing ${n} of ${body.length} chars. Full text: ${file}]`;

      const limit = share - tail(body.length).length;

      // A tiny budget may not even fit ten links. Save one complete batch instead.
      if (limit < 1) {
        const output = await save(path(full), full, signal);

        for (const item of rows) {
          item.shown = 0;
        }

        return {text: `[Full text: ${output}]`.slice(0, budget), output};
      }

      row.output = await save(file, body, signal);
      const shown = cut(body, limit);
      row.shown = shown.length;
      block.text = prefix + shown + tail(shown.length);
    }

    left -= block.text.length - prefix.length;
  }

  return {text: blocks.map(b => b.text).join(separator)};
};

const usageFor = (calls: Usage[]): PiUsage => {
  const sum = {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: {input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0},
  };

  for (const usage of calls) {
    const cached = usage.input_tokens_details?.cached_tokens ?? 0;
    sum.cacheRead += cached;
    sum.input += (usage.input_tokens ?? 0) - cached;
    sum.output += usage.output_tokens ?? 0;
  }

  sum.totalTokens = sum.input + sum.output + sum.cacheRead;
  return sum;
};

export const batch =
  <K extends 'queries' | 'urls', A extends Record<K, string[]> & {maxChars?: number}>(
    key: K,
    concurrency: number,
    perform: (input: string, options: Options<A>) => Promise<Result>,
    settings: Settings,
  ): Execute<A> =>
  async (
    _id: string,
    args: A,
    signal: AbortSignal | undefined,
    onUpdate: AgentToolUpdateCallback<Details> | undefined,
    ctx: ExtensionContext,
  ): Promise<AgentToolResult<Details>> => {
    const options = {args, signal, ctx, settings, root: sessionDir(ctx)};

    const rows: Row[] = [...new Set(args[key].map(s => s.trim()))].map(input => ({
      input,
      status: 'queued',
      chars: 0,
      shown: 0,
      ms: 0,
    }));

    const contents: string[] = [];
    const calls: Usage[] = [];

    const searching = key === 'queries';

    const notify = (): void => {
      if (!signal?.aborted) {
        onUpdate?.({
          content: [part(searching ? 'Searching…' : 'Fetching…')],
          details: {rows: structuredClone(rows), searching},
        });
      }
    };

    const work = rows.entries();

    const worker = async (): Promise<void> => {
      for (const [i, row] of work) {
        signal?.throwIfAborted();
        const start = Date.now();

        const update = (patch: Partial<Row>): void => {
          Object.assign(row, patch);
          notify();
        };

        try {
          const {text, usage, ...meta} = await perform(row.input, {...options, update});
          contents[i] = text;

          if (usage) {
            calls.push(usage);
          }

          Object.assign(row, meta);

          if (row.cloneError) {
            row.note = ['Clone unavailable; showing the web page.', row.note]
              .filter(Boolean)
              .join(' ');
          }

          if (row.title) {
            row.title = row.title.replaceAll(/\s+/g, ' ').trim().slice(0, 250);
          }

          row.chars = text.length;
        } catch (err) {
          signal?.throwIfAborted();
          row.error = message(err).slice(0, 1200);
          contents[i] = `Error: ${row.error}`;
        }

        row.ms = Date.now() - start;
        delete row.status;
        notify();
      }
    };

    await Promise.all(Array.from({length: Math.min(concurrency, rows.length)}, worker));
    signal?.throwIfAborted();
    const {text, output} = await format(rows, contents, options, searching);

    return {
      content: [part(text)],
      details: {rows, searching, output},
      isError: rows.every(row => row.error),
      ...(calls.length > 0 ? {usage: usageFor(calls)} : {}),
    };
  };
