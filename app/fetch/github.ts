import {spawn} from 'node:child_process';
import {rm, mkdtemp, readFile, readdir, realpath, stat} from 'node:fs/promises';
import paths from 'node:path';
import {createInterface} from 'node:readline';

import {withFileMutationQueue} from '@earendil-works/pi-coding-agent';

import {directory, hash, request, save} from '../lib/storage.ts';
import {
  ignoreMissing,
  missing,
  type Options,
  type Result,
  status as httpStatus,
} from '../lib/types.ts';

interface Repository {
  owner: string;
  repo: string;
  slug: string;
  parts: string[];
  blob: boolean;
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
type Progress = (status: string) => void;
type Git = (args: string[], cwd?: string, progress?: Progress) => Promise<string>;

const reserved = new Set(
  'orgs settings features marketplace topics sponsors apps login search explore collections trending notifications pulls issues users'.split(
    ' ',
  ),
);

const part = /^\.?[a-z0-9_][a-z0-9_.-]*$/i;

const gitPhase =
  /^(?:remote: )?(Counting objects|Compressing objects|Receiving objects|Unpacking objects|Resolving deltas|Updating files): +(\d{1,3}%)/;

const transfer = /, ([\d.]+ (?:bytes|[KMGT]iB))(?: \| ([\d.]+ (?:bytes|[KMGT]iB)\/s))?/;

const run = (
  cmd: string,
  args: string[],
  signal: AbortSignal,
  cwd?: string,
  progress?: Progress,
): Promise<string> => {
  signal.throwIfAborted();

  return new Promise((resolve, reject) => {
    const group = process.platform !== 'win32';

    const child = spawn(cmd, args, {
      cwd,
      detached: group,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        ...(progress && {LC_ALL: 'C'}),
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

    let phase: string | undefined;
    let lastUpdate = 0;

    createInterface({input: child.stderr, crlfDelay: Infinity}).on('line', line => {
      const match = gitPhase.exec(line);

      if (!progress || !match?.[1]) {
        err = `${err}${line}\n`.slice(-600);
        return;
      }

      const now = performance.now();

      if (
        signal.aborted ||
        (phase === match[1] && now - lastUpdate < 200 && !line.includes('done.'))
      ) {
        return;
      }

      phase = match[1];
      lastUpdate = now;
      const [, size, speed] = transfer.exec(line) ?? [];
      progress([`${phase.toLowerCase()} ${match[2]}`, size, speed].filter(Boolean).join(' · '));
    });

    child.on('error', reject);

    child.on('close', code => {
      signal.removeEventListener('abort', stop);

      if (signal.aborted) {
        reject(signal.reason);
      } else if (code === 0) {
        resolve(out);
      } else {
        const message = err.trim().replaceAll(/https?:\/\/[^\s/]+@/gi, 'https://');
        reject(Object.assign(new Error(message || `${cmd} failed`), {code}));
      }
    });
  });
};

const gh = async (args: string[], signal: AbortSignal): Promise<string | undefined> => {
  try {
    return await run('gh', args, signal);
  } catch (err) {
    signal.throwIfAborted();

    const status = err instanceof Error && /\(HTTP (\d{3})\)/.exec(err.message)?.[1];

    if (status) {
      throw Object.assign(err, {status: Number(status)});
    }

    // use anonymous HTTP only when gh is missing or requires login (exit 4)
    if (missing(err) || (err instanceof Error && 'code' in err && err.code === 4)) {
      return;
    }

    throw err;
  }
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

  return {slug, owner, repo, parts, blob: kind === 'blob'};
};

const matchingRef = (parts: string[], names: string[]): string | undefined => {
  const target = parts.join('/');

  return names
    .filter(name => target === name || target.startsWith(`${name}/`))
    .toSorted((a, b) => b.length - a.length)[0];
};

const refsFor = async (
  path: string,
  git: Git,
  remote: string,
  refresh: boolean | undefined,
  signal: AbortSignal,
): Promise<{head: string | undefined; names: string[]}> => {
  if (!refresh) {
    const raw = await readFile(path, 'utf8').catch(ignoreMissing);

    if (raw !== undefined) {
      return JSON.parse(raw);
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
  const index = paths.join(parent, `.${repo}.refs.json`);

  const git: Git = (params, cwd, progress) =>
    run('git', [...options, ...params], signal, cwd ?? parent, progress);

  return withFileMutationQueue(index, async () => {
    signal.throwIfAborted();
    update({status: `resolving ${slug}`});
    const refs = await refsFor(index, git, remote, args.refresh, signal);
    const ref = parts.length > 0 ? (matchingRef(parts, refs.names) ?? parts[0]) : refs.head;

    if (!ref || ref.startsWith('-')) {
      throw new Error('Invalid or missing GitHub ref');
    }

    const label = `${slug}@${ref}`;
    const prefix = `${repo}@${ref.replaceAll(/[^\w.-]/g, '_').slice(0, 60)}-${hash(ref).slice(0, 8)}`;
    const pointer = paths.join(parent, `.${prefix}.json`);
    const path = parts.slice(ref.split('/').length);

    if (!args.refresh) {
      const raw = await readFile(pointer, 'utf8').catch(ignoreMissing);

      if (raw !== undefined) {
        const name = JSON.parse(raw);

        if (name.startsWith(`${prefix}-`) && /^[\w.@-]+$/.test(name)) {
          const dir = paths.join(parent, name);
          const gitDir = await stat(paths.join(dir, '.git')).catch(ignoreMissing);

          if (gitDir?.isDirectory()) {
            return {dir, path, label, cached: true};
          }
        }
      }
    }

    const progress: Progress = status => update({status: `${label} · ${status}`});

    update({status: `cloning ${label}`});
    // Publish a fresh checkout only after success, keeping previous paths readable on refresh.
    const dir = await mkdtemp(paths.join(parent, `${prefix}-`));

    try {
      if (/^[a-f0-9]{40}$/i.test(ref)) {
        await git(['init', '-q'], dir);
        await git(['remote', 'add', 'origin', remote], dir);
        await git(['fetch', '--progress', '--depth=1', 'origin', ref], dir, progress);
        await git(['checkout', '--progress', '--detach', 'FETCH_HEAD'], dir, progress);
      } else {
        const clone = ['clone', '--progress', '--depth=1', '--single-branch', '--branch', ref];
        await git([...clone, '--', remote, dir], parent, progress);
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

interface Entry {
  type: string;
  name: string;
}

const contents = async (info: Repository, signal: AbortSignal): Promise<Result> => {
  const {slug, parts, blob} = info;

  const get = async (resource: string, raw = false): Promise<string> => {
    signal.throwIfAborted();
    const endpoint = `repos/${slug}/${resource}`;
    const accept = raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json';

    const response = await gh(['api', endpoint, '-H', `Accept: ${accept}`], signal);

    return (
      response ??
      request(`https://api.github.com/${endpoint}`, {headers: {Accept: accept}}, signal, 15)
    );
  };

  let ref = parts[0];

  const read = (file?: string): Promise<string> => {
    const path = parts.slice(ref?.split('/').length ?? 0);

    if (file) {
      path.push(file);
    }

    const endpoint = ['contents', ...path].map(p => encodeURIComponent(p)).join('/');
    const query = ref ? `?ref=${encodeURIComponent(ref)}` : '';
    return get(endpoint + query, blob || Boolean(file));
  };

  let data: string;

  try {
    data = await read();
  } catch (err) {
    if (!ref || httpStatus(err) !== 404 || parts.length <= (blob ? 2 : 1)) {
      throw err;
    }

    // Without ls-remote, a slash may belong to a branch or tag instead of the path.
    const prefix = encodeURIComponent(ref);

    const refs = await Promise.all(
      ['heads', 'tags'].map(async kind => {
        const rows: {ref: string}[] = JSON.parse(await get(`git/matching-refs/${kind}/${prefix}/`));
        return rows.map(row => row.ref.slice(`refs/${kind}/`.length));
      }),
    );

    ref = matchingRef(parts, refs.flat());

    if (!ref) {
      throw err;
    }

    data = await read();
  }

  const title = ref ? `${slug}@${parts.join('/')}` : slug;

  if (blob) {
    if (Buffer.byteLength(data) > 10 * 1024 * 1024) {
      throw new Error('File exceeds 10 MiB');
    }

    return {title, text: data.slice(0, 8000).includes('\0') ? `Binary file: ${title}` : data};
  }

  const entries: Entry[] = JSON.parse(data);

  if (!Array.isArray(entries)) {
    throw new TypeError('Expected a GitHub directory');
  }

  const names = entries.map(e => e.name + (e.type === 'dir' ? '/' : '')).toSorted();
  let text = `## Files\n${names.join('\n')}`;

  if (entries.length === 1000) {
    text += '\n(GitHub API lists at most 1,000 entries.)';
  }

  const readme = entries.find(e => e.type === 'file' && /^readme(\.|$)/i.test(e.name));

  if (readme) {
    try {
      text += `\n\n## ${readme.name}\n${await read(readme.name)}`;
    } catch {
      text += `\n\n${readme.name} unavailable.`;
    }
  }

  return {title, text};
};

const author = (row: Comment): string => row.author?.login || row.user?.login || '?';

const date = (row: Comment): string =>
  row.createdAt || row.created_at || row.submittedAt || row.submitted_at || '';

const thread = async ({slug, kind, number}: Thread, signal: AbortSignal): Promise<Result> => {
  const pr = kind === 'pull';
  const fields = `title,state,author,body,comments${pr ? ',reviews,files' : ''}`;
  let data: ThreadData;
  let note: string | undefined;

  const response = await gh(
    [pr ? 'pr' : 'issue', 'view', number, '-R', slug, '--json', fields],
    signal,
  );

  if (response === undefined) {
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

    const pageSize = 100;
    data = await get(`issues/${number}`);
    data.comments = await get(`issues/${number}/comments?per_page=${pageSize}`);

    if (pr) {
      data.reviews = await get(`pulls/${number}/reviews?per_page=${pageSize}`);
      data.files = await get(`pulls/${number}/files?per_page=${pageSize}`);
    }

    const limited = (['comments', 'reviews', 'files'] as const).filter(
      key => data[key]?.length === pageSize,
    );

    if (limited.length > 0) {
      note = `GitHub API: ${limited.join(', ')} may be incomplete (first ${pageSize} per list).`;
    }
  } else {
    data = JSON.parse(response);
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

  return {title: data.title, note, text: blocks.join('\n\n')};
};

export const github = (url: URL, options: Options): Promise<Result> | undefined => {
  const info = /^(www\.)?github\.com$/.test(url.hostname) ? location(url.pathname) : undefined;

  const deadline = (ms: number): AbortSignal => {
    const timeout = AbortSignal.timeout(ms);
    return options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  };

  if (options.args.mode === 'clone') {
    if (!info || 'number' in info) {
      throw new Error('Clone mode requires a GitHub repository, directory or file URL.');
    }

    return repository(info, {...options, signal: deadline(180_000)});
  }

  if (!info) {
    return;
  }

  if ('number' in info) {
    options.update({status: `reading ${info.slug}#${info.number}`});
    return thread(info, deadline(30_000));
  }

  options.update({status: `reading ${info.slug} via GitHub API`});
  return contents(info, deadline(15_000));
};
