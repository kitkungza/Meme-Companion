import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CODEX_PET_API_URL,
  SEVEN_TV_PRESET_TAGS,
  ensureIpv4First,
  fetchCodexPets,
  fetchWithTimeout,
  filterCodexPets,
  inferSpritesheetGrid,
  parseSevenTvEmoteId,
  resolveCustomMediaUrl,
  resolveSevenTvEmoteById,
  searchSevenTvEmotes,
  type CatalogItem,
} from '../src/index';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function htmlResponse(html: string, status = 200): Response {
  return new Response(html, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  });
}

test('ensureIpv4First is idempotent and fetchWithTimeout attaches AbortSignal and enforces timeout', async () => {
  ensureIpv4First();
  ensureIpv4First();

  let receivedSignal: AbortSignal | undefined;
  const okFetch: typeof fetch = async (_input, init) => {
    receivedSignal = init?.signal ?? undefined;
    return jsonResponse({ ok: true });
  };

  const res = await fetchWithTimeout('https://example.com/api', { method: 'GET' }, 8000, okFetch);
  assert.equal(res.status, 200);
  assert.ok(receivedSignal instanceof AbortSignal);

  const hangingFetch: typeof fetch = (_input, init) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        reject(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
      });
    });

  await assert.rejects(
    () => fetchWithTimeout('https://example.com/slow', undefined, 25, hangingFetch),
    /timeout|timed out|abort/i,
  );
});

test('SEVEN_TV_PRESET_TAGS includes expected preset chips', () => {
  assert.deepEqual(SEVEN_TV_PRESET_TAGS, [
    'aemeath',
    'doro',
    'miyabi',
    'chibi',
    'lalala',
    'frieren',
    'kuru',
    'cat',
  ]);
});

test('parseSevenTvEmoteId extracts ID from 7TV URLs or bare IDs and rejects unrelated inputs', () => {
  assert.equal(
    parseSevenTvEmoteId('https://7tv.app/emotes/01KGXH51P4Q9JG7THXVBJ4ECHD'),
    '01KGXH51P4Q9JG7THXVBJ4ECHD',
  );
  assert.equal(
    parseSevenTvEmoteId('https://7tv.app/emotes/01KGXH51P4Q9JG7THXVBJ4ECHD/?ref=gallery'),
    '01KGXH51P4Q9JG7THXVBJ4ECHD',
  );
  assert.equal(
    parseSevenTvEmoteId('60ae3e54259ac5a73e56a426'),
    '60ae3e54259ac5a73e56a426',
  );
  assert.equal(parseSevenTvEmoteId('https://tenor.com/view/aemeath-gif-12345'), null);
  assert.equal(parseSevenTvEmoteId('https://7tv.app/users/01KGXH51P4Q9JG7THXVBJ4ECHD'), null);
  assert.equal(parseSevenTvEmoteId('aemeath'), null);
  assert.equal(parseSevenTvEmoteId(''), null);
});

test('searchSevenTvEmotes prefers 4x.webp -> 3x.webp -> 2x.webp -> 4x.gif -> first file and normalizes protocol-relative URLs', async () => {
  let capturedBody: Record<string, unknown> | undefined;
  const mockFetch: typeof fetch = async (input, init) => {
    assert.equal(String(input), 'https://7tv.io/v3/gql');
    assert.equal(init?.method, 'POST');
    capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;

    return jsonResponse({
      data: {
        emotes: {
          items: [
            {
              id: '01KGXH51P4Q9JG7THXVBJ4ECHD',
              name: 'AemeathDance',
              tags: ['aemeath', 'dance'],
              host: {
                url: '//cdn.7tv.app/emote/01KGXH51P4Q9JG7THXVBJ4ECHD',
                files: [
                  { name: '1x.gif' },
                  { name: '3x.webp' },
                  { name: '4x.webp' },
                ],
              },
            },
            {
              id: '01ABCDEF1234567890ABCDEFGH',
              name: 'DoroSpin',
              tags: ['doro'],
              host: {
                url: 'https://cdn.7tv.app/emote/01ABCDEF1234567890ABCDEFGH',
                files: [{ name: '1x.gif' }, { name: '3x.webp' }],
              },
            },
            {
              id: '01ZZZZZZ1234567890ABCDEFGH',
              name: 'CatNod',
              tags: [],
              host: {
                url: '//cdn.7tv.app/emote/01ZZZZZZ1234567890ABCDEFGH',
                files: [{ name: '1x.gif' }, { name: '4x.gif' }],
              },
            },
            {
              id: '01YYYYYY1234567890ABCDEFGH',
              name: 'FallbackOnly',
              tags: ['cat'],
              host: {
                url: '//cdn.7tv.app/emote/01YYYYYY1234567890ABCDEFGH',
                files: [{ name: '1x.avif' }],
              },
            },
          ],
        },
      },
    });
  };

  const items = await searchSevenTvEmotes('aemeath', 12, mockFetch);
  assert.equal((capturedBody?.variables as Record<string, unknown>)?.query, 'aemeath');
  assert.deepEqual((capturedBody?.variables as Record<string, unknown>)?.filter, { animated: true });
  assert.equal(items.length, 4);

  assert.equal(items[0].category, '7tv');
  assert.equal(items[0].name, 'AemeathDance');
  assert.equal(items[0].previewUrl, 'https://cdn.7tv.app/emote/01KGXH51P4Q9JG7THXVBJ4ECHD/4x.webp');
  assert.deepEqual(items[0].asset, {
    type: 'animated-image',
    imageUrl: 'https://cdn.7tv.app/emote/01KGXH51P4Q9JG7THXVBJ4ECHD/4x.webp',
    source: '7tv',
  });

  assert.equal(items[1].previewUrl, 'https://cdn.7tv.app/emote/01ABCDEF1234567890ABCDEFGH/3x.webp');
  assert.equal(items[2].previewUrl, 'https://cdn.7tv.app/emote/01ZZZZZZ1234567890ABCDEFGH/4x.gif');
  assert.equal(items[3].previewUrl, 'https://cdn.7tv.app/emote/01YYYYYY1234567890ABCDEFGH/1x.avif');
});

test('searchSevenTvEmotes and resolveSevenTvEmoteById fail gracefully on 502 HTML and invalid JSON', async () => {
  const badGatewayFetch: typeof fetch = async () =>
    htmlResponse('<html><body><h1>502 Bad Gateway</h1></body></html>', 502);

  await assert.rejects(() => searchSevenTvEmotes('aemeath', 10, badGatewayFetch), /502|7TV/i);

  const nonJson200Fetch: typeof fetch = async () =>
    htmlResponse('<html><body>Cloudflare maintenance</body></html>', 200);

  await assert.rejects(() => searchSevenTvEmotes('doro', 10, nonJson200Fetch), /JSON|7TV/i);

  const notFoundFetch: typeof fetch = async () => jsonResponse({ data: { emote: null } });
  const missing = await resolveSevenTvEmoteById('01KGXH51P4Q9JG7THXVBJ4ECHD', notFoundFetch);
  assert.equal(missing, null);

  const foundFetch: typeof fetch = async () =>
    jsonResponse({
      data: {
        emote: {
          id: '01KGXH51P4Q9JG7THXVBJ4ECHD',
          name: 'AemeathWave',
          tags: ['aemeath'],
          host: {
            url: '//cdn.7tv.app/emote/01KGXH51P4Q9JG7THXVBJ4ECHD',
            files: [{ name: '2x.webp' }],
          },
        },
      },
    });
  const found = await resolveSevenTvEmoteById(
    'https://7tv.app/emotes/01KGXH51P4Q9JG7THXVBJ4ECHD',
    foundFetch,
  );
  assert.equal(found?.previewUrl, 'https://cdn.7tv.app/emote/01KGXH51P4Q9JG7THXVBJ4ECHD/2x.webp');
});

test('fetchCodexPets normalizes API array and derives petJsonUrl next to spritesheet.webp, failing gracefully on HTML error', async () => {
  let capturedTimeoutSignal: AbortSignal | undefined;
  const mockFetch: typeof fetch = async (input, init) => {
    assert.equal(String(input), CODEX_PET_API_URL);
    capturedTimeoutSignal = init?.signal ?? undefined;
    return jsonResponse([
      {
        slug: 'aemeath',
        name: 'Aemeath',
        description: 'Pink singing chibi pet',
        image_url: 'https://codex-pet.org/pets/aemeath/spritesheet.webp?v=2',
        tags: ['anime', 'chibi'],
      },
      {
        slug: 'doro',
        name: 'Doro',
        description: 'Chaotic Doro pet',
        image_url: 'https://codex-pet.org/pets/doro/spritesheet.webp',
        tags: ['meme'],
      },
    ]);
  };

  const items = await fetchCodexPets(mockFetch);
  assert.ok(capturedTimeoutSignal instanceof AbortSignal);
  assert.equal(items.length, 2);
  assert.equal(items[0].category, 'codex-pet');
  assert.equal(items[0].name, 'Aemeath');
  assert.equal(items[0].previewUrl, 'https://codex-pet.org/pets/aemeath/spritesheet.webp?v=2');
  assert.deepEqual(items[0].asset, {
    type: 'codex-spritesheet',
    slug: 'aemeath',
    spritesheetUrl: 'https://codex-pet.org/pets/aemeath/spritesheet.webp?v=2',
    petJsonUrl: 'https://codex-pet.org/pets/aemeath/pet.json',
  });

  const errorFetch: typeof fetch = async () => htmlResponse('<html>502 Bad Gateway</html>', 502);
  await assert.rejects(() => fetchCodexPets(errorFetch), /502|Codex Pet/i);
});

test('filterCodexPets matches case-insensitively across name, id/slug, description, tags, and optional tag filter', () => {
  const sampleItems: CatalogItem[] = [
    {
      id: 'codex-aemeath',
      name: 'Aemeath',
      category: 'codex-pet',
      tags: ['Anime', 'Music'],
      description: 'Lalala starlight idol',
      asset: {
        type: 'codex-spritesheet',
        slug: 'aemeath',
        spritesheetUrl: 'https://codex-pet.org/pets/aemeath/spritesheet.webp',
      },
    },
    {
      id: 'codex-doro',
      name: 'Gremlin',
      category: 'codex-pet',
      tags: ['Nikke', 'Meme'],
      description: 'Orange-eating Doro creature',
      asset: {
        type: 'codex-spritesheet',
        slug: 'doro',
        spritesheetUrl: 'https://codex-pet.org/pets/doro/spritesheet.webp',
      },
    },
  ];

  assert.equal(filterCodexPets(sampleItems, 'AEMEATH').length, 1);
  assert.equal(filterCodexPets(sampleItems, 'doro').length, 1);
  assert.equal(filterCodexPets(sampleItems, 'starlight').length, 1);
  assert.equal(filterCodexPets(sampleItems, '', 'anime').length, 1);
  assert.equal(filterCodexPets(sampleItems, 'doro', 'anime').length, 0);
});

test('inferSpritesheetGrid handles all 4 branches (explicit pet.json, horizontal strip, 4x4 square grid, 1x1 fallback)', () => {
  assert.deepEqual(
    inferSpritesheetGrid(512, 256, {
      frameWidth: 64,
      frameHeight: 64,
      cols: 8,
      rows: 4,
      frameCount: 30,
      fps: 12,
    }),
    { frameWidth: 64, frameHeight: 64, cols: 8, rows: 4, frameCount: 30, fps: 12 },
  );

  assert.deepEqual(
    inferSpritesheetGrid(384, 128, { frame_width: 128, frame_height: 128 }),
    { frameWidth: 128, frameHeight: 128, cols: 3, rows: 1, frameCount: 3, fps: 8 },
  );

  assert.deepEqual(inferSpritesheetGrid(1024, 128), {
    frameWidth: 128,
    frameHeight: 128,
    cols: 8,
    rows: 1,
    frameCount: 8,
    fps: 8,
  });

  assert.deepEqual(inferSpritesheetGrid(512, 512), {
    frameWidth: 128,
    frameHeight: 128,
    cols: 4,
    rows: 4,
    frameCount: 16,
    fps: 8,
  });

  assert.deepEqual(inferSpritesheetGrid(300, 200), {
    frameWidth: 300,
    frameHeight: 200,
    cols: 1,
    rows: 1,
    frameCount: 1,
    fps: 8,
  });

  // Fractional frame dimensions < 1 must be ignored rather than producing 0x0 frames.
  assert.deepEqual(inferSpritesheetGrid(256, 256, { frameWidth: 0.5, frameHeight: 0.5 }), {
    frameWidth: 64,
    frameHeight: 64,
    cols: 4,
    rows: 4,
    frameCount: 16,
    fps: 8,
  });
});

test('resolveCustomMediaUrl enforces http/https allowlist, handles direct images, 7TV pages, og:image HTML, and fails actionably', async () => {
  await assert.rejects(() => resolveCustomMediaUrl('javascript:alert(1)'), /scheme|http|https/i);
  await assert.rejects(() => resolveCustomMediaUrl('file:///C:/Windows/win.ini'), /scheme|http|https/i);
  await assert.rejects(() => resolveCustomMediaUrl('not a url'), /invalid url/i);

  const direct = await resolveCustomMediaUrl('https://cdn.example.com/memes/aemeath.WEBP?size=large');
  assert.deepEqual(direct, {
    imageUrl: 'https://cdn.example.com/memes/aemeath.WEBP?size=large',
    title: 'aemeath.WEBP',
    source: 'direct',
  });

  const contentTypeImageFetch: typeof fetch = async () =>
    new Response('GIF89a', {
      status: 200,
      headers: { 'content-type': 'image/gif' },
    });
  const directByHeader = await resolveCustomMediaUrl(
    'https://cdn.example.com/media/abc123',
    contentTypeImageFetch,
  );
  assert.deepEqual(directByHeader, {
    imageUrl: 'https://cdn.example.com/media/abc123',
    title: 'abc123',
    source: 'direct',
  });

  const sevenTvFetch: typeof fetch = async () =>
    jsonResponse({
      data: {
        emote: {
          id: '01KGXH51P4Q9JG7THXVBJ4ECHD',
          name: 'AemeathSing',
          tags: ['aemeath'],
          host: {
            url: '//cdn.7tv.app/emote/01KGXH51P4Q9JG7THXVBJ4ECHD',
            files: [{ name: '4x.webp' }],
          },
        },
      },
    });
  const sevenTvResolved = await resolveCustomMediaUrl(
    'https://7tv.app/emotes/01KGXH51P4Q9JG7THXVBJ4ECHD',
    sevenTvFetch,
  );
  assert.deepEqual(sevenTvResolved, {
    imageUrl: 'https://cdn.7tv.app/emote/01KGXH51P4Q9JG7THXVBJ4ECHD/4x.webp',
    title: 'AemeathSing',
    source: '7tv',
  });

  const tenorHtmlFetch: typeof fetch = async () =>
    htmlResponse(`
      <html>
        <head>
          <meta property="og:title" content="Doro Dance GIF" />
          <meta content="https://media.tenor.com/abc123/doro.gif?w=400&amp;h=400" property="og:image" />
        </head>
      </html>
    `);
  const ogResolved = await resolveCustomMediaUrl('https://tenor.com/view/doro-dance-gif-999', tenorHtmlFetch);
  assert.deepEqual(ogResolved, {
    imageUrl: 'https://media.tenor.com/abc123/doro.gif?w=400&h=400',
    title: 'Doro Dance GIF',
    source: 'og-image',
  });

  const blockedHtmlFetch: typeof fetch = async () =>
    htmlResponse('<html><body>Please enable JavaScript to view this GIF</body></html>');
  await assert.rejects(
    () => resolveCustomMediaUrl('https://giphy.com/gifs/blocked-page', blockedHtmlFetch),
    /Copy Image Address/i,
  );

  const unsafeOgFetch: typeof fetch = async () =>
    htmlResponse('<meta property="og:image" content="javascript:alert(1)" />');
  await assert.rejects(
    () => resolveCustomMediaUrl('https://evil.example.com/page', unsafeOgFetch),
    /Copy Image Address|scheme/i,
  );
});
