import { z } from 'zod';
import { databaseProtocols } from '../../types/databases.ts';

const engine = z.enum(databaseProtocols);

export const replicaSettingsSchema = z.object({
  enabled: z.boolean(),
  max_proxies_per_server: z.number().int().positive(),
  max_members_per_proxy: z.number().int().positive(),
  allow_wipe_on_add: z.boolean(),
  allow_cross_node_members: z.boolean(),
});

export const proxyMemberSchema = z.object({
  database_uuid: z.string().min(1),
  display_name: z.string(),
  database_name: z.string(),
  node_uuid: z.string().min(1),
  node_name: z.string(),
  role: z.enum(['primary', 'replica']),
  state: z.enum(['syncing', 'ready', 'failed', 'not_running', 'unknown', 'not_member']),
  state_message: z.string().nullable(),
  database_status: z.string(),
  added_at: z.string(),
});
export type ReplicaMember = z.infer<typeof proxyMemberSchema>;

export const proxySchema = z.object({
  uuid: z.string().min(1),
  name: z.string(),
  engine,
  node_uuid: z.string().min(1),
  node_name: z.string(),
  host: z.string(),
  port: z.number().int(),
  username: z.string(),
  password: z.string().nullable(),
  state: z.enum(['creating', 'ready', 'failed']),
  backend: z.enum(['stub', 'dbev']),
  node_supports_proxies: z.boolean().nullable(),
  created: z.string(),
  members: z.array(proxyMemberSchema),
});
export type ReplicaProxy = z.infer<typeof proxySchema>;

export const replicaOverviewSchema = z.object({
  settings: replicaSettingsSchema,
  engines: z.array(engine),
  proxies: z.array(proxySchema),
});
export type ReplicaOverview = z.infer<typeof replicaOverviewSchema>;

export const proxyCandidateSchema = z.object({
  database_uuid: z.string().min(1),
  display_name: z.string(),
  database_name: z.string(),
  node_uuid: z.string().min(1),
  node_name: z.string(),
  contents: z.enum(['empty', 'has_data', 'unknown']),
  contents_error: z.string().nullable(),
  joins_as: z.enum(['primary', 'replica']),
  blocked_reason: z.string().nullable(),
});
export type ProxyCandidate = z.infer<typeof proxyCandidateSchema>;

export const proxyCandidatesSchema = z.object({ candidates: z.array(proxyCandidateSchema) });

export const addMemberOutcomeSchema = z.object({
  role: z.enum(['primary', 'replica']),
  wiped: z.boolean(),
  preview: z.boolean(),
});
export type AddMemberOutcome = z.infer<typeof addMemberOutcomeSchema>;

export const replicaAvailabilitySchema = z.object({ enabled: z.boolean() });
