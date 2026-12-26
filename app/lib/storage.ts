import {hash as digest, randomUUID} from 'node:crypto';
import {mkdir, readFile, rename, unlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import paths from 'node:path';

import type {ExtensionContext} from '@earendil-works/pi-coding-agent';

import {ignoreMissing, missing, type Options} from './types.ts';

export const hash = (value: string | Buffer): string => digest('sha256', value, 'hex').slice(0, 20);

export const directory = (path: string): Promise<string | undefined> =>
  mkdir(path, {recursive: true, mode: 0o700});

export const sessionDir = (ctx: ExtensionContext): string => {
  const sessionId = ctx.sessionManager.getSessionId();
  const id = /^[a-z0-9][\w.-]*$/i.test(sessionId) ? sessionId : hash(sessionId);
  return paths.join(process.env['PI_SESSION_TEMP'] || paths.join(tmpdir(), id), 'tool-web');
};

export const save = async (
  path: string,
  data: string | Buffer,
  signal: AbortSignal | undefined,
): Promise<string> => {
  await directory(paths.dirname(path));
  const temp = `${path}.${randomUUID()}.tmp`;

  try {
    await writeFile(temp, data, {signal, mode: 0o600, flag: 'wx'});
    await rename(temp, path);
  } catch (err) {
    await unlink(temp).catch(() => null);
    throw err;
  }

  return path;
};

const readBody = async (res: Response, mb: number): Promise<Buffer> => {
  const max = mb * 1024 * 1024;

  if (Number(res.headers.get('content-length')) > max) {
    await res.body?.cancel();
    throw new Error(`Response exceeds ${mb} MiB`);
  }

  const chunks = [];
  let length = 0;

  for await (const chunk of res.body ?? []) {
    length += chunk.length;

    if (length > max) {
      throw new Error(`Response exceeds ${mb} MiB`);
    }

    chunks.push(chunk);
  }

  return Buffer.concat(chunks, length);
};

export const request = async (
  url: string,
  options: RequestInit,
  signal: AbortSignal | undefined,
  seconds = 20,
): Promise<string> => {
  const deadline = AbortSignal.timeout(seconds * 1000);

  const res = await fetch(url, {
    ...options,
    signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
  });

  if (!res.ok) {
    await res.body?.cancel();
    throw Object.assign(new Error(`HTTP ${res.status} ${res.statusText}`.trim()), {
      status: res.status,
      retryAfter: res.headers.get('retry-after'),
    });
  }

  const body = await readBody(res, 10);
  return body.toString('utf8');
};

export const cacheableURL = (url: URL): boolean => {
  const local =
    /^(?:127\.|0\.0\.0\.0$|\[::1\]$|\[::ffff:7f[\da-f]{2}:)|(?:^|\.)localhost\.?$/i.test(
      url.hostname,
    );

  const thread =
    /^(www\.)?github\.com$/.test(url.hostname) &&
    /^\/[^/]+\/[^/]+\/(issues|pull)\/\d+/.test(url.pathname);

  return !local && !thread;
};

interface Download {
  type: string;
  kind: 'text' | 'binary' | 'pdf';
  base: string;
  file: string | undefined;
  data: Buffer;
  cached: boolean;
  httpError?: string | undefined;
}

const markdown =
  'text/markdown,text/html;q=0.9,application/xhtml+xml;q=0.9,application/xml;q=0.8,*/*;q=0.7';

const html = 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8';

export const download = async (
  url: URL,
  {root, args, signal, update}: Options,
): Promise<Download> => {
  const mode = args.mode ?? 'clean';
  const accept = mode === 'full' ? html : markdown;
  const key = hash(`${mode}:${url.href}`);
  const meta = paths.join(root, 'pages', `${key}.json`);
  const cacheable = cacheableURL(url);

  if (cacheable && !args.refresh) {
    try {
      const entry = JSON.parse(await readFile(meta, 'utf8'));

      if (/^[a-f0-9]{20}-[a-f0-9]{20}\.[a-z0-9]+$/.test(entry.name)) {
        const file = paths.join(root, entry.kind === 'text' ? 'pages' : 'files', entry.name);
        const data = await readFile(file, {signal});
        return {...entry, file, data, cached: true};
      }
    } catch (err) {
      if (!missing(err) && !(err instanceof SyntaxError)) {
        throw err;
      }
    }
  }

  update({status: 'downloading'});
  const timer = new AbortController();
  const start = Date.now();
  const abort = (): void => timer.abort(new Error('Download timed out'));

  let timeout = setTimeout(
    abort,
    /\.(pdf|png|jpe?g|gif|webp|zip|gz|mp[34])$/i.test(url.pathname) ? 60_000 : 30_000,
  );

  try {
    const res = await fetch(url, {
      headers: {
        'Accept': mode === 'raw' ? '*/*' : accept,
        'User-Agent': 'pi-tool-web/0.1',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      signal: signal ? AbortSignal.any([signal, timer.signal]) : timer.signal,
    });

    const final = new URL(res.url || url);
    const type = (res.headers.get('content-type') || '').toLowerCase();
    const mime = type.split(';')[0]?.trim() ?? '';
    const challenge = res.headers.get('cf-mitigated') === 'challenge';

    if (challenge || (!res.ok && mode !== 'raw')) {
      await res.body?.cancel();
      throw new Error(
        challenge ? 'Cloudflare challenge' : `HTTP ${res.status} ${res.statusText}`.trim(),
      );
    }

    const pdf =
      mime === 'application/pdf' || (!mime.includes('html') && /\.pdf$/i.test(final.pathname));

    const text = !mime || /^text\/|json|xml|javascript|yaml|toml|csv/.test(mime);
    let kind: Download['kind'] = text ? 'text' : 'binary';

    if (pdf) {
      kind = 'pdf';
    }

    if (kind !== 'text') {
      clearTimeout(timeout);
      timeout = setTimeout(abort, Math.max(1, 60_000 - (Date.now() - start)));
    }

    const data = await readBody(res, kind === 'text' ? 10 : 100);

    const ext = {text: 'body', pdf: 'pdf', binary: mime.match(/\/([a-z0-9]{1,6})$/)?.[1] || 'bin'}[
      kind
    ];

    const name = `${key}-${hash(data)}.${ext}`;
    const noStore = /(?:^|,)\s*no-store\s*(?:,|$)/i.test(res.headers.get('cache-control') ?? '');
    const persist = res.ok && cacheable && !noStore && cacheableURL(final);

    if (noStore && cacheable && args.refresh) {
      await unlink(meta).catch(ignoreMissing);
    }

    const file =
      persist || kind !== 'text'
        ? await save(paths.join(root, kind === 'text' ? 'pages' : 'files', name), data, signal)
        : undefined;

    const entry = {type, kind, name, base: final.href};

    if (persist) {
      await save(meta, JSON.stringify(entry), signal);
    }

    return {
      ...entry,
      kind,
      file,
      data,
      cached: false,
      httpError: res.ok ? undefined : `HTTP ${res.status}`,
    };
  } finally {
    clearTimeout(timeout);
  }
};
