import {readFile} from 'node:fs/promises';
import paths from 'node:path';

import {getAgentDir} from '@earendil-works/pi-coding-agent';

export const providers = ['openai', 'exa', 'you', 'tinyfish', 'tavily', 'duckduckgo'] as const;
export type Provider = (typeof providers)[number];

export interface Settings {
  providers: readonly Provider[];
  jinaBlockedDomains: string[];
}

export const settings = async (): Promise<Settings> => {
  let raw;

  try {
    raw = await readFile(paths.join(getAgentDir(), 'ext-config.json'), 'utf8');
  } catch (err) {
    if (!(err instanceof Error && 'code' in err && err.code === 'ENOENT')) {
      throw err;
    }

    raw = '{}';
  }

  const config = JSON.parse(raw);
  const {'tool-web': value = {}} = config;

  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    typeof config !== 'object' ||
    Array.isArray(config)
  ) {
    throw new TypeError('Expected an object');
  }

  const {providers: order = providers, jinaBlockedDomains: domains = []} = value;

  if (
    !Array.isArray(order) ||
    order.length === 0 ||
    !order.every(name => providers.includes(name)) ||
    new Set(order).size !== order.length
  ) {
    throw new TypeError('Invalid providers');
  }

  if (
    !Array.isArray(domains) ||
    !domains.every(
      domain => typeof domain === 'string' && /^[a-z0-9-]+(?:\.[a-z0-9-]+)*$/i.test(domain),
    )
  ) {
    throw new TypeError('Invalid domains');
  }

  return {providers: order, jinaBlockedDomains: domains.map(domain => domain.toLowerCase())};
};
