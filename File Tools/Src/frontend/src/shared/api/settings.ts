import { z } from 'zod';
import { axiosInstance } from '@/api/axios.ts';

export const iconPacks = [
  'material',
  'vscode',
  'symbols',
  'catppuccin',
  'seti',
  'colored',
  'brands',
  'classic',
  'minimal',
  'default',
] as const;
export type IconPack = (typeof iconPacks)[number];

export const itemStyles = ['none', 'stripe', 'border', 'tint'] as const;
export type ItemStyle = (typeof itemStyles)[number];

export const folderStyles = ['folder', 'symbol'] as const;
export type FolderStyle = (typeof folderStyles)[number];

const iconRuleSchema = z.object({
  pattern: z.string().min(1).max(128),
  icon: z.string().regex(/^[a-z0-9-]{1,64}$/),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .nullable()
    .default(null),
  folder: z.boolean().default(false),
});
export type IconRule = z.infer<typeof iconRuleSchema>;

export const iconSettingsSchema = z.object({
  pack: z.enum(iconPacks),
  folder_icons: z.boolean(),
  folder_style: z.enum(folderStyles).default('folder'),
  item_style: z.enum(itemStyles).default('none'),
  allow_user_choice: z.boolean(),
  rules: z.array(iconRuleSchema).max(200),
});
export type IconSettings = z.infer<typeof iconSettingsSchema>;

export const gitSettingsSchema = z.object({
  enabled: z.boolean().default(true),
  container_image: z.string().default('alpine/git'),
  github_client_id: z.string().default(''),
});
export type GitSettings = z.infer<typeof gitSettingsSchema>;

export const features = [
  'audio',
  'video',
  'image',
  'sprite',
  'nbt',
  'spreadsheet',
  'word',
  'pdf',
  'markdown',
  'logs',
  'icons',
] as const;
export type Feature = (typeof features)[number];

const allOn = Object.fromEntries(features.map((feature) => [feature, true])) as Record<Feature, boolean>;

export const featureSettingsSchema = z.object(
  Object.fromEntries(features.map((feature) => [feature, z.boolean().default(true)])) as Record<
    Feature,
    z.ZodDefault<z.ZodBoolean>
  >,
);

const defaultGitSettings = gitSettingsSchema.parse({});

const settingsSchema = z.object({
  icons: iconSettingsSchema,
  git: gitSettingsSchema.default(defaultGitSettings),
  features: featureSettingsSchema.default(allOn),
});
export type FileToolsSettings = z.infer<typeof settingsSchema>;

export const defaultSettings: FileToolsSettings = {
  icons: {
    pack: 'material',
    folder_icons: true,
    folder_style: 'folder',
    item_style: 'none',
    allow_user_choice: true,
    rules: [],
  },
  git: defaultGitSettings,
  features: allOn,
};

function parseSettings(data: unknown): FileToolsSettings {
  const parsed = settingsSchema.safeParse((data as { settings?: unknown })?.settings);
  return parsed.success ? parsed.data : defaultSettings;
}

export async function getPublicSettings(): Promise<FileToolsSettings> {
  const { data } = await axiosInstance.get('/api/extensions/dev.tomaxikz.filetools/settings');
  return parseSettings(data);
}

const adminUrl = '/api/admin/extensions/dev.tomaxikz.filetools/settings';

export async function getAdminSettings(): Promise<FileToolsSettings> {
  const { data } = await axiosInstance.get(adminUrl);
  return parseSettings(data);
}

export async function updateAdminSettings(settings: FileToolsSettings): Promise<FileToolsSettings> {
  const { data } = await axiosInstance.put(adminUrl, settings);
  return parseSettings(data);
}
