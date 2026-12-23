import { z } from 'zod';

export const configFormatSchema = z.enum(['env', 'json', 'properties', 'toml', 'yaml']);
export type ConfigFormat = z.infer<typeof configFormatSchema>;

export const fieldKindSchema = z.enum(['boolean', 'number', 'object', 'text', 'long_text']);
export type FieldKind = z.infer<typeof fieldKindSchema>;

// Validating a JSON record with Zod strips keys such as "__proto__" from the parsed copy.
const jsonValue = z.json();
export const configValueSchema = z.custom<z.infer<typeof jsonValue>>((value) => jsonValue.safeParse(value).success);
export type ConfigValue = z.infer<typeof configValueSchema>;

export const parsedFieldSchema = z.object({
  id: z.string(),
  path: z.array(z.string()),
  label: z.string(),
  kind: fieldKindSchema,
  value: configValueSchema,
  line: z.number().int().positive().nullable(),
});
export type ParsedField = z.infer<typeof parsedFieldSchema>;

export const parsedConfigSchema = z.object({
  format: configFormatSchema,
  fields: z.array(parsedFieldSchema),
  warnings: z.array(z.string()),
});
export type ParsedConfig = z.infer<typeof parsedConfigSchema>;

export const configTreeEntrySchema = z.object({
  name: z.string(),
  path: z.string(),
  directory: z.boolean(),
  file: z.boolean(),
  hasChildren: z.boolean(),
  format: configFormatSchema.nullable(),
});
export type ConfigTreeEntry = z.infer<typeof configTreeEntrySchema>;

export const configTreeResponseSchema = z.object({
  directory: z.string(),
  entries: z.array(configTreeEntrySchema),
});

export const configFileResponseSchema = z.object({
  file: z.string(),
  config: parsedConfigSchema,
  contentHash: z.string().optional(),
});
export type ConfigFileResponse = z.infer<typeof configFileResponseSchema>;

export const saveConfigFileResponseSchema = configFileResponseSchema.extend({
  revisionId: z.number().int().nullable(),
});
export type SaveConfigFileResponse = z.infer<typeof saveConfigFileResponseSchema>;

export const favoriteFilesResponseSchema = z.object({
  files: z.array(z.string()),
});

export const favoriteFileRequestSchema = z.object({
  file: z.string(),
});

const fieldValues = z.record(z.string(), configValueSchema);

export const saveConfigFileRequestSchema = z.object({
  values: fieldValues,
  expected_hash: z.string().optional(),
});

export const bufferRequestSchema = z.object({
  file: z.string(),
  content: z.string(),
  values: fieldValues,
});

export const bufferResponseSchema = z.object({
  content: z.string(),
  config: parsedConfigSchema,
});
export type BufferResponse = z.infer<typeof bufferResponseSchema>;
