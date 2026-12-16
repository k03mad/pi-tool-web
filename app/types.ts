import type {ExtensionContext} from '@earendil-works/pi-coding-agent';
import type {Static} from 'typebox';

import type {Provider, Settings} from './config.ts';
import type {fetchParams, searchParams} from './parameters.ts';

export type SearchArgs = Static<typeof searchParams>;
export type FetchArgs = Static<typeof fetchParams>;

export interface Attempt {
  label: string;
  reason?: string | number;
  error?: string;
}

export interface Usage {
  input_tokens?: number;
  output_tokens?: number;
  input_tokens_details?: {cached_tokens?: number};
}

export interface Row {
  input: string;
  status?: string;
  note?: string | undefined;
  title?: string | undefined;
  file?: string | undefined;
  cached?: boolean | undefined;
  repo?: string;
  cloneError?: string;
  pages?: string;
  output?: string;
  error?: string;
  chars: number;
  shown: number;
  ms: number;
  provider?: Provider;
  count?: number | undefined;
  attempts?: Attempt[];
}

export interface Details {
  rows: Row[];
  searching: boolean;
  output?: string | undefined;
}

export type Result = Partial<Row> & {text: string; usage?: Usage | undefined};

export interface Options<A = FetchArgs> {
  args: A;
  ctx: ExtensionContext;
  root: string;
  signal: AbortSignal | undefined;
  update: (patch: Partial<Row>) => void;
  settings: Settings;
}

export interface SearchOptions {
  query: string;
  limit: number;
  recency: SearchArgs['recency'];
  include: string[];
  exclude: string[];
  signal: AbortSignal | undefined;
  registry: ExtensionContext['modelRegistry'];
  model: ExtensionContext['model'];
}

export const message = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export const status = (error: unknown): number | undefined =>
  error instanceof Error && 'status' in error && typeof error.status === 'number'
    ? error.status
    : undefined;

export const missing = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && error.code === 'ENOENT';

export const ignoreMissing = (error: unknown): undefined => {
  if (!missing(error)) {
    throw error;
  }
};
