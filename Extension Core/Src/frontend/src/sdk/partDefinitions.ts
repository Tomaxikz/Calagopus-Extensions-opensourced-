import type { ComponentType } from 'react';
import type { FileEditorStringContentProps } from 'shared/src/registries/pages/server/files';
import { definePart, isObject } from './partRegistry.ts';

export interface FileEditorPart {
  matches: (path: string) => boolean;
  component: ComponentType<FileEditorStringContentProps>;
}

// Owned by File Tools: an editor that can open a file inside the file manager.
export const FILE_EDITOR = definePart<FileEditorPart>(
  'dev.tomaxikz.filetools/file-editor/v1',
  'File editors',
  (value): value is FileEditorPart => isMatchingComponent(value),
);

function hasComponent(value: unknown): value is { component: ComponentType<never> } {
  return isObject(value) && typeof value.component === 'function';
}

function isMatchingComponent(value: unknown): boolean {
  return hasComponent(value) && 'matches' in value && typeof value.matches === 'function';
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
  (value): value is PluginActionPart => isMatchingComponent(value),
);

export interface ChatSuggestionPart {
  label: string;
  prompt: string;
}

function hasTextWithin(value: unknown, limit: number): boolean {
  return typeof value === 'string' && value.length <= limit && !!value.trim();
}

// Owned by AI Assistant: a suggested prompt for the empty chat. Label up to 80 characters, prompt up to 32,000.
export const CHAT_SUGGESTION = definePart<ChatSuggestionPart>(
  'dev.tomaxikz.aiassistant/suggestion/v1',
  'Suggested chat prompts',
  (value): value is ChatSuggestionPart => {
    if (!isObject(value)) {
      return false;
    }

    return hasTextWithin(value.label, 80) && hasTextWithin(value.prompt, 32000);
  },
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
  (value): value is FileHelpPart => isMatchingComponent(value),
);
