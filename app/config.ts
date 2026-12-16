import {readFile} from 'node:fs/promises';
import paths from 'node:path';

import {getAgentDir} from '@earendil-works/pi-coding-agent';

import {ignoreMissing} from './types.ts';

export const providers = ['openai', 'exa', 'you', 'tinyfish', 'duckduckgo', 'tavily'] as const;
export type Provider = (typeof providers)[number];

export interface Settings {
  providers: readonly Provider[];
  openaiFamilies: readonly string[];
  jinaBlockedDomains: string[];
}

export const settings = async (): Promise<Settings> => {
  const file = paths.join(getAgentDir(), 'ext-config.json');
  const raw = await readFile(file, 'utf8').catch(ignoreMissing);
  const config = JSON.parse(raw ?? '{}');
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

  const {
    providers: order = providers,
    openaiFamilies = ['luna', 'terra', 'sol', 'astra'],
    jinaBlockedDomains: domains = [],
  } = value;

  if (
    !Array.isArray(order) ||
    order.length === 0 ||
    !order.every(name => providers.includes(name)) ||
    new Set(order).size !== order.length
  ) {
    throw new TypeError('Invalid providers');
  }

  if (
    !Array.isArray(openaiFamilies) ||
    openaiFamilies.length === 0 ||
    !openaiFamilies.every(
      name => typeof name === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name),
    ) ||
    new Set(openaiFamilies).size !== openaiFamilies.length
  ) {
    throw new TypeError('Invalid openaiFamilies');
  }

  if (
    !Array.isArray(domains) ||
    !domains.every(
      domain => typeof domain === 'string' && /^[a-z0-9-]+(?:\.[a-z0-9-]+)*$/i.test(domain),
    )
  ) {
    throw new TypeError('Invalid domains');
  }

  return {
    providers: order,
    openaiFamilies,
    jinaBlockedDomains: domains.map(domain => domain.toLowerCase()),
  };
};
