import { axiosInstance, httpErrorToHuman } from '@/api/axios.ts';

export interface GitEntry {
  path: string;
  original_path: string | null;
  code: string;
  index: string;
  worktree: string;
  conflicted: boolean;
}

export interface GitLastCommit {
  hash: string;
  author: string;
  timestamp: number;
  subject: string;
}

export interface GitStatus {
  repo: boolean;
  root: string;
  remote: string | null;
  head: string | null;
  merging: boolean;
  last: GitLastCommit | null;
  branch: string | null;
  detached: boolean;
  upstream: string | null;
  ahead: number;
  behind: number;
  entries: GitEntry[];
}

export interface GitBranch {
  name: string;
  current: boolean;
  remote: boolean;
  upstream: string | null;
  commit: string;
}

export interface GitDiff {
  binary: boolean;
  too_large: boolean;
  original: string;
  modified: string;
  exists_before: boolean;
  exists_after: boolean;
}

export interface GithubAccount {
  login: string;
  avatar_url: string | null;
  method: 'oauth' | 'token';
}

export interface GithubState {
  enabled: boolean;
  oauth_available: boolean;
  account: GithubAccount | null;
}

export interface GithubRepo {
  full_name: string;
  description: string | null;
  private: boolean;
  fork: boolean;
  default_branch: string;
  clone_url: string;
  updated_at: string | null;
}

export interface GitAdminState {
  has_client_secret: boolean;
  callback_url: string;
}

export interface GitFailure {
  message: string;
  code: string;
  conflicts: string[];
}

const serverBase = (server: string) => `/api/client/servers/${server}/extensions/dev.tomaxikz.filetools/git`;
const githubBase = '/api/client/extensions/dev.tomaxikz.filetools/github';
const adminBase = '/api/admin/extensions/dev.tomaxikz.filetools/git';

export function describeFailure(error: unknown): GitFailure {
  const data = (error as { response?: { data?: { code?: unknown; conflicts?: unknown } } })?.response?.data;
  return {
    message: httpErrorToHuman(error),
    code: typeof data?.code === 'string' ? data.code : '',
    conflicts: Array.isArray(data?.conflicts)
      ? data.conflicts.filter((item): item is string => typeof item === 'string')
      : [],
  };
}

export const gitStatus = async (server: string, path: string, signal?: AbortSignal): Promise<GitStatus> =>
  (await axiosInstance.get(`${serverBase(server)}/status`, { params: { path }, signal })).data;

export const gitBranches = async (
  server: string,
  path: string,
): Promise<{ current: string | null; branches: GitBranch[] }> =>
  (await axiosInstance.get(`${serverBase(server)}/branches`, { params: { path } })).data;

export const gitDiff = async (server: string, path: string, file: string, signal?: AbortSignal): Promise<GitDiff> =>
  (await axiosInstance.get(`${serverBase(server)}/diff`, { params: { path, file }, signal })).data;

export const gitFetch = async (server: string, path: string): Promise<{ output: string }> =>
  (await axiosInstance.post(`${serverBase(server)}/fetch`, { path })).data;

export const gitPull = async (server: string, path: string, mode: 'ff' | 'merge'): Promise<{ output: string }> =>
  (await axiosInstance.post(`${serverBase(server)}/pull`, { path, mode })).data;

export const gitPush = async (server: string, path: string): Promise<{ output: string }> =>
  (await axiosInstance.post(`${serverBase(server)}/push`, { path })).data;

export const gitCommit = async (server: string, path: string, message: string): Promise<{ commit: string }> =>
  (await axiosInstance.post(`${serverBase(server)}/commit`, { path, message })).data;

export const gitSwitch = async (
  server: string,
  path: string,
  branch: string,
  create: boolean,
  startPoint?: string,
): Promise<{ current: string | null }> =>
  (await axiosInstance.post(`${serverBase(server)}/switch`, { path, branch, create, start_point: startPoint })).data;

export const gitDiscard = async (server: string, path: string, file: string): Promise<void> => {
  await axiosInstance.post(`${serverBase(server)}/discard`, { path, file });
};

export const gitAbortMerge = async (server: string, path: string): Promise<void> => {
  await axiosInstance.post(`${serverBase(server)}/abort-merge`, { path });
};

export const gitClone = async (
  server: string,
  body: { url: string; path: string; branch?: string; shallow: boolean },
): Promise<{ root: string }> => (await axiosInstance.post(`${serverBase(server)}/clone`, body)).data;

export const getGithubState = async (): Promise<GithubState> => (await axiosInstance.get(`${githubBase}`)).data;

export const linkGithubToken = async (token: string): Promise<GithubAccount> =>
  (await axiosInstance.put(`${githubBase}/token`, { token })).data.account;

export const unlinkGithub = async (): Promise<void> => {
  await axiosInstance.delete(`${githubBase}`);
};

export const startGithubOAuth = async (returnTo: string): Promise<string> =>
  (await axiosInstance.post(`${githubBase}/oauth/start`, { return_to: returnTo })).data.url;

export const listGithubRepos = async (
  page: number,
  search: string,
  signal?: AbortSignal,
): Promise<{ repositories: GithubRepo[]; has_more: boolean; page: number }> =>
  (
    await axiosInstance.get(`${githubBase}/repos`, {
      params: { page, search: search || undefined },
      signal,
    })
  ).data;

export const getGitAdminState = async (): Promise<GitAdminState> => (await axiosInstance.get(adminBase)).data;

export const saveGitClientSecret = async (secret: string | null): Promise<GitAdminState> =>
  (await axiosInstance.put(`${adminBase}/secret`, { client_secret: secret })).data;
