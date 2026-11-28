import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AEMEATH_POSES,
  BUILTIN_CATALOG,
  MAX_COMPANIONS,
  SIZE_PX,
  SOUND_PRESETS,
  createDefaultCompanion,
  getNextAemeathPose,
  inferDefaultSoundPreset,
  type AemeathPoseId,
} from '../src/index';

test('AEMEATH_POSES defines all 6 TikTok poses in exact order with exact captions', () => {
  assert.equal(AEMEATH_POSES.length, 6);
  assert.deepEqual(
    AEMEATH_POSES.map((p) => p.id),
    ['bell', 'red-button', 'lightsticks', 'megaphone', 'headpat', 'cat-glasses'],
  );
  assert.deepEqual(
    AEMEATH_POSES.map((p) => p.caption),
    [
      'lalalalalalalalala',
      '飞飞飞飞飞飞飞飞',
      '啦啦啦啦啦啦啦啦啦',
      '啦啦啦啦啦啦啦啦啦',
      'lalalalalalalalala',
      '啦啦啦啦~',
    ],
  );
});

test('BUILTIN_CATALOG contains full 6-pose Aemeath, 6 single poses, and 3 extra offline rigs (10 items)', () => {
  assert.equal(BUILTIN_CATALOG.length, 10);

  const builtinRigIds = BUILTIN_CATALOG.map((item) => {
    assert.equal(item.category, 'builtin');
    assert.equal(item.asset.type, 'builtin-rig');
    return item.asset.rigId;
  });

  const aemeathItems = BUILTIN_CATALOG.filter(
    (item) => item.asset.type === 'builtin-rig' && item.asset.rigId === 'aemeath-lalala',
  );
  assert.equal(aemeathItems.length, 7);

  const unlockedAemeath = aemeathItems.filter(
    (item) => item.asset.type === 'builtin-rig' && item.asset.lockedPoseId === undefined,
  );
  assert.equal(unlockedAemeath.length, 1);

  const lockedPoses = aemeathItems
    .filter((item) => item.asset.type === 'builtin-rig' && item.asset.lockedPoseId !== undefined)
    .map((item) => (item.asset.type === 'builtin-rig' ? item.asset.lockedPoseId : undefined));
  assert.deepEqual(lockedPoses, [
    'bell',
    'red-button',
    'lightsticks',
    'megaphone',
    'headpat',
    'cat-glasses',
  ]);

  assert.ok(builtinRigIds.includes('bongo-cat'));
  assert.ok(builtinRigIds.includes('oiia-cat'));
  assert.ok(builtinRigIds.includes('doro-chibi'));
});

test('getNextAemeathPose wraps from cat-glasses back to bell and cycles sequentially', () => {
  assert.equal(getNextAemeathPose('cat-glasses'), 'bell');

  const expectedOrder: AemeathPoseId[] = [
    'bell',
    'red-button',
    'lightsticks',
    'megaphone',
    'headpat',
    'cat-glasses',
  ];
  let current: AemeathPoseId = 'bell';
  for (let i = 1; i <= expectedOrder.length; i++) {
    current = getNextAemeathPose(current);
    assert.equal(current, expectedOrder[i % expectedOrder.length]);
  }
});

test('createDefaultCompanion uses default settings and honors optional pos and name', () => {
  const defaultCompanion = createDefaultCompanion(BUILTIN_CATALOG[0].asset, 'c1');
  assert.equal(defaultCompanion.id, 'c1');
  assert.equal(defaultCompanion.playMode, 'hover');
  assert.equal(defaultCompanion.muted, false);
  assert.equal(defaultCompanion.soundPreset, 'lalala');
  assert.equal(defaultCompanion.size, 180);
  assert.equal(defaultCompanion.visible, true);
  assert.equal(defaultCompanion.poseIndex, 0);
  assert.equal(typeof defaultCompanion.x, 'number');
  assert.equal(typeof defaultCompanion.y, 'number');
  assert.ok(defaultCompanion.name.length > 0);

  const customCompanion = createDefaultCompanion(
    BUILTIN_CATALOG[7].asset,
    'c2',
    { x: 420, y: 260 },
    'Desk Bongo',
  );
  assert.equal(customCompanion.id, 'c2');
  assert.equal(customCompanion.x, 420);
  assert.equal(customCompanion.y, 260);
  assert.equal(customCompanion.name, 'Desk Bongo');
  assert.equal(customCompanion.playMode, 'hover');
  assert.equal(customCompanion.muted, false);
  assert.equal(customCompanion.soundPreset, 'bongo');
  assert.equal(customCompanion.size, 180);
  assert.equal(customCompanion.visible, true);
  assert.equal(customCompanion.poseIndex, 0);
});

test('SOUND_PRESETS and inferDefaultSoundPreset match meme names and custom audio', () => {
  assert.ok(SOUND_PRESETS.length >= 7);
  assert.equal(
    inferDefaultSoundPreset('AemeathDrive', {
      type: 'animated-image',
      imageUrl: 'https://cdn.7tv.app/emote/abc/4x.webp',
      source: '7tv',
    }),
    'honk',
  );
  assert.equal(
    inferDefaultSoundPreset('AemeathSmile', {
      type: 'animated-image',
      imageUrl: 'https://cdn.7tv.app/emote/abc/4x.webp',
      source: '7tv',
    }),
    'lalala',
  );
  assert.equal(
    inferDefaultSoundPreset('CustomClip', {
      type: 'animated-image',
      imageUrl: 'https://example.com/a.gif',
      audioPath: 'C:/custom/lalala.mp3',
      source: 'custom',
    }),
    'custom',
  );
});

test('MAX_COMPANIONS and SIZE_PX match global constraints', () => {
  assert.equal(MAX_COMPANIONS, 8);
  assert.deepEqual(SIZE_PX, {
    small: 120,
    medium: 180,
    large: 240,
  });
});
