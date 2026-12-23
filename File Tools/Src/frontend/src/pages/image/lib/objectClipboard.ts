import { type Annotation, copyStep, placeCopies } from './editorState.ts';
import { cloneCanvas, releaseCanvas } from './raster.ts';

export const OBJECTS_TYPE = 'application/x-dev-tomaxikz-filetools-objects';

interface Clip {
  token: string;
  items: Annotation[];
  pastes: number;
  onSystem: boolean;
}

let clip: Clip | null = null;

const ownPixels = (items: Annotation[]) =>
  items.map((item) => ({ ...item, source: item.source ? cloneCanvas(item.source) : null }));

export function copyObjects(items: Annotation[], cut: boolean, onSystem: boolean): string {
  for (const item of clip?.items ?? [])
    if (item.source) {
      releaseCanvas(item.source);
    }
  const token = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  clip = { token, items: ownPixels(items), pastes: cut ? 0 : 1, onSystem };

  return token;
}

export const copiedOnlyHere = () => !!clip && !clip.onSystem;

export function pasteObjects(token: string | null, width: number, height: number): Annotation[] | null {
  if (!clip || (token !== null && clip.token !== token)) {
    return null;
  }

  const offset = clip.pastes * copyStep(width, height);
  clip.pastes += 1;

  return placeCopies(ownPixels(clip.items), offset, width, height);
}
