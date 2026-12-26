import assert from 'node:assert/strict';
import {once} from 'node:events';
import {test} from 'node:test';
import {Worker} from 'node:worker_threads';

test('extracts the title and Markdown in an isolated worker', async () => {
  const source =
    '<html><head><title>Article</title></head><body><article><p>Local <strong>text</strong></p></article></body></html>';

  const worker = new Worker(new URL('../../app/fetch/defuddle.js', import.meta.url), {
    workerData: {source, base: 'https://example.org/'},
    execArgv: [],
    stdout: true,
    stderr: true,
  });

  worker.stdout.resume();
  worker.stderr.resume();

  const [[message], [code]] = await Promise.all([once(worker, 'message'), once(worker, 'exit')]);

  assert.equal(code, 0);
  assert.deepEqual(message, {title: 'Article', content: 'Local **text**'});
});
