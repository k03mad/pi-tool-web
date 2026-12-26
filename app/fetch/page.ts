import {Worker} from 'node:worker_threads';

import {jina} from '../engines/jina.ts';
import {download} from '../lib/storage.ts';
import {message, type Options, type Result} from '../lib/types.ts';

import {github} from './github.ts';

const stripImages = (text: string): string =>
  text.replaceAll(/data:[\w/+.-]+;base64,[A-Za-z0-9+/=]{200,}/g, 'data:(omitted)');

const length = (text: string): number =>
  text
    .replaceAll(/\]\([^\s)]*\)/g, ']')
    .replaceAll(/\s+/g, ' ')
    .trim().length;

const decode = (data: Buffer, type: string): string => {
  const charset =
    type.match(/charset=["']?([\w-]+)/)?.[1] ||
    data
      .subarray(0, 4096)
      .toString('latin1')
      .match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1];

  try {
    return new TextDecoder(charset || 'utf8').decode(data);
  } catch {
    return data.toString('utf8');
  }
};

// isolate Defuddle's console output so recoverable errors don't corrupt the terminal
const fallback = (
  source: string,
  base: string,
  signal: AbortSignal | undefined,
): Promise<{content: string; title: string} | null> =>
  new Promise((resolve, reject) => {
    signal?.throwIfAborted();

    const worker = new Worker(new URL('defuddle.js', import.meta.url), {
      workerData: {source, base},
      execArgv: [],
      stdout: true,
      stderr: true,
    });

    worker.stdout.resume();
    worker.stderr.resume();

    const stop = (): Promise<number> => worker.terminate();
    const timeout = setTimeout(stop, 10_000);

    signal?.addEventListener('abort', stop, {once: true});
    worker.once('message', resolve);
    worker.once('error', reject);

    worker.once('exit', () => {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', stop);
      resolve(null);
    });
  });

const htmlPage = async (
  source: string,
  origin: string,
  full: boolean,
  signal: AbortSignal | undefined,
): Promise<Result> => {
  const {parseHTML} = await import('linkedom');
  const {default: Turndown} = await import('turndown');
  const doc = parseHTML(source).document;
  let title = doc.querySelector('title')?.textContent?.trim();
  const script = Boolean(doc.querySelector('script'));
  const turn = new Turndown({headingStyle: 'atx', codeBlockStyle: 'fenced'});

  for (const node of doc.querySelectorAll('script,style,template,noscript')) {
    node.remove();
  }

  const base =
    URL.parse(doc.querySelector('base[href]')?.getAttribute('href') || '', origin)?.href ?? origin;

  const body = doc.querySelector('body') || doc;
  let text = '';

  if (!full) {
    try {
      const {Readability} = await import('@mozilla/readability');
      const article = new Readability(doc.cloneNode(true) as unknown as Document).parse();
      title = article?.title || title;
      text = article?.content ? turn.turndown(article.content) : '';
    } catch {
      text = '';
    }

    const visible = length(body.textContent || '');
    const extracted = length(text);

    if (text.length < 500 || extracted < visible / 2) {
      const alt = await fallback(source, base, signal).catch(() => null);
      signal?.throwIfAborted();

      if (
        alt &&
        alt.content.length >= 500 &&
        (text.length < 500 || length(alt.content) >= 1.5 * extracted)
      ) {
        text = alt.content;
        title ||= alt.title;
      }
    }
  }

  if (!text) {
    text = turn.turndown(doc.body?.innerHTML || doc.toString());
  }

  text = stripImages(text)
    .replaceAll(
      /(\]\()(?!https?:|#|mailto:|data:)([^)\s]+)/gi,
      (_, start: string, href: string) => start + (URL.parse(href, base)?.href ?? href),
    )
    .trim();

  const hint = 'May require JavaScript. Try mode: jina only for public, non-sensitive URLs.';

  if (!text && script) {
    throw new Error(`No readable content. ${hint}`);
  }

  const note = script && text.length < 500 ? `Little text extracted. ${hint}` : undefined;
  return {title, text, note};
};

const pageNumbers = (spec: string | undefined, total: number): number[] => {
  const selected = new Set<number>();

  for (const range of (spec ?? `1-${total}`).split(',')) {
    const match = range.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);

    if (!match) {
      throw new Error('Use PDF page numbers such as "1-3, 15"');
    }

    const from = Number(match[1]),
      to = Number(match[2] ?? match[1]);

    if (from < 1 || from > to || to > total) {
      throw new Error(`Invalid page range ${range.trim()}; PDF has ${total} pages`);
    }

    for (let i = from; i <= to; i++) {
      selected.add(i);
    }
  }

  return [...selected].toSorted((a, b) => a - b);
};

const pdfPage = async (
  {file, data}: {file: string | undefined; data: Buffer},
  {args, update, signal}: Options,
): Promise<Result> => {
  update({status: 'reading PDF'});
  const {getDocumentProxy} = await import('unpdf');
  signal?.throwIfAborted();
  const pdf = await getDocumentProxy(new Uint8Array(data), {verbosity: 0});

  try {
    const selected = pageNumbers(args.pages, pdf.numPages);
    const pages = `${selected.length}/${pdf.numPages} pages`;
    const blocks = [];
    let hasText = false;

    for (const number of selected) {
      signal?.throwIfAborted();
      const page = await pdf.getPage(number);
      const content = await page.getTextContent();

      const text = content.items
        .filter(i => 'str' in i)
        .map(i => i.str + (i.hasEOL ? '\n' : ''))
        .join('')
        .trim();

      hasText ||= Boolean(text);

      blocks.push(`<!-- page ${number} -->\n${text}`);
      page.cleanup();
    }

    const meta = await pdf.getMetadata().catch(() => null);
    const info = meta?.info as {Title?: unknown} | undefined;
    const title = typeof info?.Title === 'string' ? info.Title : '';
    const note = `${pages}. Original PDF: ${file}`;

    return {
      title,
      pages,
      note,
      text: hasText ? blocks.join('\n\n') : 'No text layer on selected pages (scanned PDF?)',
    };
  } finally {
    await pdf.loadingTask.destroy();
  }
};

export const fetchPage = async (input: string, options: Options): Promise<Result> => {
  const url = new URL(input);

  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('Only HTTP(S) URLs supported');
  }

  url.hash = '';
  const {args, signal, update} = options;

  if (args.mode === 'jina') {
    return jina(url, options);
  }

  const raw = args.mode === 'raw';

  if (!raw) {
    const result = await github(url, options);

    if (result) {
      return result;
    }
  }

  const entry = await download(url, options);
  const {file, data, kind, base, type, cached} = entry;
  signal?.throwIfAborted();
  update({cached, status: 'processing'});

  if (kind === 'pdf') {
    try {
      return {file, cached, ...(await pdfPage(entry, options))};
    } catch (err) {
      signal?.throwIfAborted();
      throw new Error(`${message(err)}. Original PDF: ${file}`, {cause: err});
    }
  }

  if (kind === 'binary') {
    const title = `${type.split(';')[0]} · ${Math.ceil(data.length / 1024)} KiB`;

    return {
      title,
      file,
      cached,
      text: '',
      note: `Saved to ${file}${type.startsWith('image/') ? '; use read to view it' : ''}`,
    };
  }

  const text = decode(data, type);

  if (!raw && type.includes('html')) {
    return {cached, ...(await htmlPage(text, base, args.mode === 'full', signal))};
  }

  const title = text.match(/^#[ \t]+([^\n]{1,250})$/m)?.[1]?.trim();
  return {cached, title, note: entry.httpError, text: raw ? text : stripImages(text)};
};
