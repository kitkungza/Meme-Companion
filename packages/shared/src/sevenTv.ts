import { fetchWithTimeout, parseHttpUrl, readJsonOrThrow } from './net';
import type { CatalogItem } from './types';

const SEVEN_TV_GQL_URL = 'https://7tv.io/v3/gql';
const PREFERRED_FILE_ORDER = ['4x.webp', '3x.webp', '2x.webp', '4x.gif'] as const;

const SEARCH_EMOTES_QUERY = `
  query SearchEmotes($query: String!, $limit: Int, $filter: EmoteSearchFilter) {
    emotes(query: $query, limit: $limit, filter: $filter) {
      items {
        id
        name
        tags
        animated
        host {
          url
          files {
            name
            format
            width
            height
          }
        }
      }
    }
  }
`;

const GET_EMOTE_QUERY = `
  query GetEmote($id: ObjectID!) {
    emote(id: $id) {
      id
      name
      tags
      animated
      host {
        url
        files {
          name
          format
          width
          height
        }
      }
    }
  }
`;

/** Quick-filter tag presets surfaced in the 7TV gallery tab. */
export const SEVEN_TV_PRESET_TAGS: readonly string[] = [
  'aemeath',
  'doro',
  'miyabi',
  'chibi',
  'lalala',
  'frieren',
  'kuru',
  'cat',
];

interface SevenTvFile {
  name?: string;
}

interface SevenTvEmote {
  id?: string;
  name?: string;
  tags?: unknown;
  host?: {
    url?: string;
    files?: SevenTvFile[];
  };
}

interface SevenTvGqlResponse<T> {
  data?: T;
  errors?: Array<{ message?: string }>;
}

/**
 * Extracts a valid 24-26 character 7TV emote ID from a `7tv.app/emotes/<ID>` URL or bare ID.
 */
export function parseSevenTvEmoteId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) {
    return null;
  }
  if (/^[A-Za-z0-9]{24,26}$/.test(trimmed)) {
    return trimmed;
  }
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return null;
    }
    const host = url.hostname.toLowerCase();
    if (host !== '7tv.app' && host !== 'www.7tv.app') {
      return null;
    }
    const match = /^\/emotes\/([A-Za-z0-9]{24,26})\/?$/.exec(url.pathname);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

function normalizeHostUrl(rawHostUrl: string): string {
  const withProtocol = rawHostUrl.startsWith('//') ? `https:${rawHostUrl}` : rawHostUrl;
  return withProtocol.replace(/\/+$/, '');
}

function pickEmoteImageUrl(emote: SevenTvEmote): string | null {
  const rawHostUrl = emote.host?.url;
  const files = emote.host?.files;
  if (!rawHostUrl || !Array.isArray(files) || files.length === 0) {
    return null;
  }

  let selectedFile: SevenTvFile | undefined;
  for (const preferred of PREFERRED_FILE_ORDER) {
    selectedFile = files.find(
      (f) => typeof f.name === 'string' && f.name.toLowerCase() === preferred,
    );
    if (selectedFile) {
      break;
    }
  }
  if (!selectedFile) {
    selectedFile = files.find((f) => typeof f.name === 'string' && f.name.length > 0);
  }
  if (!selectedFile?.name) {
    return null;
  }

  const candidate = `${normalizeHostUrl(rawHostUrl)}/${selectedFile.name.replace(/^\/+/, '')}`;
  return parseHttpUrl(candidate)?.toString() ?? null;
}

function toCatalogItem(emote: SevenTvEmote): CatalogItem | null {
  if (!emote.id) {
    return null;
  }
  const imageUrl = pickEmoteImageUrl(emote);
  if (!imageUrl) {
    return null;
  }
  const tags = Array.isArray(emote.tags)
    ? emote.tags.filter((tag): tag is string => typeof tag === 'string' && tag.length > 0)
    : [];

  return {
    id: `7tv-${emote.id}`,
    name: emote.name && emote.name.trim().length > 0 ? emote.name : emote.id,
    category: '7tv',
    previewUrl: imageUrl,
    tags,
    description: `7TV emote (${emote.id})`,
    asset: {
      type: 'animated-image',
      imageUrl,
      source: '7tv',
    },
  };
}

async function postSevenTvGraphql<T>(
  query: string,
  variables: Record<string, unknown>,
  fetchImpl?: typeof fetch,
): Promise<SevenTvGqlResponse<T>> {
  const response = await fetchWithTimeout(
    SEVEN_TV_GQL_URL,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({ query, variables }),
    },
    8000,
    fetchImpl,
  );
  return readJsonOrThrow<SevenTvGqlResponse<T>>(response, '7TV API');
}

/**
 * Searches animated 7TV emotes via the v3 GraphQL API and normalizes results into {@link CatalogItem} entries.
 */
export async function searchSevenTvEmotes(
  query: string,
  limit = 24,
  fetchImpl?: typeof fetch,
): Promise<CatalogItem[]> {
  const safeLimit = Number.isFinite(limit) ? Math.max(1, Math.min(100, Math.floor(limit))) : 24;
  const payload = await postSevenTvGraphql<{ emotes?: { items?: SevenTvEmote[] } }>(
    SEARCH_EMOTES_QUERY,
    {
      query: query.trim(),
      limit: safeLimit,
      filter: { animated: true },
    },
    fetchImpl,
  );

  if (payload.errors?.length && !payload.data?.emotes) {
    throw new Error(`7TV API error: ${payload.errors[0]?.message ?? 'GraphQL query failed'}`);
  }

  const rawItems = payload.data?.emotes?.items ?? [];
  return rawItems
    .map(toCatalogItem)
    .filter((item): item is CatalogItem => item !== null);
}

/**
 * Resolves a single 7TV emote by ID or `7tv.app/emotes/<ID>` URL, returning `null` if not found.
 */
export async function resolveSevenTvEmoteById(
  id: string,
  fetchImpl?: typeof fetch,
): Promise<CatalogItem | null> {
  const parsedId = parseSevenTvEmoteId(id);
  if (!parsedId) {
    return null;
  }

  const payload = await postSevenTvGraphql<{ emote?: SevenTvEmote | null }>(
    GET_EMOTE_QUERY,
    { id: parsedId },
    fetchImpl,
  );

  if (payload.data?.emote === null) {
    return null;
  }
  if (payload.errors?.length && !payload.data?.emote) {
    throw new Error(`7TV API error: ${payload.errors[0]?.message ?? 'GraphQL query failed'}`);
  }
  if (!payload.data?.emote) {
    return null;
  }

  return toCatalogItem(payload.data.emote);
}
