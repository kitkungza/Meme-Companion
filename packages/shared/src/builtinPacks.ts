import {
  SIZE_PX,
  type AemeathPoseId,
  type BuiltinRigId,
  type CatalogItem,
  type CharacterAsset,
  type CompanionInstance,
  type SoundPresetId,
} from './types';

/** Ordered list of selectable meme sound presets for any companion. */
export const SOUND_PRESETS: ReadonlyArray<{ id: SoundPresetId; label: string }> = [
  { id: 'lalala', label: 'Lalala Meme ♪' },
  { id: 'pipipi', label: 'Pipipi / Fei-Fei ⚡' },
  { id: 'honk', label: 'Beep-Beep Honk 🚗' },
  { id: 'boing', label: 'Cartoon Boing 🎈' },
  { id: 'bongo', label: 'Bongo Tap 🥁' },
  { id: 'oiia', label: 'OIIA Spin 🌀' },
  { id: 'sparkle', label: 'Anime Sparkle ✨' },
  { id: 'custom', label: 'Custom Audio 🎵' },
];

export const VALID_SOUND_PRESETS: ReadonlySet<SoundPresetId> = new Set(
  SOUND_PRESETS.map((preset) => preset.id),
);

/** Picks a fun default sound preset based on companion name and asset type. */
export function inferDefaultSoundPreset(name: string, asset: CharacterAsset): SoundPresetId {
  if (asset.type === 'animated-image' && typeof asset.audioPath === 'string' && asset.audioPath.trim()) {
    return 'custom';
  }
  if (asset.type === 'builtin-rig') {
    if (asset.rigId === 'bongo-cat') {
      return 'bongo';
    }
    if (asset.rigId === 'oiia-cat') {
      return 'oiia';
    }
    if (asset.rigId === 'doro-chibi') {
      return 'boing';
    }
    return 'lalala';
  }
  const lower = (name || '').toLowerCase();
  if (/drive|car|honk|beep|vroom|bus|truck|wheel|drift/.test(lower)) {
    return 'honk';
  }
  if (/bongo|drum|tap|slap/.test(lower)) {
    return 'bongo';
  }
  if (/oiia|spin|kuru/.test(lower)) {
    return 'oiia';
  }
  if (/pipi|fei|飞|飛|button|bang/.test(lower)) {
    return 'pipipi';
  }
  if (/boing|bounce|jump|hop|doro/.test(lower)) {
    return 'boing';
  }
  return 'lalala';
}

/** Ordered list of all six poses in the built-in Aemeath TikTok meme pack. */
export const AEMEATH_POSES: ReadonlyArray<{
  id: AemeathPoseId;
  label: string;
  caption: string;
}> = [
  { id: 'bell', label: 'Bell', caption: 'lalalalalalalalala' },
  { id: 'red-button', label: 'Red Button Slam', caption: '飞飞飞飞飞飞飞飞' },
  { id: 'lightsticks', label: 'Dual Lightsticks', caption: '啦啦啦啦啦啦啦啦啦' },
  { id: 'megaphone', label: 'Megaphone', caption: '啦啦啦啦啦啦啦啦啦' },
  { id: 'headpat', label: 'Headpat', caption: 'lalalalalalalalala' },
  { id: 'cat-glasses', label: 'Cat-Ears & Glasses', caption: '啦啦啦啦~' },
];

const EXTRA_BUILTIN_ITEMS: CatalogItem[] = [
  {
    id: 'builtin-bongo-cat',
    name: 'Bongo Cat',
    category: 'builtin',
    tags: ['cat', 'bongo', 'meme', 'music', 'offline'],
    description: 'Classic desk-slapping Bongo Cat that plays on hover.',
    asset: {
      type: 'builtin-rig',
      rigId: 'bongo-cat',
      caption: 'BONGO BONGO!',
    },
  },
  {
    id: 'builtin-oiia-cat',
    name: 'OIIA Spinning Cat',
    category: 'builtin',
    tags: ['cat', 'oiia', 'spin', 'meme', 'offline'],
    description: 'Rapidly spinning O-I-I-A-I meme cat.',
    asset: {
      type: 'builtin-rig',
      rigId: 'oiia-cat',
      caption: 'O-I-I-A-I',
    },
  },
  {
    id: 'builtin-doro-chibi',
    name: 'Doro Chibi',
    category: 'builtin',
    tags: ['doro', 'chibi', 'gremlin', 'pink', 'offline'],
    description: 'Gremlin pink chibi bouncing with chaos energy.',
    asset: {
      type: 'builtin-rig',
      rigId: 'doro-chibi',
      caption: 'DORO DORO~',
    },
  },
];

/** Complete built-in offline catalog (full 6-pose Aemeath + 6 locked poses + 3 extra rigs). */
export const BUILTIN_CATALOG: CatalogItem[] = [
  {
    id: 'builtin-aemeath-lalala',
    name: 'Aemeath (Lalala 6-Pose Pack)',
    category: 'builtin',
    tags: ['aemeath', 'lalala', 'chibi', 'tiktok', 'anime', 'offline'],
    description: 'Full 6-pose Aemeath pack that cycles poses on hover and click.',
    asset: {
      type: 'builtin-rig',
      rigId: 'aemeath-lalala',
    },
  },
  ...AEMEATH_POSES.map((pose): CatalogItem => ({
    id: `builtin-aemeath-${pose.id}`,
    name: `Aemeath — ${pose.label}`,
    category: 'builtin',
    tags: ['aemeath', pose.id, 'chibi', 'lalala', 'offline'],
    description: `Single locked Aemeath pose (${pose.caption}).`,
    asset: {
      type: 'builtin-rig',
      rigId: 'aemeath-lalala',
      lockedPoseId: pose.id,
      caption: pose.caption,
    },
  })),
  ...EXTRA_BUILTIN_ITEMS,
];

/** Returns the next Aemeath pose ID in sequence, wrapping back to `'bell'`. */
export function getNextAemeathPose(current: AemeathPoseId): AemeathPoseId {
  const index = AEMEATH_POSES.findIndex((pose) => pose.id === current);
  if (index === -1) {
    return AEMEATH_POSES[0].id;
  }
  return AEMEATH_POSES[(index + 1) % AEMEATH_POSES.length].id;
}

const RIG_DEFAULT_NAMES: Record<BuiltinRigId, string> = {
  'aemeath-lalala': 'Aemeath',
  'bongo-cat': 'Bongo Cat',
  'oiia-cat': 'OIIA Spinning Cat',
  'doro-chibi': 'Doro Chibi',
};

function deriveCompanionName(asset: CharacterAsset): string {
  if (asset.type === 'builtin-rig') {
    if (asset.rigId === 'aemeath-lalala' && asset.lockedPoseId) {
      const pose = AEMEATH_POSES.find((p) => p.id === asset.lockedPoseId);
      if (pose) {
        return `Aemeath — ${pose.label}`;
      }
    }
    return RIG_DEFAULT_NAMES[asset.rigId];
  }
  if (asset.type === 'codex-spritesheet') {
    return asset.slug;
  }
  return asset.caption || 'Meme Companion';
}

/** Creates a {@link CompanionInstance} populated with global default settings. */
export function createDefaultCompanion(
  asset: CharacterAsset,
  id: string,
  pos?: { x: number; y: number },
  name?: string,
): CompanionInstance {
  const resolvedName = name ?? deriveCompanionName(asset);
  const soundPreset = inferDefaultSoundPreset(resolvedName, asset);
  const audioPath =
    asset.type === 'animated-image' && typeof asset.audioPath === 'string' && asset.audioPath.trim()
      ? asset.audioPath.trim()
      : undefined;
  return {
    id,
    name: resolvedName,
    asset,
    x: pos?.x ?? 100,
    y: pos?.y ?? 100,
    size: SIZE_PX.medium,
    playMode: 'hover',
    muted: false,
    soundPreset,
    ...(audioPath ? { audioPath } : {}),
    poseIndex: 0,
    visible: true,
  };
}
