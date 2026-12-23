import { create } from 'zustand';

export type MediaKind = 'audio' | 'video';

export interface MediaInfo {
  title: string;
  serverUuidShort: string;
  directory: string;
  file: string;
  action: string;
}

export interface MediaGraph {
  context: AudioContext;
  source: MediaElementAudioSourceNode;
  analyser: AnalyserNode;
}

export interface MediaEntry {
  key: string;
  kind: MediaKind;
  element: HTMLMediaElement;
  info: MediaInfo | null;
  graph: MediaGraph | null;
  holders: number;
  keepAlive: (() => boolean) | null;
  detach: () => void;
}

interface MediaRegistryStore {
  version: number;
}

export const useMediaRegistryStore = create<MediaRegistryStore>(() => ({ version: 0 }));

const entries = new Map<string, MediaEntry>();

function parkingLot() {
  let lot = document.getElementById('dev-tomaxikz-filetools-media-park');
  if (!lot) {
    lot = document.createElement('div');
    lot.id = 'dev-tomaxikz-filetools-media-park';
    lot.style.display = 'none';
    document.body.appendChild(lot);
  }

  return lot;
}

const notify = () => useMediaRegistryStore.setState((state) => ({ version: state.version + 1 }));

export function disposeMedia(entry: MediaEntry) {
  if (entries.get(entry.key) !== entry) {
    return;
  }

  entries.delete(entry.key);
  entry.detach();
  entry.element.pause();
  entry.element.removeAttribute('src');
  entry.element.load();
  entry.element.remove();
  entry.graph?.source.disconnect();
  entry.graph?.analyser.disconnect();
  entry.graph?.context.close().catch(() => undefined);
  entry.graph = null;
  syncPolling();
  notify();
}

export function acquireMedia(key: string, kind: MediaKind, create: () => HTMLMediaElement): MediaEntry {
  let entry = entries.get(key);
  if (!entry || entry.kind !== kind) {
    if (entry) {
      disposeMedia(entry);
    }
    const element = create();
    const onChange = () => notify();
    const onEnded = () => {
      if (entry && entry.holders === 0) {
        disposeMedia(entry);
      }
    };
    element.addEventListener('play', onChange);
    element.addEventListener('pause', onChange);
    element.addEventListener('ended', onEnded);
    entry = {
      key,
      kind,
      element,
      info: null,
      graph: null,
      holders: 0,
      keepAlive: null,
      detach: () => {
        element.removeEventListener('play', onChange);
        element.removeEventListener('pause', onChange);
        element.removeEventListener('ended', onEnded);
      },
    };
    entries.set(key, entry);
  }

  entry.holders++;
  notify();

  return entry;
}

const KEEP_ALIVE_CHECK_MS = 200;
const KEEP_ALIVE_POLL_MS = 500;
let pollTimer = 0;

function onItsServer(entry: MediaEntry) {
  const server = entry.info?.serverUuidShort;
  if (!server) {
    return true;
  }

  const shown = /\/server\/([^/?#]+)/.exec(window.location.pathname)?.[1];
  return !!shown && shown.startsWith(server);
}

function shouldDisposeBackgroundMedia(entry: MediaEntry) {
  if (entry.holders !== 0) {
    return false;
  }
  if (!onItsServer(entry)) {
    return true;
  }

  return entry.keepAlive ? !entry.keepAlive() : false;
}

function checkKeepAlive() {
  const registeredMedia = [...entries.values()];
  for (const entry of registeredMedia) {
    if (shouldDisposeBackgroundMedia(entry)) {
      disposeMedia(entry);
    }
  }
}

function syncPolling() {
  const needed = [...entries.values()].some((entry) => entry.holders === 0);
  if (needed && !pollTimer) {
    pollTimer = window.setInterval(() => {
      checkKeepAlive();
      syncPolling();
    }, KEEP_ALIVE_POLL_MS);
  } else if (!needed && pollTimer) {
    window.clearInterval(pollTimer);
    pollTimer = 0;
  }
}

export function releaseMedia(entry: MediaEntry, keepAlive?: () => boolean) {
  if (entries.get(entry.key) !== entry) {
    return;
  }

  entry.holders = Math.max(0, entry.holders - 1);
  entry.keepAlive = keepAlive ?? null;
  if (entry.holders === 0) {
    if (entry.element.paused || entry.element.ended || !onItsServer(entry)) {
      disposeMedia(entry);
      return;
    }

    if (entry.element.isConnected || entry.element.parentElement) {
      parkingLot().appendChild(entry.element);
    }
    if (keepAlive) {
      window.setTimeout(() => {
        if (entries.get(entry.key) === entry && shouldDisposeBackgroundMedia(entry)) {
          disposeMedia(entry);
        }
      }, KEEP_ALIVE_CHECK_MS);
    }
  }

  syncPolling();
  notify();
}

export function setMediaInfo(entry: MediaEntry, info: MediaInfo) {
  entry.info = info;
  notify();
}

export function ensureMediaGraph(entry: MediaEntry): MediaGraph | null {
  if (entry.graph) {
    return entry.graph;
  }

  try {
    const context = new AudioContext();
    const source = context.createMediaElementSource(entry.element);
    const analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0;
    analyser.minDecibels = -85;
    analyser.maxDecibels = -8;
    source.connect(analyser);
    analyser.connect(context.destination);
    entry.graph = { context, source, analyser };
  } catch {
    entry.graph = null;
  }

  return entry.graph;
}

export function backgroundMedia(): MediaEntry[] {
  return [...entries.values()].filter((entry) => entry.holders === 0 && !entry.element.ended);
}

export function playingMedia(server: string): MediaEntry[] {
  return [...entries.values()].filter(
    (entry) =>
      !entry.element.paused &&
      !entry.element.ended &&
      !!entry.info?.serverUuidShort &&
      server.startsWith(entry.info.serverUuidShort),
  );
}
