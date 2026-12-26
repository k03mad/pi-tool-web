import assert from 'node:assert/strict';
import {test} from 'node:test';

import {ignoreMissing, message, missing, status} from '../../app/lib/types.ts';

test('extracts the error message', () => {
  const error = Object.assign(new Error('Unavailable'), {status: 503});

  assert.equal(message(error), 'Unavailable');
});

test('preserves a thrown string', () => {
  assert.equal(message('Timeout'), 'Timeout');
});

test('reads the HTTP status from an error', () => {
  const error = Object.assign(new Error('Unavailable'), {status: 503});

  assert.equal(status(error), 503);
});

test('ignores status fields on plain objects', () => {
  assert.equal(status({status: 404}), undefined);
});

test('handles errors without a status', () => {
  assert.equal(status(new Error('Offline')), undefined);
});

test('ignores non-numeric statuses', () => {
  assert.equal(status(Object.assign(new Error('Invalid'), {status: '404'})), undefined);
});

test('recognizes missing files by code rather than message', () => {
  const absent = Object.assign(new Error('Not found'), {code: 'ENOENT'});

  assert.ok(missing(absent));
  assert.ok(!missing(null));
  assert.ok(!missing(new Error('ENOENT')));
});

test('ignores missing files', () => {
  const absent = Object.assign(new Error('Not found'), {code: 'ENOENT'});

  assert.equal(ignoreMissing(absent), undefined);
});

test('propagates permission failures', () => {
  const denied = Object.assign(new Error('Access denied'), {code: 'EACCES'});

  assert.throws(() => ignoreMissing(denied), denied);
});
