import { faEllipsisVertical, faFloppyDisk, faPen, faPlus, faTrash } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useMemo, useState } from 'react';
import ActionIcon from '@/elements/buttons/ActionIcon.tsx';
import Button from '@/elements/buttons/Button.tsx';
import Select from '@/elements/input/Select.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import Group from '@/elements/layout/Group.tsx';
import ConfirmationModal from '@/elements/modals/ConfirmationModal.tsx';
import { Modal, ModalFooter } from '@/elements/modals/Modal.tsx';
import Menu from '@/elements/overlays/Menu.tsx';
import type { Profile } from '../../api/importer.ts';

const NEW_VALUE = '__new__';

type NameMode = 'new' | 'rename';

export default function ProfileBar({
  profiles,
  loading,
  selected,
  canManage,
  canSave,
  saving,
  onSelect,
  onNew,
  onSave,
  onSaveName,
  onDelete,
}: {
  profiles: Profile[];
  loading: boolean;
  selected: string | null;
  canManage: boolean;
  canSave: boolean;
  saving: boolean;
  onSelect: (profile: Profile) => void;
  onNew: () => void;
  onSave: () => void;
  onSaveName: (name: string, asNew: boolean, onSuccess: () => void) => void;
  onDelete: (profile: Profile) => Promise<void>;
}) {
  const [nameMode, setNameMode] = useState<NameMode | null>(null);
  const [name, setName] = useState('');
  const [deleting, setDeleting] = useState(false);

  const currentProfile = profiles.find((profile) => profile.uuid === selected);

  const options = useMemo(
    () => [
      { value: NEW_VALUE, label: 'New connection' },
      ...profiles.map((profile) => ({
        value: profile.uuid,
        label: profile.name,
      })),
    ],
    [profiles],
  );

  const changeProfile = (value: string | null) => {
    if (!value) {
      return;
    }

    if (value === NEW_VALUE) {
      onNew();
      return;
    }

    const profile = profiles.find((profile) => profile.uuid === value);
    if (profile) {
      onSelect(profile);
    }
  };

  const openName = (mode: NameMode) => {
    setName(mode === 'rename' ? (currentProfile?.name ?? '') : '');
    setNameMode(mode);
  };

  const submitName = () => {
    const profileName = name.trim();

    if (saving || !profileName || !nameMode) {
      return;
    }

    onSaveName(profileName, nameMode === 'new', () => setNameMode(null));
  };

  return (
    <>
      <Group align='center' wrap='nowrap' gap='xs' style={{ minWidth: 0 }}>
        <Select
          style={{ width: 260, minWidth: 0, flexShrink: 1 }}
          aria-label='Saved profile'
          disabled={loading}
          data={options}
          value={currentProfile?.uuid ?? NEW_VALUE}
          allowDeselect={false}
          onChange={changeProfile}
        />
        {canManage && currentProfile && (
          <Button
            variant='default'
            leftSection={<FontAwesomeIcon icon={faFloppyDisk} />}
            disabled={!canSave}
            loading={saving}
            onClick={onSave}
          >
            Save
          </Button>
        )}
        {canManage && (
          <Menu position='bottom-end' withinPortal>
            <Menu.Target>
              <ActionIcon variant='default' size='input-sm' aria-label='Profile actions'>
                <FontAwesomeIcon icon={faEllipsisVertical} />
              </ActionIcon>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Item
                leftSection={<FontAwesomeIcon icon={faPlus} />}
                disabled={!canSave}
                onClick={() => openName('new')}
              >
                Save as new
              </Menu.Item>
              {currentProfile && (
                <>
                  <Menu.Item leftSection={<FontAwesomeIcon icon={faPen} />} onClick={() => openName('rename')}>
                    Rename
                  </Menu.Item>
                  <Menu.Divider />
                  <Menu.Item
                    color='red'
                    leftSection={<FontAwesomeIcon icon={faTrash} />}
                    onClick={() => setDeleting(true)}
                  >
                    Delete
                  </Menu.Item>
                </>
              )}
            </Menu.Dropdown>
          </Menu>
        )}
      </Group>

      <Modal
        opened={nameMode !== null}
        onClose={() => setNameMode(null)}
        title={nameMode === 'rename' ? 'Rename profile' : 'Save as new profile'}
      >
        <TextInput
          label='Profile name'
          value={name}
          maxLength={255}
          data-autofocus
          onChange={(e) => setName(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              submitName();
            }
          }}
        />
        <ModalFooter>
          <Button disabled={!name.trim()} loading={saving} onClick={submitName}>
            {nameMode === 'rename' ? 'Rename' : 'Save'}
          </Button>
          <Button variant='default' onClick={() => setNameMode(null)}>
            Cancel
          </Button>
        </ModalFooter>
      </Modal>

      <ConfirmationModal
        opened={deleting}
        onClose={() => setDeleting(false)}
        title='Delete profile'
        confirm='Delete'
        onConfirmed={async () => {
          if (!currentProfile) {
            return;
          }

          await onDelete(currentProfile);
          setDeleting(false);
        }}
      >
        Delete the saved profile <b>{currentProfile?.name}</b>? Stored credentials are removed with it.
      </ConfirmationModal>
    </>
  );
}
