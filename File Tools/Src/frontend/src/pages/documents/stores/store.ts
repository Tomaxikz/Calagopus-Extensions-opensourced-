import { create } from 'zustand';

export type DocumentTool =
  | { kind: 'export'; file: string }
  | { kind: 'combine'; files: string[] }
  | { kind: 'pages'; file: string };

interface DocumentToolsStore {
  tool: DocumentTool | null;
  onDone: ((written: string) => void) | null;
  open: (tool: DocumentTool, onDone?: (written: string) => void) => void;
  close: () => void;
}

export const useDocumentTools = create<DocumentToolsStore>((set) => ({
  tool: null,
  onDone: null,
  open: (tool, onDone) => set({ tool, onDone: onDone ?? null }),
  close: () => set({ tool: null, onDone: null }),
}));

export const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1);

export const directoryOf = (path: string) => {
  const index = path.lastIndexOf('/');
  return index > 0 ? path.slice(0, index) : '/';
};

export const pdfNameFor = (path: string, suffix = '') => {
  const name = baseName(path);
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  return `${stem}${suffix}.pdf`;
};

export const joinPath = (directory: string, name: string) =>
  `${directory.replace(/\/+$/, '')}/${name.replace(/^\/+/, '')}`;
