import type { ExtensionContext } from 'shared';
import type { FileEditorStringContentProps } from 'shared/src/registries/pages/server/files';
import { Component, type ComponentType, type ReactNode, useMemo, useSyncExternalStore } from 'react';
import { CORE } from './contract';

// A part is something one extension offers and another can use: a component, a function or plain data.
// Extensions never import each other. Both sides only share a key, and Extension Core passes the value along.
// Every function here is safe to call when Core or the other extension is missing: it returns false or an
// empty list instead of throwing, so an integration that is not available simply does not show up.

export interface Part<T> {
  readonly key: string;
  readonly title: string;
  readonly accepts: (value: unknown) => value is T;
}

export interface Provided<T> {
  readonly id: string;
  readonly label: string;
  readonly value: T;
}

export interface PartSummary {
  key: string;
  title: string;
  providers: { id: string; label: string }[];
  users: string[];
}

interface CoreParts {
  providePartV2(key: string, title: string, provider: Provided<unknown>): boolean;
  getPartsV2(key: string): Provided<unknown>[];
  usePartV2(key: string, title: string, user: string): boolean;
  subscribePartsV2(listener: () => void): () => void;
  partsVersionV2(): number;
  registerCapabilityV1(key: string, provider: { id: string }): boolean;
  getCapabilitiesV1(key: string): { id: string; label?: unknown }[];
}

function findCore(ctx: ExtensionContext): Partial<CoreParts> | undefined {
  try {
    return ctx.extensions.find((ext) => ext.packageName === CORE) as Partial<CoreParts> | undefined;
  } catch {
    return undefined;
  }
}

function accepted<T>(part: Part<T>, value: unknown): value is T {
  try {
    return part.accepts(value);
  } catch {
    return false;
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

// Keys look like `<owner package>/<name>/v<number>`. Bump the number when the value's shape changes.
export function definePart<T>(key: string, title: string, accepts: (value: unknown) => value is T): Part<T> {
  return { key, title, accepts };
}

// Offer a value under a part. Returns false when Core is missing or inactive, or the value has the wrong shape.
export function providePart<T>(ctx: ExtensionContext, part: Part<T>, provider: Provided<T>): boolean {
  try {
    if (!provider.id || !accepted(part, provider.value)) {
      return false;
    }

    const core = findCore(ctx);
    if (core?.providePartV2) {
      return core.providePartV2(part.key, part.title, provider) === true;
    }
    if (core?.registerCapabilityV1 && isObject(provider.value)) {
      return (
        core.registerCapabilityV1(part.key, { ...provider.value, id: provider.id, label: provider.label }) === true
      );
    }

    return false;
  } catch {
    return false;
  }
}

// Everything currently offered under a part. Values with the wrong shape are left out.
export function getParts<T>(ctx: ExtensionContext, part: Part<T>): Provided<T>[] {
  try {
    const core = findCore(ctx);
    const found: Provided<unknown>[] = core?.getPartsV2
      ? core.getPartsV2(part.key)
      : (core?.getCapabilitiesV1?.(part.key) ?? []).map((value) => ({
          id: value.id,
          label: typeof value.label === 'string' ? value.label : value.id,
          value,
        }));
    return found.filter((provider): provider is Provided<T> => accepted(part, provider.value));
  } catch {
    return [];
  }
}

// Tell Core that `user` reads this part, so the Compatibility page can show the connection.
export function declarePartUse<T>(ctx: ExtensionContext, part: Part<T>, user: string): boolean {
  try {
    return findCore(ctx)?.usePartV2?.(part.key, part.title, user) === true;
  } catch {
    return false;
  }
}

const noSubscription = () => () => undefined;
const noVersion = () => 0;

// React hook version of getParts. Re-renders when an extension provides something later.
export function useParts<T>(ctx: ExtensionContext, part: Part<T>): Provided<T>[] {
  const core = findCore(ctx);
  const version = useSyncExternalStore(
    core?.subscribePartsV2 ? (listener) => core.subscribePartsV2!(listener) : noSubscription,
    core?.partsVersionV2 ? () => core.partsVersionV2!() : noVersion,
  );
  return useMemo(() => getParts(ctx, part), [ctx, part, version]);
}

// Wrap anything rendered from another extension in this. If it throws, the fallback is shown instead of the
// whole page crashing.
export class PartBoundary extends Component<{ fallback?: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.warn('[Extension Core] a shared part failed to render', error);
  }

  render() {
    return this.state.failed ? (this.props.fallback ?? null) : this.props.children;
  }
}

// Renders every component offered under a part, each inside its own boundary.
export function PartSlot<P extends object>({
  ctx,
  part,
  props,
  fallback,
}: {
  ctx: ExtensionContext;
  part: Part<ComponentType<P>>;
  props: P;
  fallback?: ReactNode;
}) {
  const provided = useParts(ctx, part);
  if (provided.length === 0) {
    return fallback ?? null;
  }

  return provided.map(({ id, value: Shown }) => (
    <PartBoundary key={id}>
      <Shown {...props} />
    </PartBoundary>
  ));
}

// Known parts. Add new ones here so both sides agree on the key and the shape.

export interface FileEditorPart {
  matches: (path: string) => boolean;
  component: ComponentType<FileEditorStringContentProps>;
}

// Owned by File Tools: an editor that can open a file inside the file manager.
export const FILE_EDITOR = definePart<FileEditorPart>(
  'dev.tomaxikz.filetools/file-editor/v1',
  'File editors',
  (value): value is FileEditorPart =>
    isObject(value) && typeof value.matches === 'function' && typeof value.component === 'function',
);

function hasComponent(value: unknown): value is { component: ComponentType<never> } {
  return isObject(value) && typeof value.component === 'function';
}

function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[\da-f]{6}$/i.test(value);
}

export interface PlayerOverviewProps {
  serverUuid: string;
  playerId: string;
  playerName: string;
  online: boolean;
  game: 'auto' | 'minecraft_java' | 'minecraft_bedrock' | 'rust' | 'hytale' | 'fivem';
}

export interface PlayerOverviewPanelPart {
  component: ComponentType<PlayerOverviewProps>;
}

// Owned by Player Manager: an extra panel at the end of a player's Overview tab.
export const PLAYER_OVERVIEW_PANEL = definePart<PlayerOverviewPanelPart>(
  'dev.tomaxikz.playermanager/player-overview-panel/v1',
  'Player overview panels',
  (value): value is PlayerOverviewPanelPart => hasComponent(value),
);

export interface ImportPanelPart {
  component: ComponentType<{ serverUuid: string }>;
}

// Owned by Server Importer: an extra card beside the Connection and Files cards. The provider's label is the heading.
export const IMPORT_PANEL = definePart<ImportPanelPart>(
  'dev.tomaxikz.serverimporter/import-panel/v1',
  'Import panels',
  (value): value is ImportPanelPart => hasComponent(value),
);

export interface PluginActionProps {
  readonly serverUuid: string;
  readonly directory: string;
  readonly file: string;
  readonly name: string;
  readonly version: string | null;
  readonly enabled: boolean;
}

export interface PluginActionPart {
  matches: (plugin: PluginActionProps) => boolean;
  component: ComponentType<PluginActionProps>;
}

// Owned by Plugin Manager: an action shown on an installed plugin's row when `matches` returns true.
export const PLUGIN_ACTION = definePart<PluginActionPart>(
  'dev.tomaxikz.plugininstaller/plugin-action/v1',
  'Installed plugin actions',
  (value): value is PluginActionPart =>
    hasComponent(value) && typeof (value as { matches?: unknown }).matches === 'function',
);

export interface ChatSuggestionPart {
  label: string;
  prompt: string;
}

// Owned by AI Assistant: a suggested prompt for the empty chat. Label up to 80 characters, prompt up to 32,000.
export const CHAT_SUGGESTION = definePart<ChatSuggestionPart>(
  'dev.tomaxikz.aiassistant/suggestion/v1',
  'Suggested chat prompts',
  (value): value is ChatSuggestionPart =>
    isObject(value) &&
    typeof value.label === 'string' &&
    value.label.length <= 80 &&
    !!value.label.trim() &&
    typeof value.prompt === 'string' &&
    value.prompt.length <= 32000 &&
    !!value.prompt.trim(),
);

export interface ThemeModeColors {
  background: string;
  surface: string;
  sidebar: string;
  border: string;
  text: string;
  muted: string;
}

export interface ThemePresetPart {
  accent: string;
  success: string;
  warning: string;
  danger: string;
  dark: ThemeModeColors;
  light: ThemeModeColors;
}

function isThemeMode(value: unknown): value is ThemeModeColors {
  return (
    isObject(value) &&
    ['background', 'surface', 'sidebar', 'border', 'text', 'muted'].every((key) => isHexColor(value[key]))
  );
}

// Owned by Sylas Theme: a named color preset for the theme editor. Every color is `#RRGGBB`.
export const THEME_PRESET = definePart<ThemePresetPart>(
  'dev.tomaxikz.sylas/theme-preset/v1',
  'Theme color presets',
  (value): value is ThemePresetPart =>
    isObject(value) &&
    ['accent', 'success', 'warning', 'danger'].every((key) => isHexColor(value[key])) &&
    isThemeMode(value.dark) &&
    isThemeMode(value.light),
);

export interface ClipSourcePart {
  youtubeVideoId: string;
}

// Owned by Subway Surfers: an extra overlay clip, given as an 11-character YouTube video ID.
export const CLIP_SOURCE = definePart<ClipSourcePart>(
  'dev.tomaxikz.subwaysurfersmeme/clip-source/v1',
  'Overlay clips',
  (value): value is ClipSourcePart =>
    isObject(value) && typeof value.youtubeVideoId === 'string' && /^[A-Za-z0-9_-]{11}$/.test(value.youtubeVideoId),
);

export interface FileHelpPart {
  matches: (path: string) => boolean;
  component: ComponentType<{ path: string }>;
}

// Owned by Config Editor: help shown beside the open config file when `matches` returns true for its path.
export const FILE_HELP = definePart<FileHelpPart>(
  'dev.tomaxikz.configeditor/file-help/v1',
  'Configuration file help',
  (value): value is FileHelpPart =>
    hasComponent(value) && typeof (value as { matches?: unknown }).matches === 'function',
);
