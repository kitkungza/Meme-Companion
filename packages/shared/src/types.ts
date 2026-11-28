/** Playback trigger mode for a floating companion. */
export type PlayMode = 'hover' | 'always';

/** Supported preset size names for floating companions. */
export type SizePreset = 'small' | 'medium' | 'large';

/** Pixel dimensions corresponding to each {@link SizePreset}. */
export const SIZE_PX: Record<SizePreset, number> = {
  small: 120,
  medium: 180,
  large: 240,
};

/** Hard cap on simultaneous floating companion windows. */
export const MAX_COMPANIONS = 8;

/** Identifiers for the six poses in the built-in Aemeath TikTok pack. */
export type AemeathPoseId =
  | 'bell'
  | 'red-button'
  | 'lightsticks'
  | 'megaphone'
  | 'headpat'
  | 'cat-glasses';

/** Identifiers for built-in offline animated rigs. */
export type BuiltinRigId =
  | 'aemeath-lalala'
  | 'bongo-cat'
  | 'oiia-cat'
  | 'doro-chibi';

/** Discriminated union describing a companion's visual/audio asset source. */
export type CharacterAsset =
  | {
      type: 'builtin-rig';
      rigId: BuiltinRigId;
      lockedPoseId?: AemeathPoseId;
      caption?: string;
    }
  | {
      type: 'animated-image';
      imageUrl: string;
      caption?: string;
      audioPath?: string;
      source?: '7tv' | 'custom';
    }
  | {
      type: 'codex-spritesheet';
      slug: string;
      spritesheetUrl: string;
      petJsonUrl?: string;
      caption?: string;
    };

/** Identifiers for built-in meme sound presets (plus `'custom'` for attached audio files). */
export type SoundPresetId =
  | 'lalala'
  | 'pipipi'
  | 'honk'
  | 'boing'
  | 'bongo'
  | 'oiia'
  | 'sparkle'
  | 'custom';

/** Runtime state for a single floating companion instance. */
export interface CompanionInstance {
  id: string;
  name: string;
  asset: CharacterAsset;
  x: number;
  y: number;
  size: number;
  playMode: PlayMode;
  muted: boolean;
  soundPreset?: SoundPresetId;
  audioPath?: string;
  poseIndex: number;
  visible: boolean;
}

/** Entry displayed in the VS Code character gallery catalog. */
export interface CatalogItem {
  id: string;
  name: string;
  category: 'builtin' | '7tv' | 'codex-pet' | 'custom';
  previewUrl?: string;
  tags: string[];
  description?: string;
  asset: CharacterAsset;
}

/** Connection metadata written by the singleton Electron overlay server. */
export interface SessionInfo {
  port: number;
  token: string;
  pid: number;
  startedAt: string;
}

/** Commands sent from the VS Code extension client to the overlay server. */
export type BridgeCommand =
  | { type: 'sync-all'; companions: CompanionInstance[] }
  | { type: 'spawn'; companion: CompanionInstance }
  | { type: 'update'; id: string; patch: Partial<Omit<CompanionInstance, 'id'>> }
  | { type: 'remove'; id: string }
  | { type: 'next-pose'; id: string }
  | { type: 'set-all-visibility'; visible: boolean }
  | { type: 'set-config'; poseCycleMs?: number }
  | { type: 'shutdown' };

/** Events broadcast from the overlay server to connected VS Code clients. */
export type BridgeEvent =
  | { type: 'hello'; session: SessionInfo; companions: CompanionInstance[]; poseCycleMs?: number }
  | { type: 'state-sync'; companions: CompanionInstance[]; poseCycleMs?: number }
  | { type: 'moved'; id: string; x: number; y: number }
  | { type: 'updated'; companion: CompanionInstance }
  | { type: 'closed'; id: string }
  | { type: 'open-gallery' }
  | { type: 'error'; message: string; code?: string };

/** On-disk extension persistence payload stored in VS Code globalStorage. */
export interface PersistedState {
  version: 1;
  companions: CompanionInstance[];
  customItems: CatalogItem[];
  favorites: string[];
}
