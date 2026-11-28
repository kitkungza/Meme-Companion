import { fetchWithTimeout, parseHttpUrl, readJsonOrThrow } from './net';
import type { CatalogItem } from './types';

/** Public API endpoint returning the Codex Pet community character catalog. */
export const CODEX_PET_API_URL = 'https://codex-pet.org/api/pets';

interface RawCodexPet {
  slug?: unknown;
  id?: unknown;
  name?: unknown;
  description?: unknown;
  image_url?: unknown;
  tags?: unknown;
}

export interface SpritesheetGridInfo {
  frameWidth: number;
  frameHeight: number;
  cols: number;
  rows: number;
  frameCount: number;
  fps: number;
}

function derivePetJsonUrl(spritesheetUrl: string): string | undefined {
  try {
    const parsed = new URL(spritesheetUrl);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return new URL('pet.json', parsed).toString();
    }
  } catch {
    // Fall back to path replacement for non-absolute URLs.
  }
  const replaced = spritesheetUrl.replace(/\/[^/?#]+(\?[^#]*)?(#.*)?$/, '/pet.json');
  return replaced !== spritesheetUrl ? replaced : undefined;
}

function normalizeCodexPet(raw: RawCodexPet): CatalogItem | null {
  const slugValue =
    typeof raw.slug === 'string' && raw.slug.trim().length > 0
      ? raw.slug.trim()
      : typeof raw.id === 'string' && raw.id.trim().length > 0
        ? raw.id.trim()
        : null;
  const imageUrl =
    typeof raw.image_url === 'string' && raw.image_url.trim().length > 0
      ? raw.image_url.trim()
      : null;

  if (!slugValue || !imageUrl) {
    return null;
  }
  const safeImageUrl = parseHttpUrl(imageUrl);
  if (!safeImageUrl) {
    return null;
  }

  const name =
    typeof raw.name === 'string' && raw.name.trim().length > 0 ? raw.name.trim() : slugValue;
  const description =
    typeof raw.description === 'string' && raw.description.trim().length > 0
      ? raw.description.trim()
      : undefined;
  const tags = Array.isArray(raw.tags)
    ? raw.tags.filter((tag): tag is string => typeof tag === 'string' && tag.trim().length > 0)
    : [];
  const normalizedImageUrl = safeImageUrl.toString();
  const petJsonUrl = derivePetJsonUrl(normalizedImageUrl);

  return {
    id: `codex-${slugValue}`,
    name,
    category: 'codex-pet',
    previewUrl: normalizedImageUrl,
    tags,
    description,
    asset: {
      type: 'codex-spritesheet',
      slug: slugValue,
      spritesheetUrl: normalizedImageUrl,
      ...(petJsonUrl ? { petJsonUrl } : {}),
    },
  };
}

/**
 * Fetches and normalizes the Codex Pet catalog with a 10-second timeout.
 */
export async function fetchCodexPets(fetchImpl?: typeof fetch): Promise<CatalogItem[]> {
  const response = await fetchWithTimeout(
    CODEX_PET_API_URL,
    {
      method: 'GET',
      headers: { accept: 'application/json' },
    },
    10000,
    fetchImpl,
  );

  const payload = await readJsonOrThrow<unknown>(response, 'Codex Pet API');
  const rawList = Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object' && Array.isArray((payload as { pets?: unknown }).pets)
      ? (payload as { pets: unknown[] }).pets
      : null;

  if (!rawList) {
    throw new Error('Codex Pet API returned an unexpected payload shape (expected array)');
  }

  return rawList
    .filter((entry): entry is RawCodexPet => Boolean(entry && typeof entry === 'object'))
    .map(normalizeCodexPet)
    .filter((item): item is CatalogItem => item !== null);
}

/**
 * Filters Codex Pet catalog items case-insensitively by search text and optional tag.
 */
export function filterCodexPets(
  items: CatalogItem[],
  query: string,
  tag?: string,
): CatalogItem[] {
  const normalizedQuery = query.trim().toLowerCase();
  const normalizedTag = tag?.trim().toLowerCase() ?? '';

  return items.filter((item) => {
    if (normalizedTag && !item.tags.some((t) => t.toLowerCase() === normalizedTag)) {
      return false;
    }
    if (!normalizedQuery) {
      return true;
    }
    const slug = item.asset.type === 'codex-spritesheet' ? item.asset.slug : '';
    return (
      item.name.toLowerCase().includes(normalizedQuery) ||
      item.id.toLowerCase().includes(normalizedQuery) ||
      slug.toLowerCase().includes(normalizedQuery) ||
      (item.description ?? '').toLowerCase().includes(normalizedQuery) ||
      item.tags.some((t) => t.toLowerCase().includes(normalizedQuery))
    );
  });
}

function positiveInt(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const floored = Math.floor(value);
    return floored >= 1 ? floored : null;
  }
  return null;
}

/**
 * Determines spritesheet frame dimensions and animation cadence from optional `pet.json` metadata
 * or safe dimension-based heuristics.
 */
export function inferSpritesheetGrid(
  width: number,
  height: number,
  petJson?: unknown,
): SpritesheetGridInfo {
  if (petJson && typeof petJson === 'object') {
    const meta = petJson as Record<string, unknown>;
    const frameWidth = positiveInt(meta.frameWidth ?? meta.frame_width);
    const frameHeight = positiveInt(meta.frameHeight ?? meta.frame_height);

    if (frameWidth !== null && frameHeight !== null) {
      const explicitCols = positiveInt(meta.cols ?? meta.columns);
      const explicitRows = positiveInt(meta.rows);
      const cols =
        explicitCols ??
        (Number.isFinite(width) && width >= frameWidth ? Math.floor(width / frameWidth) : 1);
      const rows =
        explicitRows ??
        (Number.isFinite(height) && height >= frameHeight ? Math.floor(height / frameHeight) : 1);
      const frameCount =
        positiveInt(meta.frameCount ?? meta.frame_count ?? meta.frames) ?? cols * rows;
      const fps = positiveInt(meta.fps ?? meta.frameRate ?? meta.frame_rate) ?? 8;

      return {
        frameWidth,
        frameHeight,
        cols,
        rows,
        frameCount,
        fps,
      };
    }
  }

  const safeWidth = Number.isFinite(width) ? Math.floor(width) : 0;
  const safeHeight = Number.isFinite(height) ? Math.floor(height) : 0;

  if (safeWidth > safeHeight && safeHeight > 0 && safeWidth % safeHeight === 0) {
    const cols = safeWidth / safeHeight;
    return {
      frameWidth: safeHeight,
      frameHeight: safeHeight,
      cols,
      rows: 1,
      frameCount: cols,
      fps: 8,
    };
  }

  if (safeWidth === safeHeight && safeWidth >= 256 && safeWidth % 4 === 0) {
    const frameSize = safeWidth / 4;
    return {
      frameWidth: frameSize,
      frameHeight: frameSize,
      cols: 4,
      rows: 4,
      frameCount: 16,
      fps: 8,
    };
  }

  return {
    frameWidth: Math.max(1, safeWidth),
    frameHeight: Math.max(1, safeHeight),
    cols: 1,
    rows: 1,
    frameCount: 1,
    fps: 8,
  };
}
