import { useEffect, useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import Button from '@/elements/buttons/Button.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import Stack from '@/elements/layout/Stack.tsx';
import { Modal, ModalFooter } from '@/elements/modals/Modal.tsx';
import { useToast } from '@/providers/ToastProvider.tsx';
import type { TetherNode } from '../../../../api/contracts/tetherSchemas.ts';
import { updateTetherNode } from '../../../../api/tether.ts';
import translations from '../../../../translations.ts';

export default function EditTetherNodeModal({
  node,
  onClose,
  onSaved,
}: {
  node: TetherNode | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = translations.useTranslations();
  const { addToast } = useToast();
  const [nodeId, setNodeId] = useState('');
  const [address, setAddress] = useState('');
  const [bind, setBind] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!node) {
      return;
    }
    setNodeId(node.node_id);
    setAddress(node.address);
    setBind(node.bind);
  }, [node]);

  const save = async () => {
    if (!node) {
      return;
    }
    setSaving(true);
    try {
      await updateTetherNode(node.uuid, { node_id: nodeId.trim(), address: address.trim(), bind: bind.trim() });
      addToast(t('tether.edit.saved', {}), 'success');
      onSaved();
      onClose();
    } catch (error) {
      addToast(httpErrorToHuman(error), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal opened={node !== null} onClose={onClose} title={t('tether.edit.title', { node: node?.name ?? '' })}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <Stack>
          <TextInput
            withAsterisk
            label={t('tether.node.id', {})}
            description={t('tether.edit.idDescription', {})}
            value={nodeId}
            maxLength={63}
            onChange={(event) => setNodeId(event.currentTarget.value.toLowerCase())}
          />
          <TextInput
            label={t('tether.node.address', {})}
            description={t('tether.edit.addressDescription', {})}
            placeholder='10.0.0.2:7100'
            value={address}
            onChange={(event) => setAddress(event.currentTarget.value)}
          />
          <TextInput
            withAsterisk
            label={t('tether.node.bind', {})}
            description={t('tether.edit.bindDescription', {})}
            value={bind}
            onChange={(event) => setBind(event.currentTarget.value)}
          />
        </Stack>
        <ModalFooter>
          <Button type='submit' loading={saving} disabled={!nodeId.trim() || !bind.trim()}>
            {t('common.save', {})}
          </Button>
          <Button variant='default' onClick={onClose} disabled={saving}>
            {t('common.cancel', {})}
          </Button>
        </ModalFooter>
      </form>
    </Modal>
  );
}
