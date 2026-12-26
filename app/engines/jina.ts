import {lookup} from 'node:dns/promises';
import {readFile} from 'node:fs/promises';
import {BlockList} from 'node:net';
import paths from 'node:path';

import {cacheableURL, hash, request, save} from '../lib/storage.ts';
import {missing, type Result, type Options, status} from '../lib/types.ts';

const nonPublic = new BlockList();

for (const subnet of [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.0.0.0/24',
  '192.0.2.0/24',
  '192.168.0.0/16',
  '198.18.0.0/15',
  '198.51.100.0/24',
  '203.0.113.0/24',
  '224.0.0.0/3',
]) {
  const [addr, bits] = subnet.split('/');

  if (addr) {
    nonPublic.addSubnet(addr, Number(bits));
  }
}

const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
nonPublic.addSubnet('2001:db8::', 32, 'ipv6');

const checkPublic = async (url: URL, blocked: string[]): Promise<void> => {
  const host = url.hostname.replace(/\.+$/, '').replaceAll(/^\[|\]$/g, '');
  const internal = /(^|\.)(localhost|local|internal|intranet|lan|corp|home\.arpa)$/i;

  const sensitive =
    /(?:token|secret|password|signature|api[-_]?key|^(key|auth|code|sig|session|jwt|cookie)$)/i;

  if (url.username || url.password || [...url.searchParams.keys()].some(k => sensitive.test(k))) {
    throw new Error('Do not send credentials or signed URLs to Jina Reader');
  }

  if (
    blocked.some(domain => host === domain || host.endsWith(`.${domain}`)) ||
    internal.test(host) ||
    (!host.includes('.') && !host.includes(':'))
  ) {
    throw new Error('Jina Reader requires a public URL');
  }

  const addresses = await lookup(host, {all: true});

  if (
    addresses.length === 0 ||
    addresses.some(({address, family}) =>
      family === 6
        ? !globalV6.check(address, 'ipv6') || nonPublic.check(address, 'ipv6')
        : nonPublic.check(address),
    )
  ) {
    throw new Error('Jina Reader requires a public address');
  }
};

export const jina = async (
  url: URL,
  {root, args, signal, update, settings}: Options,
): Promise<Result> => {
  if (args.pages) {
    throw new Error('Use the default mode to select PDF pages');
  }

  const path = paths.join(root, 'pages', `jina-${hash(url.href)}.json`);
  const cacheable = cacheableURL(url);

  if (cacheable && !args.refresh) {
    try {
      const page = JSON.parse(await readFile(path, {encoding: 'utf8', signal}));
      return {title: page.title, text: page.text, cached: true};
    } catch (err) {
      if (!missing(err) && !(err instanceof SyntaxError)) {
        throw err;
      }
    }
  }

  update({status: 'rendering with Jina Reader'});
  await checkPublic(url, settings.jinaBlockedDomains);
  signal?.throwIfAborted();

  const key = process.env['JINA_API_KEY']?.trim();

  const headers = {
    'Accept': 'application/json',
    'DNT': '1',
    'X-Engine': 'browser',
    ...(key && {Authorization: `Bearer ${key}`}),
    ...(args.refresh && {'X-No-Cache': 'true'}),
  };

  const raw = await request(
    `https://r.jina.ai/${url.href}`,
    {headers, redirect: 'error'},
    signal,
    30,
  ).catch((err: unknown) => {
    if (status(err) === 401) {
      const hint = key ? 'Check JINA_API_KEY.' : 'Set JINA_API_KEY or use the default mode.';
      throw new Error(`Jina Reader: HTTP 401. ${hint}`, {cause: err});
    }

    throw err;
  });

  const {code, data, message} = JSON.parse(raw);

  if (code !== 200 || typeof data?.content !== 'string' || !data.content.trim()) {
    throw new Error(message || 'Jina Reader returned no content');
  }

  const page = {title: data.title, text: data.content};

  if (cacheable) {
    await save(path, JSON.stringify(page), signal);
  }

  return page;
};
