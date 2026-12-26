import assert from 'node:assert/strict';
import children from 'node:child_process';
import fs, {mkdir, readdir, readFile, rm, symlink, truncate, writeFile} from 'node:fs/promises';
import {syncBuiltinESMExports} from 'node:module';
import path from 'node:path';
import {PassThrough} from 'node:stream';
import {test, type TestContext} from 'node:test';

import {github} from '../../app/fetch/github.ts';
import {fetchPage} from '../../app/fetch/page.ts';
import {options, respond, temporary} from '../helpers.ts';

type Options = ReturnType<typeof options>;

const repo = 'https://github.com/org/demo';

interface Reply {
  out?: string;
  err?: string;
  code?: number;
  pid?: number;
  abort?: AbortController;
}

const commands = (
  t: TestContext,
  ...replies: Reply[]
): {calls: string[][]; directories: (string | undefined)[]} => {
  const calls: string[][] = [];
  const directories: (string | undefined)[] = [];

  const spawn = t.mock.method(
    children,
    'spawn',
    (name: string, args: string[], {cwd}: {cwd?: string}) => {
      calls.push([name, ...args]);
      directories.push(cwd);
      const reply = replies.shift();
      assert.ok(reply, `Unexpected command: ${name} ${args.join(' ')}`);

      const child = Object.assign(new children.ChildProcess(), {
        stdout: new PassThrough(),
        stderr: new PassThrough(),
        pid: reply.pid,
        kill: () => child.emit('close', null),
      });

      queueMicrotask(() => {
        reply.abort?.abort();
        child.stderr.once('end', () => child.emit('close', reply.code ?? 0));
        child.stderr.end(reply.err ?? '');
        child.stdout.end(reply.out ?? '');
      });

      return child;
    },
  );

  syncBuiltinESMExports();

  t.after(() => {
    spawn.mock.restore();
    syncBuiltinESMExports();
  });

  return {calls, directories};
};

const read = (suffix: string, opts: Options): ReturnType<typeof fetchPage> => {
  const result = github(new URL(repo + suffix), opts);
  assert.ok(result);
  return result;
};

const notFound = {code: 1, err: 'Not Found (HTTP 404)'};
const unauthenticated = {code: 4};

const refs = {
  out: 'ref: refs/heads/main\tHEAD\n1\trefs/heads/main\n2\trefs/heads/topic\n3\trefs/heads/topic/v2\n4\trefs/tags/v1^{}\n',
};

const clone = async (t: TestContext): Promise<Options> => {
  const opts = options(await temporary(t));
  opts.args.mode = 'clone';
  return opts;
};

for (const suffix of [
  '',
  '/org',
  '/org/+bad',
  '/+bad/repo',
  '/settings/profile',
  '/org/demo/issues',
  '/org/demo/pull/abc',
  '/org/demo/releases',
]) {
  test(`leaves unsupported GitHub route /${suffix.slice(1)} to the regular fetcher`, () => {
    const opts = options('');

    assert.equal(github(new URL(`https://github.com${suffix}`), opts), undefined);
  });
}

test('leaves unrelated sites to the regular fetcher', () => {
  const opts = options('');

  assert.equal(github(new URL('https://other.org/org/demo'), opts), undefined);
});

test('requires GitHub for clone mode', () => {
  const opts = options('');

  opts.args.mode = 'clone';

  assert.throws(() => github(new URL(`${repo}/pull/3`), opts), /Clone mode/u);
});

for (const filename of ['a%2F%2Fb', 'a%2F.%2Fb', 'a%2F..%2Fb', 'a%5Cb', '.Git']) {
  test(`rejects unsafe GitHub path ${filename}`, () => {
    const opts = options('');

    opts.args.mode = 'clone';

    assert.throws(
      () => github(new URL(`${repo}/blob/main/${filename}`), opts),
      /Invalid GitHub path/u,
    );
  });
}

test('fetches a sorted directory and raw README through gh instead of downloading HTML', async t => {
  const entries = [
    {type: 'file', name: 'readme.md'},
    {type: 'dir', name: 'app'},
  ];

  const {calls} = commands(t, {out: JSON.stringify(entries)}, {out: 'Hello'});
  respond(t);
  const opts = options(await temporary(t));
  opts.signal = t.signal;

  const page = await fetchPage('https://www.github.com/org/demo.git', opts);

  assert.equal(page.title, 'org/demo');
  assert.equal(page.text, '## Files\napp/\nreadme.md\n\n## readme.md\nHello');

  assert.deepEqual(calls[1], [
    'gh',
    'api',
    'repos/org/demo/contents/readme.md',
    '-H',
    'Accept: application/vnd.github.raw+json',
  ]);
});

test('reports truncated directories without a README', async t => {
  const entries = Array.from({length: 1000}, (_, i) => ({
    name: i === 0 ? 'README' : `file${i}`,
    type: 'file',
  }));

  commands(t, {out: JSON.stringify(entries)}, notFound);
  const opts = options('');

  const result = await read('/tree/main', opts);

  assert.match(result.text, /1,000 entries/u);
  assert.match(result.text, /README unavailable/u);
});

test('rejects non-directory responses', async t => {
  commands(t, {out: '{}'});

  const opts = options('');

  await assert.rejects(read('/tree/main/file', opts), /Expected a GitHub directory/u);
});

test('shows an empty directory', async t => {
  commands(t, {out: '[]'});
  const opts = options('');

  const empty = await read('/tree/main/empty', opts);

  assert.equal(empty.text, '## Files\n');
});

test('selects the longest matching slash-containing ref', async t => {
  const heads = [{ref: 'refs/heads/topic/v2'}, {ref: 'refs/heads/topic/v2/docs'}];
  const {calls} = commands(t, notFound, {out: JSON.stringify(heads)}, {out: '[]'}, {out: 'Hello'});
  const opts = options('');

  const result = await read('/blob/topic/v2/docs/a%20b', opts);

  assert.equal(result.title, 'org/demo@topic/v2/docs/a b');
  assert.equal(result.text, 'Hello');
  assert.equal(calls[3]?.[2], 'repos/org/demo/contents/a%20b?ref=topic%2Fv2%2Fdocs');
});

test('reports a missing slash-containing ref', async t => {
  commands(t, notFound, {out: '[]'}, {out: '[]'});

  const opts = options('');

  await assert.rejects(read('/tree/topic/v3', opts), {status: 404});
});

test('reports a missing blob', async t => {
  commands(t, notFound);

  const opts = options('');

  await assert.rejects(read('/blob/main/file', opts), {status: 404});
});

test('reports a missing tree', async t => {
  commands(t, notFound);

  const opts = options('');

  await assert.rejects(read('/tree/main', opts), {status: 404});
});

test('hides binary blob contents', async t => {
  commands(t, {out: 'data\0secret'});
  const opts = options('');

  const binary = await read('/blob/main/data', opts);

  assert.equal(binary.text, 'Binary file: org/demo@main/data');
});

test('rejects blobs larger than ten MiB', async t => {
  commands(t, {out: 'x'.repeat(10 * 1024 * 1024 + 1)});

  const opts = options('');

  await assert.rejects(read('/blob/main/big', opts), /exceeds 10 MiB/u);
});

test('rejects excessive command output', async t => {
  commands(t, {out: 'x'.repeat(20 * 1024 * 1024 + 1)});

  const opts = options('');

  await assert.rejects(read('/blob/main/huge', opts), /gh failed/u);
});

test('uses the anonymous API when gh lacks authentication', async t => {
  commands(t, unauthenticated);
  const takeRequest = respond(t, new Response('hello'));
  const opts = options('');

  const file = await read('/blob/main/file', opts);

  assert.equal(file.text, 'hello');
  assert.equal(takeRequest().url, 'https://api.github.com/repos/org/demo/contents/file?ref=main');
});

test('redacts credentials from gh failures', async t => {
  commands(t, {code: 1, err: 'failed: https://test@github.com/org/demo'});
  respond(t);

  const opts = options('');

  await assert.rejects(read('', opts), {message: 'failed: https://github.com/org/demo'});
});

test('does not retry a forbidden request anonymously', async t => {
  commands(t, {code: 1, err: 'Denied (HTTP 403)'});
  respond(t);

  const opts = options('');

  await assert.rejects(read('/blob/topic/v2/file', opts), {status: 403});
});

test('renders a closed CLI issue', async t => {
  commands(t, {out: JSON.stringify({state: 'CLOSED'})});
  const opts = options('');

  const issue = await read('/issues/1', opts);

  assert.equal(issue.text, '**Issue #1** · CLOSED · @?\n\n(no description)');
});

test('orders CLI reviews alongside comments', async t => {
  const pr = {
    state: 'OPEN',
    title: 'Changes',
    author: {login: 'bob'},
    body: 'Details',
    files: [{path: 'app.ts', additions: 2, deletions: 1}],
    comments: [{createdAt: '2025-03-02', body: 'Later'}],
    reviews: [{submittedAt: '2025-03-01', state: 'APPROVED', body: 'Earlier'}],
  };

  const {calls} = commands(t, {out: JSON.stringify(pr)});
  const opts = options('');

  const result = await read('/pull/2', opts);

  assert.equal(calls[0]?.[1], 'pr');
  assert.match(result.text, /@bob/u);
  assert.match(result.text, /app\.ts \(\+2 −1\)/u);
  assert.ok(result.text.indexOf('Earlier') < result.text.indexOf('Later'));
  assert.ok(result.text.includes('Diff: gh pr diff 2 -R org/demo'));
});

test('flags incomplete review lists in anonymous pull requests', async t => {
  commands(t, unauthenticated);
  const data = {title: 'Fix', state: 'open', user: {login: 'alice'}};
  const comments = Array.from({length: 100}, () => ({created_at: '2025-02-02'}));

  respond(
    t,
    Response.json(data),
    Response.json(comments),
    Response.json([{submitted_at: '2025-02-01'}, {}]),
    Response.json([{filename: 'file', additions: 1, deletions: 0}]),
  );

  const opts = options('');

  const pr = await read('/pull/1', opts);

  assert.match(pr.text, /@alice/u);
  assert.match(pr.text, /file \(\+1 −0\)/u);
  assert.match(pr.note ?? '', /comments may be incomplete/u);
});

test('omits warnings for a complete anonymous issue', async t => {
  commands(t, unauthenticated);
  const data = {title: 'Fix', state: 'open', user: {login: 'alice'}};
  respond(t, Response.json(data), Response.json([]));
  const opts = options('');

  const issue = await read('/issues/2', opts);

  assert.equal(issue.note, undefined);
});

test('reports the anonymous GitHub status', async t => {
  commands(t, unauthenticated);
  respond(t, new Response(null, {status: 404}));

  const opts = options('');

  await assert.rejects(read('/issues/3', opts), /GitHub HTTP 404/u);
});

test('propagates network errors from anonymous requests', async t => {
  commands(t, unauthenticated);
  respond(t, new Error('Offline'));

  const opts = options('');

  await assert.rejects(read('/issues/4', opts), /Offline/u);
});

test('cancels the command group and does not fall back to HTTP on abort', async t => {
  const abort = new AbortController();

  const kill = t.mock.method(process, 'kill', () => {
    throw new Error('Already exited');
  });

  commands(t, {abort, pid: 123});
  respond(t);
  const opts = options('');

  opts.signal = abort.signal;

  await assert.rejects(read('/issues/1', opts), {name: 'AbortError'});
  assert.deepEqual(kill.mock.calls[0]?.arguments, [-123, 'SIGKILL']);
});

test('clones once, reports progress, reuses the checkout and refreshes without overwriting it', async t => {
  const opts = await clone(t);
  const updates: string[] = [];

  opts.update = ({status}): void => {
    if (status) {
      updates.push(status);
    }
  };

  t.mock.method(performance, 'now', () => 10);

  const progress = [
    'Cloning...',
    'remote: Counting objects: 10%',
    'Counting objects: 12%',
    'Counting objects: 100%, done.',
    'Receiving objects: 90%, 2.0 MiB | 1.0 MiB/s',
  ].join('\n');

  const {calls} = commands(t, refs, {err: progress}, refs, {});

  const first = await read('', opts);

  assert.equal(first.repo, 'org/demo@main');
  assert.ok(first.file);
  assert.equal(first.cached, false);
  assert.ok(updates.some(s => s.includes('counting objects 10%')));
  assert.ok(!updates.some(s => s.includes('12%')));
  assert.ok(updates.some(s => s.includes('receiving objects 90% · 2.0 MiB · 1.0 MiB/s')));

  const dir = first.file;
  await mkdir(path.join(dir, '.git'));
  await mkdir(path.join(dir, 'src'));
  await writeFile(path.join(dir, 'README.md'), 'Guide');

  const cached = await read('', opts);

  assert.equal(cached.cached, true);
  assert.equal(cached.text, '## Files\nREADME.md\nsrc/\n\n## README.md\nGuide');
  assert.equal(calls.length, 2);

  opts.args.refresh = true;

  const fresh = await read('', opts);

  assert.notEqual(fresh.file, dir);
  assert.equal(await readFile(path.join(dir, 'README.md'), 'utf8'), 'Guide');
});

test('reads a text file from a named checkout', async t => {
  const opts = await clone(t);
  commands(t, refs, {});

  const checkout = await read('/tree/topic/v2', opts);

  assert.equal(checkout.repo, 'org/demo@topic/v2');

  const dir = checkout.file;

  assert.ok(dir);

  await mkdir(path.join(dir, '.git'));
  await writeFile(path.join(dir, 'text'), 'Content');

  const file = await read('/blob/topic/v2/text', opts);

  assert.equal(file.text, 'Content');
});

test('skips binary checkout contents', async t => {
  const opts = await clone(t);
  commands(t, refs, {});

  const checkout = await read('/tree/topic/v2', opts);

  assert.equal(checkout.repo, 'org/demo@topic/v2');

  const dir = checkout.file;

  assert.ok(dir);

  await mkdir(path.join(dir, '.git'));
  await writeFile(path.join(dir, 'data'), 'x\0y');

  const binary = await read('/blob/topic/v2/data', opts);

  assert.match(binary.text, /^Binary file:/u);
});

test('omits oversized README contents from directory listings', async t => {
  const opts = await clone(t);
  commands(t, refs, {});

  const checkout = await read('/tree/topic/v2', opts);

  assert.equal(checkout.repo, 'org/demo@topic/v2');

  const dir = checkout.file;

  assert.ok(dir);

  await mkdir(path.join(dir, '.git'));
  await writeFile(path.join(dir, 'README'), '');
  await truncate(path.join(dir, 'README'), 10 * 1024 * 1024 + 1);

  const large = await read('/blob/topic/v2/README', opts);

  assert.match(large.text, /^Large file:/u);

  const root = await read('/tree/topic/v2', opts);

  assert.doesNotMatch(root.text, /## README/u);
});

test('refuses to open a pipe in a checkout', async t => {
  const opts = await clone(t);
  commands(t, refs, {});

  const checkout = await read('/tree/topic/v2', opts);

  assert.equal(checkout.repo, 'org/demo@topic/v2');

  const dir = checkout.file;

  assert.ok(dir);

  await mkdir(path.join(dir, '.git'));

  await new Promise<true>((resolve, reject) => {
    children.execFile('mkfifo', [path.join(dir, 'pipe')], err => {
      if (err) {
        reject(err);
      } else {
        resolve(true);
      }
    });
  });

  await assert.rejects(read('/blob/topic/v2/pipe', opts), /Not a regular file/u);
});

for (const name of ['outside', 'metadata']) {
  test(`rejects a checkout symlink to ${name}`, async t => {
    const opts = await clone(t);
    commands(t, refs, {});

    const {file} = await read('', opts);

    assert.ok(file);

    await mkdir(path.join(file, '.git'));
    await symlink(await temporary(t), path.join(file, 'outside'));

    await symlink('.git', path.join(file, 'metadata'));

    await assert.rejects(read(`/blob/main/${name}`, opts), /Path outside checkout/u);
  });
}

test('fetches an explicit commit shallowly and checks out detached HEAD', async t => {
  const opts = await clone(t);
  const {calls, directories} = commands(t, refs, {}, {}, {}, {});
  const sha = 'a'.repeat(40);

  const checkout = await read(`/tree/${sha}`, opts);

  assert.equal(checkout.repo, `org/demo@${sha}`);

  const dir = checkout.file;

  assert.ok(dir);
  assert.deepEqual(directories, [path.dirname(dir), dir, dir, dir, dir]);

  assert.deepEqual(
    calls.map(args => args[3]),
    ['ls-remote', 'init', 'remote', 'fetch', 'checkout'],
  );

  assert.deepEqual(calls[3]?.slice(-3), ['--depth=1', 'origin', sha]);
  assert.deepEqual(calls[4]?.slice(-2), ['--detach', 'FETCH_HEAD']);
});

test('refuses a missing default ref', async t => {
  const opts = await clone(t);

  commands(t, {});

  await assert.rejects(read('', opts), /Invalid or missing/u);
});

test('refuses option-like refs', async t => {
  const opts = await clone(t);

  commands(t, {});

  await assert.rejects(read('/tree/-bad', opts), /Invalid or missing/u);
});

test('removes a failed checkout', async t => {
  const opts = await clone(t);

  commands(t, {}, {code: 1, err: 'Clone failed'});

  await assert.rejects(read('/tree/topic', opts), /Clone failed/u);
  assert.deepEqual(await readdir(path.join(opts.root, 'repos/org')), ['.demo.refs.json']);
});

test('preserves the git error if removing a partial checkout also fails', async t => {
  const opts = await clone(t);
  commands(t, refs, {code: 1, err: 'Clone failed'});
  const cleanup = t.mock.method(fs, 'rm', () => Promise.reject(new Error('Busy')), {times: 1});
  syncBuiltinESMExports();

  try {
    await assert.rejects(read('', opts), /Clone failed/u);
    assert.equal(cleanup.mock.callCount(), 1);
  } finally {
    cleanup.mock.restore();
    syncBuiltinESMExports();
  }
});

test('replaces stale or invalid checkout pointers rather than trusting their paths', async t => {
  const opts = await clone(t);
  commands(t, refs, {}, {}, {}, {}, {});

  const first = await read('', opts);

  assert.ok(first.file);

  const parent = path.dirname(first.file);
  await rm(first.file, {recursive: true});

  const second = await read('', opts);

  assert.equal(second.cached, false);

  const files = await readdir(parent);

  const pointer = files.find(name => name.startsWith('.demo@'));

  assert.ok(pointer);
  assert.ok(second.file);

  for (const name of ['../other', 'foreign', `${path.basename(second.file)}/nested`]) {
    const other = path.join(parent, name);
    await mkdir(path.join(other, '.git'), {recursive: true});
    await writeFile(path.join(other, 'README.md'), 'foreign checkout');
    await writeFile(path.join(parent, pointer), JSON.stringify(name));
    const fresh = await read('', opts);
    assert.equal(fresh.cached, false);
    assert.notEqual(fresh.file, second.file);
    assert.notEqual(fresh.file, other);
    assert.doesNotMatch(fresh.text, /foreign checkout/u);
  }
});
