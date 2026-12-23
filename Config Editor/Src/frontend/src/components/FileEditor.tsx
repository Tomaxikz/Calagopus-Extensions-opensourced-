import { type MouseEvent, useCallback, useEffect, useState } from 'react';
import Spinner from '@/elements/feedback/Spinner.tsx';
import ConfirmationModal from '@/elements/modals/ConfirmationModal.tsx';
import type { GuiPluginId } from '../types/menu.ts';
import type { EditMode, EditorHeaderBase } from './EditorHeader.tsx';
import readFileText from '../api/readFileText.ts';
import MenuMode from '../gui/components/MenuMode.tsx';
import { detectAdapter } from '../gui/plugins/index.ts';
import { loadYaml } from '../gui/yaml.ts';
import { fileLabel, formatFromPath } from '../lib/configEditor.ts';
import { FILE_HELP } from '../parts.ts';
import { PartBoundary, useParts } from '../sdk/parts.tsx';
import { useExtTranslations } from '../translations.ts';
import FormMode from './FormMode.tsx';
import TextMode from './TextMode.tsx';

export interface ModeProps {
  serverUuid: string;
  header: EditorHeaderBase;
  active: boolean;
  onDirtyChange: (dirty: boolean) => void;
  confirmDiscard: (dirty: boolean, run: () => void) => void;
}

export interface OpenOptions {
  mode?: EditMode;
  pluginId?: GuiPluginId;
}

interface Props {
  serverUuid: string;
  file: string;
  active: boolean;
  initial?: OpenOptions;
  favorite: boolean;
  onToggleFavorite: (file: string, event?: MouseEvent) => void;
  onDirtyChange: (file: string, dirty: boolean) => void;
}

function availableModes(file: string): EditMode[] {
  const format = formatFromPath(file);
  if (format === 'yaml') {
    return ['form', 'text', 'menu'];
  }
  if (format === null) {
    return ['text'];
  }

  return ['form', 'text'];
}

async function detectMenuPlugin(serverUuid: string, file: string): Promise<GuiPluginId | null> {
  try {
    const text = await readFileText(serverUuid, file);
    const doc = loadYaml(text);

    return detectAdapter(file, doc)?.id ?? null;
  } catch {
    return null;
  }
}

function FileHelpParts({ path }: { path: string }) {
  const helpers = useParts(window.extensionContext, FILE_HELP);
  return helpers.map(({ id, value }) => {
    try {
      if (!value.matches(path)) {
        return null;
      }

      return (
        <PartBoundary key={id}>
          <value.component path={path} />
        </PartBoundary>
      );
    } catch {
      return null;
    }
  });
}

export default function FileEditor({
  serverUuid,
  file,
  active,
  initial,
  favorite,
  onToggleFavorite,
  onDirtyChange,
}: Props) {
  const { t } = useExtTranslations();
  const modes = availableModes(file);

  const supportsMenu = modes.includes('menu');
  const [mode, setMode] = useState<EditMode | null>(() => {
    if (initial?.mode && modes.includes(initial.mode)) {
      return initial.mode;
    }
    if (supportsMenu) {
      return initial?.pluginId ? 'menu' : null;
    }

    return modes[0];
  });
  const [pluginId, setPluginId] = useState<GuiPluginId | null>(initial?.pluginId ?? null);
  const [dirty, setDirty] = useState(false);
  const [pending, setPending] = useState<(() => void) | null>(null);

  useEffect(() => {
    if (!supportsMenu || pluginId !== null) {
      return;
    }

    let cancelled = false;
    void detectMenuPlugin(serverUuid, file).then((id) => {
      if (cancelled) {
        return;
      }

      if (id) {
        setPluginId((current) => current ?? id);
      }
      setMode((current) => current ?? (id ? 'menu' : 'form'));
    });

    return () => {
      cancelled = true;
    };
  }, [serverUuid, file, supportsMenu, pluginId]);

  const reportDirty = useCallback(
    (value: boolean) => {
      setDirty(value);
      onDirtyChange(file, value);
    },
    [file, onDirtyChange],
  );

  const confirmDiscard = useCallback((isDirty: boolean, run: () => void) => {
    if (isDirty) {
      setPending(() => run);
    } else {
      run();
    }
  }, []);

  const changeMode = (next: EditMode) => {
    if (next === mode) {
      return;
    }

    confirmDiscard(dirty, () => {
      reportDirty(false);
      setMode(next);
    });
  };

  if (mode === null) {
    return <Spinner.Centered />;
  }

  const modeProps: ModeProps = {
    serverUuid,
    active,
    onDirtyChange: reportDirty,
    confirmDiscard,

    header: { file, favorite, onToggleFavorite, mode, modes, onModeChange: changeMode },
  };

  return (
    <>
      {active && (
        <PartBoundary key={file}>
          <FileHelpParts path={file} />
        </PartBoundary>
      )}
      {mode === 'form' ? (
        <FormMode {...modeProps} />
      ) : mode === 'text' ? (
        <TextMode {...modeProps} />
      ) : (
        <MenuMode key={pluginId} {...modeProps} pluginId={pluginId} onPluginChange={setPluginId} />
      )}

      <ConfirmationModal
        opened={pending !== null}
        onClose={() => setPending(null)}
        title={t('modal.discardChanges.title', {})}
        confirm={t('button.discard', {})}
        onConfirmed={() => {
          const run = pending;
          setPending(null);
          run?.();
        }}
      >
        {t('modal.discardChanges.content', { file: fileLabel(file) })}
      </ConfirmationModal>
    </>
  );
}
