import {spawn} from 'node:child_process';
import {rm, mkdtemp, readFile, readdir, realpath, stat} from 'node:fs/promises';
import paths from 'node:path';

import {withFileMutationQueue} from '@earendil-works/pi-coding-agent';

import {directory, hash, request, save} from './storage.ts';
import {missing, message, type Options, type Result} from './types.ts';

interface Repository {
  owner: string;
  repo: string;
  slug: string;
  parts: string[];
}
interface Thread {
  slug: string;
  kind: string;
  number: string;
}
interface Comment {
  author?: {login: string};
  user?: {login: string};
  state?: string;
  body?: string;
  createdAt?: string;
  created_at?: string;
  submittedAt?: string;
  submitted_at?: string;
}
interface ThreadData extends Comment {
  title: string;
  comments: Comment[];
  reviews?: Comment[];
  files?: {path?: string; filename?: string; additions: number; deletions: number}[];
}
type Git = (args: string[], cwd?: string) => Promise<string>;

const reserved = new Set(
  'orgs settings features marketplace topics sponsors apps login search explore collections trending notifications pulls issues users'.split(
    ' ',
  ),
);

const part = /^\.?[a-z0-9_][a-z0-9_.-]*$/i;

const run = (cmd: string, args: string[], signal: AbortSignal, cwd?: string): Promise<string> => {
  signal.throwIfAborted();

  return new Promise((resolve, reject) => {
    const group = process.platform !== 'win32';

    const child = spawn(cmd, args, {
      cwd,
      detached: group,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0',
        GH_PROMPT_DISABLED: '1',
        GH_HOST: 'github.com',
        GIT_LFS_SKIP_SMUDGE: '1',
      },
    });

    const stop = (): void => {
      try {
        if (group && child.pid) {
          process.kill(-child.pid, 'SIGKILL');
        } else {
          child.kill('SIGKILL');
        }
      } catch {}
    };

    signal.addEventListener('abort', stop, {once: true});

    let err = '',
      out = '';

    child.stdout.setEncoding('utf8').on('data', chunk => {
      out += chunk;

      if (out.length > 20 * 1024 * 1024) {
        stop();
      }
    });

    child.stderr.setEncoding('utf8').on('data', chunk => {
      err = (err + chunk).slice(-600);
    });

    child.on('error', error => reject(Object.assign(error, {cmd})));

    child.on('close', code => {
      signal.removeEventListener('abort', stop);

      if (signal.aborted) {
        reject(signal.reason);
      } else if (code === 0) {
        resolve(out);
      } else {
        reject(
          Object.assign(
            new Error(
              err.trim().replaceAll(/https?:\/\/[^\s/]+@/gi, 'https://') || `${cmd} failed`,
            ),
            {cmd},
          ),
        );
      }
    });
  });
};

const location = (pathname: string): Repository | Thread | undefined => {
  const [owner, name, kind, ...rest] = pathname.split('/').filter(Boolean);
  const repo = name?.replace(/\.git$/, '');

  if (!owner || !repo || !part.test(owner) || !part.test(repo) || reserved.has(owner)) {
    return;
  }

  const slug = `${owner}/${repo}`;

  if (kind && ['issues', 'pull'].includes(kind) && rest[0] && /^\d+$/.test(rest[0])) {
    return {slug, kind, number: rest[0]};
  }

  if (kind && !['tree', 'blob'].includes(kind)) {
    return;
  }

  const parts = rest.flatMap(value => decodeURIComponent(value).split('/'));

  if (
    parts.some(
      p => !p || p === '.' || p === '..' || /[\\\p{Cc}:]/u.test(p) || p.toLowerCase() === '.git',
    )
  ) {
    throw new Error('Invalid GitHub path');
  }

  return {slug, owner, repo, parts};
};

const refsFor = async (
  path: string,
  git: Git,
  remote: string,
  refresh: boolean | undefined,
  signal: AbortSignal,
): Promise<{head: string | undefined; names: string[]}> => {
  if (!refresh) {
    try {
      return JSON.parse(await readFile(path, 'utf8'));
    } catch (err) {
      if (!missing(err)) {
        throw err;
      }
    }
  }

  const output = await git([
    'ls-remote',
    '--symref',
    remote,
    'HEAD',
    'refs/heads/*',
    'refs/tags/*',
  ]);

  const refs = {head: output.match(/^ref: refs\/heads\/(.+)\tHEAD$/m)?.[1], names: [] as string[]};

  for (const [, ref] of output.matchAll(/\trefs\/(?:heads|tags)\/(.+)$/gm)) {
    if (ref && !ref.endsWith('^{}')) {
      refs.names.push(ref);
    }
  }

  await save(path, JSON.stringify(refs), signal);
  return refs;
};

const checkout = async (
  info: Repository,
  {root, args, signal, update}: Options & {signal: AbortSignal},
): Promise<{dir: string; path: string[]; label: string; cached: boolean}> => {
  const {owner, repo, slug, parts} = info;
  const parent = paths.join(root, 'repos', owner);
  await directory(parent);
  const remote = `https://github.com/${slug}.git`;
  const options = ['-c', 'credential.https://github.com.helper=!gh auth git-credential'];
  const git: Git = (params, cwd = parent) => run('git', [...options, ...params], signal, cwd);
  const index = paths.join(parent, `.${repo}.refs.json`);

  return withFileMutationQueue(index, async () => {
    signal.throwIfAborted();
    update({status: `resolving ${slug}`});
    const refs = await refsFor(index, git, remote, args.refresh, signal);
    const target = parts.join('/');
    let ref = refs.head;

    if (parts.length > 0) {
      ref =
        refs.names
          .filter(name => target === name || target.startsWith(`${name}/`))
          .toSorted((a, b) => b.length - a.length)[0] || parts[0];
    }

    if (!ref || ref.startsWith('-')) {
      throw new Error('Invalid or missing GitHub ref');
    }

    const label = `${slug}@${ref}`;
    const prefix = `${repo}@${ref.replaceAll(/[^\w.-]/g, '_').slice(0, 60)}-${hash(ref).slice(0, 8)}`;
    const pointer = paths.join(parent, `.${prefix}.json`);
    const path = parts.slice(ref.split('/').length);

    if (!args.refresh) {
      try {
        const name = JSON.parse(await readFile(pointer, 'utf8'));

        if (name.startsWith(`${prefix}-`) && /^[\w.@-]+$/.test(name)) {
          const dir = paths.join(parent, name);

          const gitDir = await stat(paths.join(dir, '.git'));

          if (gitDir.isDirectory()) {
            return {dir, path, label, cached: true};
          }
        }
      } catch (err) {
        if (!missing(err)) {
          throw err;
        }
      }
    }

    update({status: `cloning ${label}`});
    // Publish a fresh checkout only after success, keeping previous paths readable on refresh.
    const dir = await mkdtemp(paths.join(parent, `${prefix}-`));

    try {
      if (/^[a-f0-9]{40}$/i.test(ref)) {
        await git(['init', '-q'], dir);
        await git(['remote', 'add', 'origin', remote], dir);
        await git(['fetch', '--depth=1', 'origin', ref], dir);
        await git(['checkout', '--detach', 'FETCH_HEAD'], dir);
      } else {
        await git(['clone', '--depth=1', '--single-branch', '--branch', ref, '--', remote, dir]);
      }

      await save(pointer, JSON.stringify(paths.relative(parent, dir)), signal);
      return {dir, path, label, cached: false};
    } catch (err) {
      await rm(dir, {recursive: true, force: true}).catch(() => null);
      throw err;
    }
  });
};

const within = async (dir: string, path: string): Promise<string> => {
  const actual = await realpath(path);
  const rel = paths.relative(await realpath(dir), actual);

  if (
    paths.isAbsolute(rel) ||
    rel.split(paths.sep).some(p => p === '..' || p.toLowerCase() === '.git')
  ) {
    throw new Error('Path outside checkout');
  }

  return actual;
};

const repository = async (
  info: Repository,
  options: Options & {signal: AbortSignal},
): Promise<Result> => {
  const {dir, path, label, cached} = await checkout(info, options);
  const file = await within(dir, paths.join(dir, ...path));
  const entry = await stat(file);

  const result = {
    title: [label, ...path].join('/'),
    repo: label,
    cached,
    file: dir,
    note: `Shallow clone: ${dir}. Use read, ls and rg there.`,
  };

  if (entry.isFile()) {
    if (entry.size > 10 * 1024 * 1024) {
      return {...result, text: `Large file: ${file}`};
    }

    const data = await readFile(file, {signal: options.signal});

    return {
      ...result,
      text: data.subarray(0, 8000).includes(0) ? `Binary file: ${file}` : data.toString('utf8'),
    };
  }

  if (!entry.isDirectory()) {
    throw new Error('Not a regular file or directory');
  }

  const files = await readdir(file, {withFileTypes: true});
  const entries = files.filter(e => e.name !== '.git');
  const lines = entries.map(e => e.name + (e.isDirectory() ? '/' : '')).toSorted();
  const readme = entries.find(e => e.isFile() && /^readme(\.|$)/i.test(e.name));
  let text = `## Files\n${lines.join('\n')}`;

  if (readme) {
    const readmePath = await within(dir, paths.join(file, readme.name));

    const readmeInfo = await stat(readmePath);

    if (readmeInfo.size <= 10 * 1024 * 1024) {
      text += `\n\n## ${readme.name}\n${await readFile(readmePath, {encoding: 'utf8', signal: options.signal})}`;
    }
  }

  return {...result, text};
};

const author = (row: Comment): string => row.author?.login || row.user?.login || '?';

const date = (row: Comment): string =>
  row.createdAt || row.created_at || row.submittedAt || row.submitted_at || '';

const thread = async ({slug, kind, number}: Thread, signal: AbortSignal): Promise<Result> => {
  const pr = kind === 'pull';
  const fields = `title,state,author,body,comments${pr ? ',reviews,files' : ''}`;
  let data: ThreadData;

  try {
    data = JSON.parse(
      await run('gh', [pr ? 'pr' : 'issue', 'view', number, '-R', slug, '--json', fields], signal),
    );
  } catch {
    signal.throwIfAborted();
    const headers = {Accept: 'application/vnd.github+json'};

    const get = async <T>(path: string): Promise<T> => {
      try {
        return JSON.parse(
          await request(`https://api.github.com/repos/${slug}/${path}`, {headers}, signal, 30),
        );
      } catch (err) {
        if (err instanceof Error && 'status' in err) {
          throw new Error(`GitHub HTTP ${err.status}`, {cause: err});
        }

        throw err;
      }
    };

    data = await get(`issues/${number}`);
    data.comments = await get(`issues/${number}/comments?per_page=100`);

    if (pr) {
      data.reviews = await get(`pulls/${number}/reviews?per_page=100`);
      data.files = await get(`pulls/${number}/files?per_page=100`);
    }
  }

  const blocks = [
    `**${pr ? 'PR' : 'Issue'} #${number}** · ${data.state} · @${author(data)}`,
    data.body || '(no description)',
  ];

  if (data.files?.length) {
    blocks.push(
      `## Files\n${data.files
        .map(f => `${f.path || f.filename} (+${f.additions} −${f.deletions})`)
        .join('\n')}`,
    );
  }

  const comments = [...(data.comments || []), ...(data.reviews || [])].toSorted((a, b) =>
    date(a).localeCompare(date(b)),
  );

  for (const row of comments) {
    blocks.push(
      `### @${author(row)} · ${date(row).slice(0, 10)} ${row.state || ''}\n${row.body || ''}`,
    );
  }

  if (pr) {
    blocks.push(`Diff: gh pr diff ${number} -R ${slug}`);
  }

  return {title: data.title, text: blocks.join('\n\n')};
};

export const github = async (url: URL, options: Options): Promise<Result | undefined> => {
  const info = location(url.pathname);

  if (!info) {
    return;
  }

  const timeout = AbortSignal.timeout('number' in info ? 30_000 : 180_000);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;

  if ('number' in info) {
    options.update({status: `reading ${info.slug}#${info.number}`});
    return thread(info, signal);
  }

  try {
    return await repository(info, {...options, signal});
  } catch (err) {
    signal.throwIfAborted();

    if (!(err instanceof Error && 'cmd' in err && err.cmd === 'git')) {
      throw err;
    }

    options.update({cloneError: message(err)});
  }

  return undefined;
};
