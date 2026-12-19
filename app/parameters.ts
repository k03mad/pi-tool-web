import {StringEnum as enumSchema} from '@earendil-works/pi-ai';
import {
  Type,
  type TArray,
  type TString,
  type TInteger,
  type TOptional,
  type TUnsafe,
} from 'typebox';

import {providers} from './config.ts';

const choice = <T extends readonly string[]>(
  values: T,
  options?: {description: string},
): TUnsafe<T[number]> => Type.Unsafe<T[number]>(enumSchema(values, options));

const list = (maxItems: number): TArray<TString> =>
  Type.Array(Type.String({pattern: String.raw`\S`}), {minItems: 1, maxItems});

const budget = (size: number): TOptional<TInteger> =>
  Type.Optional(
    Type.Integer({
      minimum: 256,
      description: `Inline character limit (default ${size}); overflow saved to disk.`,
    }),
  );

const array = (value: unknown): unknown => {
  if (typeof value !== 'string') {
    return value;
  }

  if (!value.trimStart().startsWith('[')) {
    return [value];
  }

  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
};

export const prepareArguments =
  <T>(singular: string, plural: string): ((input: unknown) => T) =>
  (input: unknown): T => {
    const {[singular]: single, ...result} = (input ?? {}) as Record<string, unknown>;
    result[plural] = array(result[plural] ?? single);

    if ('domains' in result) {
      result['domains'] = array(result['domains']);
    }

    if (singular === 'url' && 'raw' in result) {
      if (result['raw'] === true || result['raw'] === 'true') {
        result['mode'] ??= 'raw';
      }

      delete result['raw'];
    }

    return result as T;
  };

export const searchParams = Type.Object(
  {
    queries: list(5),
    numResults: Type.Optional(
      Type.Integer({minimum: 1, maximum: 20, description: 'Per query, default 5.'}),
    ),
    recency: Type.Optional(choice(['day', 'week', 'month', 'year'] as const)),
    domains: Type.Optional(
      Type.Array(Type.String(), {description: 'Allow domains; prefix - to exclude.'}),
    ),
    provider: Type.Optional(
      choice(['auto', ...providers] as const, {
        description: 'Start with auto. Override only for poor results; disables fallback.',
      }),
    ),
    maxChars: budget(30_000),
  },
  {additionalProperties: false},
);

export const fetchParams = Type.Object(
  {
    urls: list(10),
    mode: Type.Optional(
      choice(['auto', 'full', 'raw', 'jina'] as const, {
        description:
          'auto: main content; full: Markdown; raw: text. Jina renders JS externally: public, non-sensitive URLs only.',
      }),
    ),
    pages: Type.Optional(Type.String({description: 'PDF pages, e.g. 1-3, 15 (default all).'})),
    refresh: Type.Optional(Type.Boolean({description: 'Refresh the session cache.'})),
    maxChars: budget(50_000),
  },
  {additionalProperties: false},
);
