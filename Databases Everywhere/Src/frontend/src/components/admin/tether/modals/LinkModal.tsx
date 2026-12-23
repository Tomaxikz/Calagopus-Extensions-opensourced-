import { faPlus, faTrash, faXmark } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useEffect, useMemo, useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import ActionIcon from '@/elements/buttons/ActionIcon.tsx';
import Button from '@/elements/buttons/Button.tsx';
import Card from '@/elements/data-display/Card.tsx';
import NumberInput from '@/elements/input/NumberInput.tsx';
import Select from '@/elements/input/Select.tsx';
import Switch from '@/elements/input/Switch.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import Group from '@/elements/layout/Group.tsx';
import Stack from '@/elements/layout/Stack.tsx';
import ConfirmationModal from '@/elements/modals/ConfirmationModal.tsx';
import { Modal, ModalFooter } from '@/elements/modals/Modal.tsx';
import Text from '@/elements/typography/Text.tsx';
import { useToast } from '@/providers/ToastProvider.tsx';
import type { TetherForward, TetherOverview } from '../../../../api/contracts/tetherSchemas.ts';
import { createTetherLink, deleteTetherLink, setTetherForwards } from '../../../../api/tether.ts';
import translations from '../../../../translations.ts';

export type LinkTarget = { from: string; to: string | null };

export default function LinkModal({
  overview,
  target,
  canUpdate,
  onClose,
  onSaved,
}: {
  overview: TetherOverview;
  target: LinkTarget | null;
  canUpdate: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = translations.useTranslations();
  const { addToast } = useToast();
  const [to, setTo] = useState<string | null>(null);
  const [forwards, setForwards] = useState<TetherForward[]>([]);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);

  const existing = target?.to
    ? overview.links.find((link) => link.from === target.from && link.to === target.to)
    : undefined;
  const from = overview.nodes.find((node) => node.uuid === target?.from);
  const toNode = overview.nodes.find((node) => node.uuid === (target?.to ?? to));

  useEffect(() => {
    if (!target) {
      return;
    }
    setTo(target.to);
    setForwards(existing?.forwards ?? []);
  }, [target]);

  const choices = useMemo(
    () =>
      overview.nodes
        .filter(
          (node) =>
            node.uuid !== target?.from &&
            !overview.links.some((link) => link.from === target?.from && link.to === node.uuid),
        )
        .map((node) => ({ value: node.uuid, label: `${node.name} (${node.node_id})` })),
    [overview, target],
  );

  const protocolOptions = overview.protocols.map((protocol) => ({
    value: protocol,
    label:
      toNode && !toNode.protocols.includes(protocol)
        ? `${protocol} · ${t('tether.link.protocolDisabled', { protocol, node: toNode.node_id })}`
        : protocol,
    disabled: Boolean(toNode && !toNode.protocols.includes(protocol)),
  }));

  const update = (index: number, change: Partial<TetherForward>) =>
    setForwards((current) =>
      current.map((forward, position) => (position === index ? { ...forward, ...change } : forward)),
    );

  const addForward = () => {
    const used = new Set(forwards.map((forward) => forward.protocol));
    const protocol = toNode?.protocols.find((candidate) => !used.has(candidate)) ?? overview.protocols[0];
    setForwards((current) => [...current, { protocol, bind_ip: '0.0.0.0', port: 0, public: false }]);
  };

  const save = async () => {
    const destination = target?.to ?? to;
    if (!target || !destination) {
      return;
    }
    setSaving(true);
    try {
      if (!existing) {
        await createTetherLink(target.from, destination);
      }
      await setTetherForwards(target.from, destination, forwards);
      addToast(existing ? t('tether.link.saved', {}) : t('tether.link.created', {}), 'success');
      onSaved();
      onClose();
    } catch (error) {
      addToast(httpErrorToHuman(error), 'error');
      onSaved();
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!existing) {
      return;
    }
    try {
      await deleteTetherLink(existing.from, existing.to);
      addToast(t('tether.link.removed', {}), 'success');
      onSaved();
      onClose();
    } catch (error) {
      addToast(httpErrorToHuman(error), 'error');
    }
    setRemoving(false);
  };

  const fromName = from?.node_id ?? '';
  const toName = toNode?.node_id ?? '';

  return (
    <>
      <Modal
        opened={target !== null}
        onClose={onClose}
        size='xl'
        title={existing ? t('tether.link.titleEdit', { from: fromName, to: toName }) : t('tether.link.titleNew', {})}
      >
        <Stack>
          {!existing && (
            <Group grow align='flex-start'>
              <TextInput
                label={t('tether.link.from', {})}
                value={from ? `${from.name} (${from.node_id})` : ''}
                readOnly
              />
              <Select
                withAsterisk
                label={t('tether.link.to', {})}
                data={choices}
                value={to}
                onChange={setTo}
                allowDeselect={false}
              />
            </Group>
          )}
          {toNode && (
            <Text size='sm' c='dimmed'>
              {t('tether.link.description', { from: fromName, to: toName })}
            </Text>
          )}
          {toNode && (
            <Card px='lg' py='md'>
              <Stack gap='sm'>
                <div>
                  <Text fw={600}>{t('tether.link.forwards', { node: fromName })}</Text>
                  <Text size='xs' c='dimmed'>
                    {t('tether.link.forwardsDescription', { from: fromName, to: toName })}
                  </Text>
                </div>
                {forwards.length === 0 && (
                  <Text size='sm' c='dimmed'>
                    {t('tether.link.noForwards', {})}
                  </Text>
                )}
                {forwards.map((forward, index) => (
                  <Group key={index} align='flex-end' wrap='nowrap' gap='sm'>
                    <Select
                      className='flex-1'
                      label={t('tether.link.protocol', {})}
                      data={protocolOptions}
                      value={forward.protocol}
                      allowDeselect={false}
                      disabled={!canUpdate}
                      onChange={(value) => value && update(index, { protocol: value })}
                    />
                    <TextInput
                      className='w-36'
                      label={t('tether.link.bindIp', {})}
                      value={forward.bind_ip}
                      disabled={!canUpdate}
                      onChange={(event) => update(index, { bind_ip: event.currentTarget.value })}
                    />
                    <NumberInput
                      className='w-32'
                      label={t('tether.link.port', {})}
                      min={1}
                      max={65535}
                      allowDecimal={false}
                      value={forward.port || ''}
                      disabled={!canUpdate}
                      onChange={(value) => update(index, { port: Number(value) || 0 })}
                    />
                    <Switch
                      className='pb-2'
                      label={t('tether.link.public', {})}
                      title={t('tether.link.publicDescription', { to: toName })}
                      checked={forward.public}
                      disabled={!canUpdate}
                      onChange={(event) => update(index, { public: event.currentTarget.checked })}
                    />
                    {canUpdate && (
                      <ActionIcon
                        variant='subtle'
                        color='gray'
                        className='mb-1'
                        aria-label={t('tether.link.removeForward', {})}
                        onClick={() => setForwards((current) => current.filter((_, position) => position !== index))}
                      >
                        <FontAwesomeIcon icon={faXmark} />
                      </ActionIcon>
                    )}
                  </Group>
                ))}
                {canUpdate && (
                  <div>
                    <Button
                      variant='default'
                      size='xs'
                      leftSection={<FontAwesomeIcon icon={faPlus} />}
                      onClick={addForward}
                    >
                      {t('tether.link.addForward', {})}
                    </Button>
                  </div>
                )}
              </Stack>
            </Card>
          )}
        </Stack>
        <ModalFooter>
          {canUpdate && (
            <Button loading={saving} disabled={!toNode} onClick={() => void save()}>
              {t('tether.link.save', {})}
            </Button>
          )}
          {canUpdate && existing && (
            <Button
              color='red'
              variant='light'
              leftSection={<FontAwesomeIcon icon={faTrash} />}
              onClick={() => setRemoving(true)}
            >
              {t('tether.link.remove', {})}
            </Button>
          )}
          <Button variant='default' onClick={onClose}>
            {t('common.close', {})}
          </Button>
        </ModalFooter>
      </Modal>
      <ConfirmationModal
        opened={removing}
        onClose={() => setRemoving(false)}
        title={t('tether.link.removeTitle', {})}
        confirm={t('tether.link.remove', {})}
        onConfirmed={remove}
      >
        {t('tether.link.removeContent', { from: fromName, to: toName })}
      </ConfirmationModal>
    </>
  );
}
