import { faFileImport } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import Button from '@/elements/buttons/Button.tsx';
import Checkbox from '@/elements/input/Checkbox.tsx';
import Group from '@/elements/layout/Group.tsx';
import Stack from '@/elements/layout/Stack.tsx';
import ConfirmationModal from '@/elements/modals/ConfirmationModal.tsx';
import Text from '@/elements/typography/Text.tsx';
import { useToast } from '@/providers/ToastProvider.tsx';
import type { ImportBody } from '../../types/importer.ts';
import { api, type Job } from '../../api/importer.ts';

function startReason(canImport: boolean, connectionReady: boolean) {
  if (!canImport) {
    return 'You need the import, install, file and power permissions';
  }
  if (!connectionReady) {
    return 'Enter the host, a valid port, and the username.';
  }

  return null;
}

export default function StartImport({
  server,
  canImport,
  connectionReady,
  request,
  onStarted,
}: {
  server: string;
  canImport: boolean;
  connectionReady: boolean;
  request: () => ImportBody;
  onStarted: (job: Job) => void;
}) {
  const { addToast } = useToast();
  const [pendingWipe, setPendingWipe] = useState<ImportBody | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [starting, setStarting] = useState(false);
  const reason = startReason(canImport, connectionReady);

  const submit = async (body: ImportBody) => {
    if (reason || starting) {
      return;
    }

    setStarting(true);

    try {
      const job = await api.startImport(server, body);
      setPendingWipe(null);
      addToast('Import started', 'success');
      onStarted(job);
    } catch (error) {
      addToast(httpErrorToHuman(error), 'error');
    } finally {
      setStarting(false);
    }
  };

  const start = () => {
    const body = request();
    if (body.wipe) {
      setAcknowledged(false);
      setPendingWipe(body);
      return;
    }

    void submit(body);
  };

  return (
    <Group justify='flex-end' align='center' gap='md' mt='auto' pt='xs'>
      <Text size='sm' c='dimmed'>
        {reason}
      </Text>
      <Button
        leftSection={<FontAwesomeIcon icon={faFileImport} />}
        disabled={!!reason}
        loading={starting}
        onClick={start}
      >
        Start import
      </Button>
      {pendingWipe && (
        <ConfirmationModal
          opened
          onClose={() => setPendingWipe(null)}
          title='Wipe this server'
          confirm='Wipe and import'
          onConfirmed={() => {
            if (!acknowledged) {
              addToast('Select the checkbox before choosing Wipe and import.', 'error');
              return;
            }

            return submit(pendingWipe);
          }}
        >
          <Stack gap='sm'>
            <Text size='sm'>
              Every existing file on this server will be deleted after the transfer completes without issues. This
              cannot be undone.
            </Text>
            <Checkbox
              checked={acknowledged}
              onChange={(e) => setAcknowledged(e.currentTarget.checked)}
              label='I understand all current server files will be deleted'
            />
          </Stack>
        </ConfirmationModal>
      )}
    </Group>
  );
}
