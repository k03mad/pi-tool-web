import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {test, type TestContext} from 'node:test';

import {settings, type Settings} from '../../app/lib/config.ts';

const setup = async (t: TestContext): Promise<(config: unknown) => Promise<Settings>> => {
  const agent = await mkdtemp(path.join(tmpdir(), 'web-config-'));
  t.after(() => rm(agent, {recursive: true, force: true}));
  t.mock.property(process, 'env', {...process.env, PI_CODING_AGENT_DIR: agent});

  return async config => {
    await writeFile(path.join(agent, 'ext-config.json'), JSON.stringify(config));
    return settings();
  };
};

test('defaults to the standard provider order without a config file', async t => {
  const load = await setup(t);

  const defaults = await settings();

  assert.deepEqual(defaults.providers, [
    'openai',
    'exa',
    'you',
    'tinyfish',
    'duckduckgo',
    'tavily',
  ]);

  assert.deepEqual(defaults.jinaBlockedDomains, []);
  assert.deepEqual(await load({other: true}), defaults);
});

test('preserves custom provider order and normalizes blocked domains', async t => {
  const load = await setup(t);

  const config = {
    providers: ['you', 'exa'],
    openaiFamilies: ['model-2'],
    jinaBlockedDomains: ['EXAMPLE.org'],
  };

  assert.deepEqual(await load({'tool-web': config}), {
    ...config,
    jinaBlockedDomains: ['example.org'],
  });
});

for (const invalid of [[], false, {'tool-web': []}, {'tool-web': null}, {'tool-web': 'bad'}]) {
  test(`rejects malformed configuration ${JSON.stringify(invalid)}`, async t => {
    const load = await setup(t);

    await assert.rejects(load(invalid), /Expected an object/u);
  });
}

for (const providers of ['exa', [], ['unknown'], ['exa', 'exa']]) {
  test(`rejects providers ${JSON.stringify(providers)}`, async t => {
    const load = await setup(t);

    await assert.rejects(load({'tool-web': {providers}}), /Invalid providers/u);
  });
}

for (const openaiFamilies of ['a', [], [1], ['a-'], ['a', 'a']]) {
  test(`rejects model families ${JSON.stringify(openaiFamilies)}`, async t => {
    const load = await setup(t);

    await assert.rejects(load({'tool-web': {openaiFamilies}}), /Invalid openaiFamilies/u);
  });
}

for (const jinaBlockedDomains of ['example.org', [1], ['example.org/path']]) {
  test(`rejects blocked domains ${JSON.stringify(jinaBlockedDomains)}`, async t => {
    const load = await setup(t);

    await assert.rejects(load({'tool-web': {jinaBlockedDomains}}), /Invalid domains/u);
  });
}
