import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import {test, type TestContext} from 'node:test';

import type {ExtensionAPI, ExtensionContext, ToolDefinition} from '@earendil-works/pi-coding-agent';

import toolWeb from '../app/index.ts';
import {fetchParams, searchParams} from '../app/lib/parameters.ts';

import {temporary} from './helpers.ts';

interface Session {
  tools: ToolDefinition[];
  errors: string[];
  file: string;
  start: () => Promise<void>;
}

const session = async (t: TestContext, active: string[]): Promise<Session> => {
  const agent = await temporary(t);
  t.mock.property(process, 'env', {...process.env, PI_CODING_AGENT_DIR: agent});
  const tools: ToolDefinition[] = [];
  const errors: string[] = [];
  const file = path.join(agent, 'ext-config.json');
  let start: Session['start'] | undefined;

  const ctx = {
    ui: {
      notify(message: string, level: string): void {
        errors.push(`${level}: ${message}`);
      },
    },
  } as ExtensionContext;

  toolWeb({
    on(name: string, handler: (event: unknown, context: ExtensionContext) => Promise<void>): void {
      assert.equal(name, 'session_start');
      start = (): Promise<void> => handler({type: name}, ctx);
    },
    getActiveTools: () => active,
    registerTool(tool: ToolDefinition): void {
      tools.push(tool);
    },
  } as ExtensionAPI);

  assert.ok(start);
  return {tools, errors, start, file};
};

test('registers both web tools directly at session start', async t => {
  const {start, tools, errors} = await session(t, []);

  assert.equal(tools.length, 0);

  await start();

  assert.deepEqual(errors, []);

  assert.deepEqual(
    tools.map(tool => tool.name),
    ['web_search', 'web_fetch'],
  );

  assert.equal(tools[0]?.parameters, searchParams);
  assert.equal(tools[1]?.parameters, fetchParams);

  for (const tool of tools) {
    assert.equal(tool.namespace?.name, 'web');
    assert.equal(tool.exposure, 'direct');
  }
});

test('codemode sessions defer both tools', async t => {
  const {start, tools} = await session(t, ['codemode']);

  await start();

  assert.deepEqual(
    tools.map(tool => tool.exposure),
    ['deferred', 'deferred'],
  );
});

test('invalid settings disable registration and explain how to recover', async t => {
  const {start, file, errors, tools} = await session(t, []);
  await writeFile(file, '{');

  await start();

  assert.deepEqual(tools, []);
  assert.equal(errors.length, 1);
  assert.match(errors.join(''), /^error: .*ext-config\.json.*\/reload/u);
});
