import { faTrashCan } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import Button from '@/elements/buttons/Button.tsx';
import Badge from '@/elements/data-display/Badge.tsx';
import Card from '@/elements/data-display/Card.tsx';
import Alert from '@/elements/feedback/Alert.tsx';
import Spinner from '@/elements/feedback/Spinner.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import Group from '@/elements/layout/Group.tsx';
import Stack from '@/elements/layout/Stack.tsx';
import { Modal, ModalFooter } from '@/elements/modals/Modal.tsx';
import Text from '@/elements/typography/Text.tsx';
import { useToast } from '@/providers/ToastProvider.tsx';
import type { ProxyCandidate, ReplicaProxy } from '../../../../api/contracts/replicaSchemas.ts';
import { dbevQueryKeys } from '../../../../api/queryKeys.ts';
import { addProxyMember, getProxyCandidates } from '../../../../api/replicas.ts';
import translations from '../../../../translations.ts';

const CONTENT_COLORS = { empty: 'green', has_data: 'yellow', unknown: 'gray' } as const;

function blockReason(
  candidate: ProxyCandidate,
  allowWipe: boolean,
  t: ReturnType<typeof translations.useTranslations>['t'],
): string | null {
  if (candidate.blocked_reason) {
    return candidate.blocked_reason;
  }
  if (candidate.contents === 'unknown') {
    return candidate.contents_error ?? t('replicas.add.unknown', {});
  }
  if (candidate.contents === 'has_data' && candidate.joins_as === 'replica' && !allowWipe) {
    return t('replicas.add.wipeNotAllowed', {});
  }
  return null;
}

export default function AddMemberModal({
  opened,
  server,
  proxy,
  allowWipe,
  onClose,
  onAdded,
}: {
  opened: boolean;
  server: string;
  proxy: ReplicaProxy;
  allowWipe: boolean;
  onClose: () => void;
  onAdded: () => void;
}) {
  const { t } = translations.useTranslations();
  const { addToast } = useToast();
  const [wiping, setWiping] = useState<ProxyCandidate | null>(null);
  const [typed, setTyped] = useState('');
  const [adding, setAdding] = useState<string | null>(null);
  const confirmInput = useRef<HTMLInputElement>(null);

  const candidates = useQuery({
    queryKey: dbevQueryKeys.proxyCandidates(server, proxy.uuid),
    queryFn: () => getProxyCandidates(server, proxy.uuid),
    enabled: opened,
    staleTime: 0,
    gcTime: 0,
  });

  useEffect(() => {
    if (!opened) {
      return;
    }
    setWiping(null);
    setTyped('');
  }, [opened]);

  // the same modal stays open between the two steps, so its own autofocus does not run again
  useEffect(() => {
    if (wiping) {
      confirmInput.current?.focus();
    }
  }, [wiping]);

  const add = async (candidate: ProxyCandidate, wipe: boolean) => {
    setAdding(candidate.database_uuid);
    try {
      const outcome = await addProxyMember(server, proxy.uuid, candidate.database_uuid, wipe);
      addToast(
        outcome.preview
          ? t('replicas.add.addedPreview', {})
          : outcome.wiped
            ? t('replicas.add.addedWiped', {})
            : t('replicas.add.added', {}),
        'success',
      );
      onAdded();
      onClose();
    } catch (error) {
      addToast(httpErrorToHuman(error), 'error');
      void candidates.refetch();
    } finally {
      setAdding(null);
    }
  };

  const choose = (candidate: ProxyCandidate) => {
    if (candidate.contents === 'has_data' && candidate.joins_as === 'replica') {
      setTyped('');
      setWiping(candidate);
      return;
    }
    void add(candidate, false);
  };

  if (wiping) {
    return (
      <Modal opened={opened} onClose={onClose} title={t('replicas.add.wipeTitle', { name: wiping.display_name })}>
        <Stack>
          <Alert color='red'>{t('replicas.add.wipeDescription', { name: wiping.display_name }).md()}</Alert>
          <TextInput
            ref={confirmInput}
            label={t('replicas.add.wipeConfirm', { name: wiping.database_name })}
            value={typed}
            onChange={(event) => setTyped(event.currentTarget.value)}
            autoComplete='off'
          />
        </Stack>
        <ModalFooter>
          <Button
            color='red'
            leftSection={<FontAwesomeIcon icon={faTrashCan} />}
            loading={adding === wiping.database_uuid}
            disabled={typed !== wiping.database_name}
            onClick={() => void add(wiping, true)}
          >
            {t('replicas.add.wipeButton', {})}
          </Button>
          <Button variant='default' onClick={() => setWiping(null)} disabled={adding !== null}>
            {t('common.cancel', {})}
          </Button>
        </ModalFooter>
      </Modal>
    );
  }

  return (
    <Modal opened={opened} onClose={onClose} title={t('replicas.add.title', {})} size='lg'>
      <Stack>
        <Text size='sm' c='dimmed'>
          {t('replicas.add.description', {})}
        </Text>
        {candidates.isPending ? (
          <Spinner.Centered />
        ) : candidates.error ? (
          <Alert color='red'>{httpErrorToHuman(candidates.error)}</Alert>
        ) : candidates.data.length === 0 ? (
          <Card px='lg'>
            <Text c='dimmed'>{t('replicas.add.none', {})}</Text>
          </Card>
        ) : (
          candidates.data.map((candidate) => {
            const blocked = blockReason(candidate, allowWipe, t);
            return (
              <Card key={candidate.database_uuid} px='lg' py='md'>
                <Group justify='space-between' wrap='nowrap' gap='md'>
                  <Stack gap={4} className='min-w-0'>
                    <Group gap='xs' wrap='nowrap'>
                      <Text fw={500} className='truncate'>
                        {candidate.display_name}
                      </Text>
                      {!candidate.blocked_reason && (
                        <Badge color={CONTENT_COLORS[candidate.contents]} size='sm'>
                          {candidate.contents === 'empty'
                            ? t('replicas.add.empty', {})
                            : candidate.contents === 'has_data'
                              ? t('replicas.add.hasData', {})
                              : t('replicas.add.unknown', {})}
                        </Badge>
                      )}
                    </Group>
                    <Text size='xs' c='dimmed' className='truncate'>
                      {candidate.database_name} · {t('replicas.proxy.node', { node: candidate.node_name })}
                    </Text>
                    <Text size='xs' c={blocked ? 'red' : 'dimmed'}>
                      {blocked ??
                        (candidate.joins_as === 'primary'
                          ? t('replicas.add.joinsPrimary', {})
                          : t('replicas.add.joinsReplica', {}))}
                    </Text>
                  </Stack>
                  <Button
                    variant='default'
                    disabled={blocked !== null || (adding !== null && adding !== candidate.database_uuid)}
                    loading={adding === candidate.database_uuid}
                    onClick={() => choose(candidate)}
                  >
                    {t('replicas.add.add', {})}
                  </Button>
                </Group>
              </Card>
            );
          })
        )}
      </Stack>
      <ModalFooter>
        <Button variant='default' onClick={onClose}>
          {t('common.close', {})}
        </Button>
      </ModalFooter>
    </Modal>
  );
}
