import assert from 'node:assert/strict';
import {test} from 'node:test';

import {ignoreMissing, message, missing, status} from '../../app/lib/types.ts';

test('reads error messages and only accepts numeric HTTP statuses on errors', () => {
  const error = Object.assign(new Error('Unavailable'), {status: 503});
  assert.equal(message(error), 'Unavailable');
  assert.equal(message('Timeout'), 'Timeout');
  assert.equal(status(error), 503);
  assert.equal(status({status: 404}), undefined);
  assert.equal(status(new Error('Offline')), undefined);
  assert.equal(status(Object.assign(new Error('Invalid'), {status: '404'})), undefined);
});

test('ignores missing files but propagates permission failures', () => {
  const absent = Object.assign(new Error('Not found'), {code: 'ENOENT'});
  const denied = Object.assign(new Error('Access denied'), {code: 'EACCES'});
  assert.ok(missing(absent));
  assert.ok(!missing(null));
  assert.ok(!missing(new Error('ENOENT')));
  assert.equal(ignoreMissing(absent), undefined);
  assert.throws(() => ignoreMissing(denied), denied);
});
