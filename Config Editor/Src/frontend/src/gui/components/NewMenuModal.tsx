import { useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import Button from '@/elements/buttons/Button.tsx';
import Select from '@/elements/input/Select.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import { Modal, ModalFooter } from '@/elements/modals/Modal.tsx';
import { useServerCan } from '@/plugins/usePermissions.ts';
import { useToast } from '@/providers/ToastProvider.tsx';
import type { GuiPluginId } from '../../types/menu.ts';
import createMenuFile from '../../api/createMenuFile.ts';
import { useExtTranslations } from '../../translations.ts';
import { adapterFor, adapters } from '../plugins/index.ts';
import { dumpYaml } from '../yaml.ts';
import '../gui.css';

interface Props {
  serverUuid: string;
  opened: boolean;
  onClose: () => void;
  onCreated: (path: string, pluginId: GuiPluginId) => void;
}

const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_\-. ]*$/;

function validateFileName(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed === '') {
    return 'Enter a file name.';
  }
  if (trimmed.length > 100) {
    return 'Use 100 characters or fewer, including the file extension.';
  }
  if (!NAME_PATTERN.test(trimmed)) {
    return 'Start with a letter or number. After that, use letters, numbers, spaces, dots, dashes or underscores.';
  }
  if (trimmed.endsWith('.') || trimmed.includes('..')) {
    return 'Remove the final dot or any consecutive dots.';
  }

  return null;
}

export default function NewMenuModal({ serverUuid, opened, onClose, onCreated }: Props) {
  const { t } = useExtTranslations();
  const { addToast } = useToast();
  const [pluginId, setPluginId] = useState<GuiPluginId>(adapters[0].id);
  const adapter = adapterFor(pluginId);
  const [directory, setDirectory] = useState(adapter.menuDirectories[0]);
  const [name, setName] = useState('');
  const canCreateFiles = useServerCan('files.create');
  const [busy, setBusy] = useState(false);

  const root = directory.startsWith('/') ? directory : `/${directory}`;
  const trimmedName = name.trim();
  const supplied = adapter.extensions.find((extension) => trimmedName.toLowerCase().endsWith(extension));
  const extension = supplied ?? adapter.extensions[0] ?? '.yml';
  const fullName = supplied ? trimmedName : trimmedName + extension;
  const nameError = trimmedName === '' ? null : validateFileName(fullName);
  const canCreate = canCreateFiles && !busy && trimmedName !== '' && !nameError;

  const close = () => {
    if (!busy) {
      onClose();
    }
  };

  const create = async () => {
    if (!canCreate) {
      return;
    }

    setBusy(true);

    try {
      const title = fullName.slice(0, -extension.length);
      const text = dumpYaml(adapter.template(title));
      const path = await createMenuFile(serverUuid, root, fullName, text);

      setName('');
      onCreated(path, pluginId);
      onClose();
    } catch (err) {
      addToast(httpErrorToHuman(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal opened={opened} onClose={close} title={t('newMenu.title', {})}>
      <div className='cegui-pad' style={{ padding: 0 }}>
        <Select
          label={t('newMenu.plugin', {})}
          data={adapters.map((entry) => ({ value: entry.id, label: entry.name }))}
          disabled={busy}
          value={pluginId}
          allowDeselect={false}
          onChange={(value) => {
            if (!value) {
              return;
            }

            setPluginId(value as GuiPluginId);
            setDirectory(adapterFor(value as GuiPluginId).menuDirectories[0]);
          }}
        />
        {adapter.menuDirectories.length > 1 && (
          <Select
            label={t('newMenu.folder', {})}
            data={adapter.menuDirectories}
            disabled={busy}
            value={directory}
            allowDeselect={false}
            onChange={(value) => value && setDirectory(value)}
          />
        )}
        <TextInput
          label={t('newMenu.fileName', {})}
          placeholder={`my_menu${extension}`}
          disabled={busy}
          value={name}
          error={nameError}
          onChange={(event) => setName(event.currentTarget.value)}
          onKeyDown={(event) => event.key === 'Enter' && void create()}
          data-autofocus
        />
        <span className='cegui-dim'>
          {root}/{trimmedName === '' ? '...' : fullName}
        </span>
      </div>
      <ModalFooter>
        <Button loading={busy} disabled={!canCreate} onClick={create}>
          {t('button.create', {})}
        </Button>
        <Button variant='default' disabled={busy} onClick={close}>
          {t('button.cancel', {})}
        </Button>
      </ModalFooter>
    </Modal>
  );
}
