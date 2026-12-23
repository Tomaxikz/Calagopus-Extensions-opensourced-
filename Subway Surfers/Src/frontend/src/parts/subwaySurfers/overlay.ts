import { CLIP_SOURCE as sdkClipSource, type ClipSourcePart, definePart, type Provided } from '../../sdk/parts';

export const DEFAULT_VIDEO_ID = 'OYqBLPc01Dg';

function readClipVideoId(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }

  // Read only an own data property to avoid invoking a provider's getter.
  const videoIdProperty = Object.getOwnPropertyDescriptor(value, 'youtubeVideoId');
  const youtubeVideoId: unknown = videoIdProperty?.value;
  const snapshot = { youtubeVideoId };

  if (!sdkClipSource.accepts(snapshot)) {
    return undefined;
  }

  return snapshot.youtubeVideoId;
}

export const CLIP_SOURCE = {
  ...sdkClipSource,
  accepts: (value: unknown): value is ClipSourcePart => readClipVideoId(value) !== undefined,
};

export function clipPlaylist(clips: Provided<ClipSourcePart>[]): string {
  const videoIds = new Set([DEFAULT_VIDEO_ID]);

  for (const clip of clips) {
    try {
      const videoId = readClipVideoId(clip.value);
      if (videoId !== undefined) {
        videoIds.add(videoId);
      }
    } catch {
      // A provider can revoke its clip after registry validation.
      continue;
    }
  }

  return [...videoIds].join(',');
}

export const HIDDEN_ROUTE = definePart<string>(
  'dev.tomaxikz.subwaysurfersmeme/hidden-route/v1',
  'Panel routes that hide the gameplay overlay',
  (value): value is string => typeof value === 'string' && /^\/(?:[^/?#\s]+\/)*[^/?#\s]+$/.test(value),
);

export function hidesOverlay(pathname: string, routes: Provided<string>[]): boolean {
  return routes.some(({ value: prefix }) => pathname === prefix || pathname.startsWith(prefix + '/'));
}
