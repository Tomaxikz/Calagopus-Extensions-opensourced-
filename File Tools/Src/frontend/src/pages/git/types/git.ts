import type { GitFailure, GitStatus } from '../api/api.ts';
import type { GitTab } from '../stores/store.ts';

export interface GitContext {
  server: string;
  directory: string;
  repoPath: string;
  status: GitStatus | null;
  loading: boolean;
  busy: string | null;
  canWrite: boolean;
  failure: GitFailure | null;
  run: <T>(key: string, task: () => Promise<T>, success?: string) => Promise<T | undefined>;
  fail: (error: unknown) => void;
  reload: () => void;
  changed: () => void;
  setTab: (tab: GitTab) => void;
}
