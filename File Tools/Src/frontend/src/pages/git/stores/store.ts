import { create } from 'zustand';

export type GitTab = 'changes' | 'branches' | 'clone' | 'account';

interface GitUiState {
  opened: boolean;
  tab: GitTab;
  directory: string;
  refresh: (() => void) | null;
  revision: number;
  open: (options: { tab?: GitTab; directory: string; refresh?: () => void }) => void;
  close: () => void;
  setTab: (tab: GitTab) => void;
  touch: () => void;
}

export const useGitUi = create<GitUiState>((set) => ({
  opened: false,
  tab: 'changes',
  directory: '/',
  refresh: null,
  revision: 0,

  open: ({ tab, directory, refresh }) =>
    set((state) => ({
      opened: true,
      tab: tab ?? 'changes',
      directory,
      refresh: refresh ?? null,
      revision: state.revision + 1,
    })),

  close: () => set({ opened: false }),
  setTab: (tab) => set({ tab }),
  touch: () => set((state) => ({ revision: state.revision + 1 })),
}));
