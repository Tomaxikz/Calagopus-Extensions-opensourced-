import { useCallback, useEffect, useRef, useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import type { GuiMenu, GuiPluginAdapter } from '../../types/menu.ts';
import readFileText from '../../api/readFileText.ts';
import saveEditedText from '../../api/saveEditedText.ts';
import { deepEqual } from '../model.ts';
import { editMenuYaml, loadYaml } from '../yaml.ts';

const HISTORY_LIMIT = 100;
const COALESCE_MS = 900;

interface Loaded {
  text: string;
  doc: unknown;
  menu: GuiMenu;
}

interface History {
  past: GuiMenu[];
  present: GuiMenu;
  future: GuiMenu[];
  coalescing: { key: string; at: number } | null;
}

export type MenuUpdater = GuiMenu | ((menu: GuiMenu) => GuiMenu);

export interface MenuDocument {
  status: 'idle' | 'loading' | 'ready' | 'error';
  error: string | null;
  menu: GuiMenu | null;
  baseText: string;
  dirty: boolean;
  canUndo: boolean;
  canRedo: boolean;

  update: (updater: MenuUpdater, coalesceKey?: string) => void;
  undo: () => void;
  redo: () => void;

  reload: () => Promise<void>;
  buildText: () => string;
  save: (text: string) => Promise<void>;
}

function hasMenuChanges(draft: GuiMenu | null, saved: GuiMenu | undefined): boolean {
  if (!draft || !saved) {
    return false;
  }

  return !deepEqual(draft, saved);
}

export function useMenuDocument(serverUuid: string, adapter: GuiPluginAdapter, path: string | null): MenuDocument {
  const [status, setStatus] = useState<MenuDocument['status']>('idle');
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<History | null>(null);
  const [baseline, setBaseline] = useState<Loaded | null>(null);
  const requestId = useRef(0);
  const resetDocument = useCallback(
    (text: string, filePath: string) => {
      const doc = loadYaml(text);
      const menu = adapter.parse(doc, filePath);
      setBaseline({ text, doc, menu });
      setHistory({ past: [], present: menu, future: [], coalescing: null });
    },
    [adapter],
  );

  const reload = useCallback(async () => {
    const current = ++requestId.current;
    if (!path) {
      setStatus('idle');
      setHistory(null);
      setBaseline(null);
      return;
    }

    setStatus('loading');
    setError(null);

    try {
      const text = await readFileText(serverUuid, path);
      if (current !== requestId.current) {
        return;
      }

      resetDocument(text, path);
      setStatus('ready');
    } catch (err) {
      if (current !== requestId.current) {
        return;
      }

      setError(httpErrorToHuman(err));
      setStatus('error');
    }
  }, [serverUuid, path, resetDocument]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const update = useCallback((updater: MenuUpdater, coalesceKey?: string) => {
    // React can replay state updaters, so use the time of the edit for every attempt.
    const now = Date.now();
    setHistory((current) => {
      if (!current) {
        return current;
      }

      const next = typeof updater === 'function' ? updater(current.present) : updater;
      if (next === current.present) {
        return current;
      }

      const last = current.coalescing;
      const sameField = coalesceKey !== undefined && last?.key === coalesceKey;
      const coalesce = sameField && now - last.at < COALESCE_MS;

      const coalescing = coalesceKey === undefined ? null : { key: coalesceKey, at: now };
      const past = coalesce ? current.past : [...current.past, current.present].slice(-HISTORY_LIMIT);

      return { past, present: next, future: [], coalescing };
    });
  }, []);

  const undo = useCallback(() => {
    setHistory((current) => {
      if (!current) {
        return current;
      }
      if (current.past.length === 0) {
        return current.coalescing ? { ...current, coalescing: null } : current;
      }

      const previous = current.past[current.past.length - 1];

      return {
        past: current.past.slice(0, -1),
        present: previous,
        future: [current.present, ...current.future],
        coalescing: null,
      };
    });
  }, []);

  const redo = useCallback(() => {
    setHistory((current) => {
      if (!current) {
        return current;
      }
      if (current.future.length === 0) {
        return current.coalescing ? { ...current, coalescing: null } : current;
      }

      const [next, ...rest] = current.future;

      return {
        past: [...current.past, current.present],
        present: next,
        future: rest,
        coalescing: null,
      };
    });
  }, []);

  const save = useCallback(
    async (text: string) => {
      if (!path || !baseline) {
        throw new Error('Reload the menu before saving.');
      }

      await saveEditedText(serverUuid, path, baseline.text, text);
      resetDocument(text, path);
      setError(null);
      setStatus('ready');
    },
    [serverUuid, path, baseline, resetDocument],
  );

  const present = history?.present ?? null;

  function buildText(): string {
    if (!baseline || !present) {
      throw new Error('Reload the menu before saving.');
    }

    const updated = adapter.serialize(present, baseline.doc);

    return editMenuYaml(baseline.text, baseline.doc, updated);
  }

  const dirty = hasMenuChanges(present, baseline?.menu);

  return {
    status,
    error,
    menu: present,
    baseText: baseline?.text ?? '',
    dirty,
    canUndo: (history?.past.length ?? 0) > 0,
    canRedo: (history?.future.length ?? 0) > 0,
    update,
    undo,
    redo,
    reload,
    buildText,
    save,
  };
}
