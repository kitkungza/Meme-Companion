import { fetchWithTimeout, parseHttpUrl } from './net';
import { parseSevenTvEmoteId, resolveSevenTvEmoteById } from './sevenTv';

export interface ResolvedMediaUrl {
  imageUrl: string;
  title: string;
  source: 'direct' | '7tv' | 'og-image';
}

const DIRECT_IMAGE_EXTENSION_RE = /\.(gif|webp|png|apng|jpe?g)$/i;

const ACTIONABLE_EXTRACTION_ERROR =
  'Could not find a direct image or preview URL on that page. Please right-click the GIF or image in your browser, choose "Copy Image Address", and paste that URL — or save the image locally and import the file.';

function assertHttpUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error(`Invalid URL: "${rawUrl}"`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(
      `Unsupported URL scheme "${parsed.protocol}". Only http: and https: URLs are allowed.`,
    );
  }
  return parsed;
}

function deriveTitleFromUrl(url: URL): string {
  const segments = url.pathname.split('/').filter(Boolean);
  const lastSegment = segments[segments.length - 1];
  if (lastSegment) {
    try {
      return decodeURIComponent(lastSegment);
    } catch {
      return lastSegment;
    }
  }
  return url.hostname || 'Custom Image';
}

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

function parseMetaAttributes(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([a-zA-Z_:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let match: RegExpExecArray | null;
  while ((match = attrRe.exec(tag)) !== null) {
    const key = match[1].toLowerCase();
    const rawVal = match[2] ?? match[3] ?? match[4] ?? '';
    attrs[key] = decodeHtmlEntities(rawVal.trim());
  }
  return attrs;
}

function extractMetaImageAndTitle(
  html: string,
  baseUrl: URL,
): { imageUrl: string | null; title: string | null } {
  const metaTags = html.match(/<meta\b[^>]*>/gi) ?? [];
  const candidatesByPriority: Array<{ priority: number; content: string }> = [];
  let ogTitle: string | null = null;

  for (const tag of metaTags) {
    const attrs = parseMetaAttributes(tag);
    const key = (attrs.property || attrs.name || '').toLowerCase();
    const content = attrs.content;
    if (!key || !content) {
      continue;
    }

    if (key === 'og:image' || key === 'og:image:url') {
      candidatesByPriority.push({ priority: 1, content });
    } else if (key === 'og:image:secure_url') {
      candidatesByPriority.push({ priority: 2, content });
    } else if (key === 'twitter:image' || key === 'twitter:image:src') {
      candidatesByPriority.push({ priority: 3, content });
    } else if ((key === 'og:title' || key === 'twitter:title') && !ogTitle) {
      ogTitle = content;
    }
  }

  candidatesByPriority.sort((a, b) => a.priority - b.priority);

  let validImageUrl: string | null = null;
  for (const candidate of candidatesByPriority) {
    try {
      const resolved = new URL(candidate.content, baseUrl);
      const safe = parseHttpUrl(resolved.toString());
      if (safe) {
        validImageUrl = safe.toString();
        break;
      }
    } catch {
      // Ignore malformed candidate and check remaining meta tags.
    }
  }

  if (!ogTitle) {
    const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
    if (titleMatch?.[1]) {
      const cleaned = decodeHtmlEntities(titleMatch[1].replace(/\s+/g, ' ').trim());
      if (cleaned) {
        ogTitle = cleaned;
      }
    }
  }

  return { imageUrl: validImageUrl, title: ogTitle };
}

/**
 * Resolves a custom media URL into a safe `http:`/`https:` image URL.
 * Supports direct image links, 7TV emote page URLs, and best-effort `og:image` extraction.
 */
export async function resolveCustomMediaUrl(
  rawUrl: string,
  fetchImpl?: typeof fetch,
): Promise<ResolvedMediaUrl> {
  const url = assertHttpUrl(rawUrl);

  const sevenTvId = parseSevenTvEmoteId(url.toString());
  if (sevenTvId) {
    const item = await resolveSevenTvEmoteById(sevenTvId, fetchImpl);
    if (!item || item.asset.type !== 'animated-image') {
      throw new Error(`7TV emote "${sevenTvId}" could not be found.`);
    }
    return {
      imageUrl: item.asset.imageUrl,
      title: item.name,
      source: '7tv',
    };
  }

  if (DIRECT_IMAGE_EXTENSION_RE.test(url.pathname)) {
    return {
      imageUrl: url.toString(),
      title: deriveTitleFromUrl(url),
      source: 'direct',
    };
  }

  const response = await fetchWithTimeout(
    url.toString(),
    {
      method: 'GET',
      headers: {
        accept: 'text/html,application/xhtml+xml,image/*;q=0.9,*/*;q=0.8',
      },
    },
    8000,
    fetchImpl,
  );

  if (!response.ok) {
    throw new Error(
      `Failed to load URL (HTTP ${response.status}). ${ACTIONABLE_EXTRACTION_ERROR}`,
    );
  }

  const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
  if (contentType.startsWith('image/')) {
    return {
      imageUrl: url.toString(),
      title: deriveTitleFromUrl(url),
      source: 'direct',
    };
  }

  const html = await response.text();
  const { imageUrl, title } = extractMetaImageAndTitle(html, url);
  if (!imageUrl) {
    throw new Error(ACTIONABLE_EXTRACTION_ERROR);
  }

  return {
    imageUrl,
    title: title || deriveTitleFromUrl(url),
    source: 'og-image',
  };
}
