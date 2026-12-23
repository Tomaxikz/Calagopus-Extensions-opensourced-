import { z } from 'zod';
import { axiosInstance } from '@/api/axios.ts';
import type { Connection, ImportBody, ProfileBody } from '../types/importer.ts';

export const protocolSchema = z.enum(['sftp', 'ftp', 'scp']);
export type Protocol = z.infer<typeof protocolSchema>;

export const authMethodSchema = z.enum(['password', 'ssh_key']);
export type AuthMethod = z.infer<typeof authMethodSchema>;

export const statusSchema = z.enum([
  'pending',
  'installing',
  'scanning',
  'transferring',
  'verifying',
  'completed',
  'partial',
  'failed',
  'expired',
]);
export type JobStatus = z.infer<typeof statusSchema>;

export const ACTIVE_STATUSES: JobStatus[] = ['pending', 'installing', 'scanning', 'transferring', 'verifying'];

export const isActiveStatus = (status: JobStatus) => ACTIVE_STATUSES.includes(status);

export const profileSchema = z.object({
  uuid: z.string(),
  name: z.string(),
  protocol: protocolSchema,
  auth_method: authMethodSchema,
  host: z.string(),
  port: z.number(),
  username: z.string(),
  has_password: z.boolean(),
  has_ssh_key: z.boolean(),
  has_ssh_key_passphrase: z.boolean(),
  host_key_fingerprint: z.string().nullable(),
  source_path: z.string(),
  destination_path: z.string(),
  created: z.string().nullable().optional(),
  updated: z.string().nullable().optional(),
});
export type Profile = z.infer<typeof profileSchema>;

const profileListSchema = z.object({ profiles: z.array(profileSchema) });

export const issueSchema = z.object({
  path: z.string(),
  reason: z.string(),
  retryable: z.boolean(),
});

export const reportSchema = z.object({
  verified: z.boolean(),
  verification: z.string().nullable().optional(),
  source_changed: z.boolean(),
  total_files: z.number(),
  verified_files: z.number(),
  failed_count: z.number(),
  skipped_count: z.number(),
  issues: z.array(issueSchema),
  retry_paths: z.array(z.string()).optional().default([]),
  truncated: z.boolean(),
});

export const jobSchema = z.object({
  uuid: z.string(),
  status: statusSchema,
  phase: z.string().nullable().optional(),
  protocol: protocolSchema,
  host: z.string(),
  port: z.number(),
  username: z.string(),
  source_path: z.string(),
  destination_path: z.string(),
  selected_count: z.number(),
  wipe: z.boolean(),
  start_after: z.boolean(),
  progress_mode: z.string(),
  symlink_mode: z.string(),
  verification: z.string(),
  total_files: z.number(),
  processed_files: z.number(),
  total_bytes: z.number(),
  processed_bytes: z.number(),
  percentage: z.number(),
  current_file: z.string().nullable(),
  error: z.string().nullable(),
  report: reportSchema.nullable(),
  can_retry: z.boolean(),
  created: z.string(),
  fetched: z.string().nullable().optional(),
  completed: z.string().nullable().optional(),
});
export type Job = z.infer<typeof jobSchema>;

const jobListSchema = z.object({ jobs: z.array(jobSchema), total: z.number() });

const overviewStateSchema = z.object({
  settings: z.object({
    max_selected: z.number(),
    allow_private_hosts: z.boolean(),
  }),
  statistics: z.object({
    profiles: z.number(),
    successful: z.number(),
    failed: z.number(),
    partial: z.number(),
    total: z.number(),
    bytes: z.number(),
  }),
  job: jobSchema.nullable(),
  active: z.boolean(),
});
export type State = z.infer<typeof overviewStateSchema>;

export const testResultSchema = z.object({
  ok: z.boolean(),
  message: z.string().nullable().optional(),
  fingerprint: z.string().nullable().optional(),
});
export type TestResult = z.infer<typeof testResultSchema>;

export const browseItemSchema = z.object({
  name: z.string(),
  path: z.string(),
  type: z.enum(['file', 'directory', 'symlink']),
  size: z.number(),
  modified: z.number().nullable(),
});
export type BrowseItem = z.infer<typeof browseItemSchema>;

const browseSchema = z.object({ path: z.string(), items: z.array(browseItemSchema) });

export const settingsSchema = z.object({
  container_image: z.string(),
  rclone_transfers: z.number(),
  rclone_checkers: z.number(),
  sftp_concurrency: z.number(),
  sftp_connections: z.number().optional().default(8),
  sftp_chunk_size: z.string(),
  multi_thread_streams: z.number(),
  allow_private_hosts: z.boolean(),
  token_ttl_minutes: z.number(),
  stall_timeout_minutes: z.number(),
  panel_url_override: z.string(),
  probe_location: z.enum(['panel', 'node']),
});
export type Settings = z.infer<typeof settingsSchema>;

const overviewSchema = z.object({
  totals: z.object({
    jobs: z.number(),
    completed: z.number(),
    partial: z.number(),
    failed: z.number(),
    bytes_total: z.number(),
    bytes_30d: z.number(),
    bytes_today: z.number(),
  }),
  daily: z.array(
    z.object({
      day: z.string(),
      bytes: z.number(),
      imports: z.number(),
    }),
  ),
  hosts: z.array(
    z.object({
      host: z.string(),
      imports: z.number(),
      completed: z.number(),
      bytes: z.number(),
      last: z.string().nullable(),
    }),
  ),
  recent: z.array(
    z.object({
      uuid: z.string(),
      server_uuid: z.string(),
      server_name: z.string().nullable(),
      status: statusSchema,
      host: z.string(),
      bytes: z.number(),
      completed: z.string().nullable(),
    }),
  ),
});
export type Overview = z.infer<typeof overviewSchema>;

export const keys = (server: string) => ['dev.tomaxikz.serverimporter', server] as const;
export const adminKeys = ['dev.tomaxikz.serverimporter', 'admin'] as const;

const url = (server: string) => `/api/client/extensions/dev.tomaxikz.serverimporter/servers/${server}`;
const adminUrl = '/api/admin/extensions/dev.tomaxikz.serverimporter';

export const api = {
  state: async (server: string, signal?: AbortSignal) => {
    const { data } = await axiosInstance.get(url(server), { signal });

    return overviewStateSchema.parse(data);
  },

  profiles: async (server: string, signal?: AbortSignal) => {
    const { data } = await axiosInstance.get(`${url(server)}/profiles`, { signal });

    return profileListSchema.parse(data).profiles;
  },

  createProfile: async (server: string, body: ProfileBody) => {
    const { data } = await axiosInstance.post(`${url(server)}/profiles`, body);

    return profileSchema.parse(data.profile);
  },

  updateProfile: async (server: string, uuid: string, body: ProfileBody) => {
    const { data } = await axiosInstance.patch(`${url(server)}/profiles/${uuid}`, body);

    return profileSchema.parse(data.profile);
  },

  deleteProfile: async (server: string, uuid: string) => {
    await axiosInstance.delete(`${url(server)}/profiles/${uuid}`);
  },

  test: async (server: string, connection: Connection) => {
    const { data } = await axiosInstance.post(`${url(server)}/test`, { connection });

    return testResultSchema.parse(data);
  },

  browse: async (server: string, connection: Connection, path: string, signal?: AbortSignal) => {
    const { data } = await axiosInstance.post(`${url(server)}/browse`, { connection, path }, { signal });

    return browseSchema.parse(data);
  },

  startImport: async (server: string, body: ImportBody) => {
    const { data } = await axiosInstance.post(`${url(server)}/import`, body);

    return jobSchema.parse(data.job);
  },

  jobs: async (server: string, page: number, signal?: AbortSignal) => {
    const { data } = await axiosInstance.get(`${url(server)}/jobs`, { params: { page }, signal });

    return jobListSchema.parse(data);
  },

  retry: async (server: string, uuid: string) => {
    const { data } = await axiosInstance.post(`${url(server)}/jobs/${uuid}/retry`, {});

    return jobSchema.parse(data.job);
  },

  cancel: async (server: string, uuid: string) => {
    const { data } = await axiosInstance.post(`${url(server)}/jobs/${uuid}/cancel`);

    return jobSchema.parse(data.job);
  },

  recover: async (server: string) => {
    const { data } = await axiosInstance.post(`${url(server)}/recover`);

    return jobSchema.nullable().parse(data.job ?? null);
  },

  adminSettings: async (signal?: AbortSignal) => {
    const { data } = await axiosInstance.get(`${adminUrl}/settings`, { signal });

    return settingsSchema.parse(data.settings);
  },

  saveAdminSettings: async (settings: Settings) => {
    const { data } = await axiosInstance.put(`${adminUrl}/settings`, { settings });

    return settingsSchema.parse(data.settings);
  },

  adminOverview: async (signal?: AbortSignal) => {
    const { data } = await axiosInstance.get(`${adminUrl}/overview`, { signal });

    return overviewSchema.parse(data);
  },
};
