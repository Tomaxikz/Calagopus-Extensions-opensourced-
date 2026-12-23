import { useEffect, useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import Button from '@/elements/buttons/Button.tsx';
import Select from '@/elements/input/Select.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import Stack from '@/elements/layout/Stack.tsx';
import { Modal, ModalFooter } from '@/elements/modals/Modal.tsx';
import { useToast } from '@/providers/ToastProvider.tsx';
import type { DatabaseProtocol } from '../../../../types/databases.ts';
import { createProxy } from '../../../../api/replicas.ts';
import translations from '../../../../translations.ts';
import { protocolLabels } from '../../../protocols.ts';

export default function CreateProxyModal({
  opened,
  server,
  engines,
  onClose,
  onCreated,
}: {
  opened: boolean;
  server: string;
  engines: DatabaseProtocol[];
  onClose: () => void;
  onCreated: (uuid: string) => void;
}) {
  const { t } = translations.useTranslations();
  const { addToast } = useToast();
  const [name, setName] = useState('');
  const [engine, setEngine] = useState<DatabaseProtocol | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!opened) {
      return;
    }
    setName('');
    setEngine(engines[0] ?? null);
  }, [opened]);

  const valid = name.trim().length > 0 && name.trim().length <= 64 && engine !== null;

  const submit = async () => {
    if (loading || !valid || !engine) {
      return;
    }
    setLoading(true);
    try {
      const proxy = await createProxy(server, { name: name.trim(), engine });
      addToast(t('replicas.create.created', {}), 'success');
      onCreated(proxy.uuid);
      onClose();
    } catch (error) {
      addToast(httpErrorToHuman(error), 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal opened={opened} onClose={onClose} title={t('replicas.create.title', {})}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <Stack>
          <TextInput
            withAsterisk
            data-autofocus
            label={t('replicas.create.name', {})}
            value={name}
            maxLength={64}
            onChange={(event) => setName(event.currentTarget.value)}
          />
          <Select
            withAsterisk
            label={t('replicas.create.engine', {})}
            description={t('replicas.create.engineDescription', {})}
            value={engine}
            allowDeselect={false}
            data={engines.map((value) => ({ value, label: protocolLabels[value] }))}
            onChange={(value) => setEngine((value as DatabaseProtocol | null) ?? null)}
          />
        </Stack>
        <ModalFooter>
          <Button type='submit' loading={loading} disabled={!valid}>
            {t('replicas.create.submit', {})}
          </Button>
          <Button variant='default' onClick={onClose} disabled={loading}>
            {t('common.cancel', {})}
          </Button>
        </ModalFooter>
      </form>
    </Modal>
  );
}
