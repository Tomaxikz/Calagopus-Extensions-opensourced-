import {
  faArrowUpRightFromSquare,
  faCrown,
  faDiagramProject,
  faKey,
  faLinkSlash,
  faPlus,
  faPowerOff,
  faTrash,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { httpErrorToHuman } from '@/api/axios.ts';
import Button from '@/elements/buttons/Button.tsx';
import ServerContentContainer from '@/elements/containers/ServerContentContainer.tsx';
import Alert from '@/elements/feedback/Alert.tsx';
import Spinner from '@/elements/feedback/Spinner.tsx';
import Select from '@/elements/input/Select.tsx';
import Group from '@/elements/layout/Group.tsx';
import Paper from '@/elements/layout/Paper.tsx';
import Stack from '@/elements/layout/Stack.tsx';
import ConfirmationModal from '@/elements/modals/ConfirmationModal.tsx';
import ConditionalTooltip from '@/elements/overlays/ConditionalTooltip.tsx';
import { type ContextMenuItem, useHideContextMenu } from '@/elements/overlays/ContextMenu.tsx';
import Text from '@/elements/typography/Text.tsx';
import Title from '@/elements/typography/Title.tsx';
import { useServerCan } from '@/plugins/usePermissions.ts';
import { useToast } from '@/providers/ToastProvider.tsx';
import { useServerStore } from '@/stores/server.ts';
import type { ReplicaMember, ReplicaProxy } from '../../../api/contracts/replicaSchemas.ts';
import { dbevQueryKeys } from '../../../api/queryKeys.ts';
import {
  activateProxy,
  deleteProxy,
  getReplicas,
  makeProxyPrimary,
  removeProxyMember,
  rotateProxyPassword,
} from '../../../api/replicas.ts';
import { setReplicaAvailability } from '../../../server/replicas/replicasAvailability.ts';
import translations from '../../../translations.ts';
import AddMemberModal from './modals/AddMemberModal.tsx';
import CreateProxyModal from './modals/CreateProxyModal.tsx';
import ReplicaCanvas, { type CanvasNode } from './ReplicaCanvas.tsx';
import { MemberNode, ProxyNode } from './ReplicaNode.tsx';

type Pending =
  | { kind: 'remove'; proxy: ReplicaProxy; member: ReplicaMember }
  | { kind: 'rotate'; proxy: ReplicaProxy }
  | { kind: 'activate'; proxy: ReplicaProxy }
  | { kind: 'delete'; proxy: ReplicaProxy };

function ProxyPreview({ proxy, onActivate }: { proxy: ReplicaProxy; onActivate?: () => void }) {
  const { t } = translations.useTranslations();
  if (proxy.backend !== 'stub') {
    return null;
  }

  if (proxy.node_supports_proxies !== true) {
    const message = proxy.node_supports_proxies === false ? 'replicas.previewOnly' : 'replicas.supportUnknown';
    return (
      <Alert color='gray'>
        {t(message, {})} {t('replicas.previewDetail', {})}
      </Alert>
    );
  }

  return (
    <Alert color='blue'>
      <Group justify='space-between' wrap='nowrap' gap='md'>
        <span>{t('replicas.activateAvailable', {})}</span>
        {onActivate && (
          <Button size='xs' leftSection={<FontAwesomeIcon icon={faPowerOff} />} onClick={onActivate}>
            {t('replicas.activate', {})}
          </Button>
        )}
      </Group>
    </Alert>
  );
}

export default function ReplicasPage() {
  const { t } = translations.useTranslations();
  const { addToast } = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const server = useServerStore((state) => state.server);
  const hideContextMenu = useHideContextMenu();
  const canCreate = useServerCan('databases-everywhere.replicas-create');
  const canReadDatabase = useServerCan('databases-everywhere.read');
  const canUpdate = useServerCan('databases-everywhere.replicas-update');
  const canDelete = useServerCan('databases-everywhere.replicas-delete');
  const [creating, setCreating] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [addingTo, setAddingTo] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);

  const queryKey = dbevQueryKeys.replicas(server.uuid);
  const query = useQuery({
    queryKey,
    queryFn: () => getReplicas(server.uuid),
    // Only a live proxy can report member states.
    refetchInterval: (current) =>
      current.state.data?.proxies.some((candidate) => candidate.backend === 'dbev') ? 5_000 : false,
  });
  const refresh = () => void queryClient.invalidateQueries({ queryKey });

  useEffect(() => {
    if (query.data) {
      setReplicaAvailability(query.data.settings.enabled);
    }
  }, [query.data?.settings.enabled]);

  const overview = query.data;
  const settings = overview?.settings;
  const proxies = overview?.settings.enabled ? overview.proxies : [];
  const proxy = proxies.find((entry) => entry.uuid === selectedId) ?? proxies[0];
  const proxyLimitReached = settings ? proxies.length >= settings.max_proxies_per_server : false;
  const memberLimitReached = settings && proxy ? proxy.members.length >= settings.max_members_per_proxy : false;
  const canAdd = canUpdate && proxy?.state === 'ready';

  const run = async (action: () => Promise<unknown>, success: string) => {
    try {
      await action();
      addToast(success, 'success');
    } catch (error) {
      addToast(httpErrorToHuman(error), 'error');
    } finally {
      refresh();
    }
  };

  const canvasItems = useMemo<ContextMenuItem[]>(() => {
    if (!proxy) {
      return [];
    }

    return [
      {
        type: 'action',
        icon: faPlus,
        label: t('replicas.addDatabase', {}),
        onClick: () => setAddingTo(proxy.uuid),
        color: 'gray',
        canAccess: canAdd && !memberLimitReached,
      },
    ];
  }, [proxy, canAdd, memberLimitReached, t]);

  const nodes = useMemo<CanvasNode[]>(() => {
    if (!proxy) {
      return [];
    }

    const preview = proxy.backend === 'stub';
    const proxyItems: ContextMenuItem[] = [
      {
        type: 'action',
        icon: faPowerOff,
        label: t('replicas.activate', {}),
        onClick: () => setPending({ kind: 'activate', proxy }),
        color: 'gray',
        canAccess: canUpdate && preview && proxy.node_supports_proxies === true,
      },
      ...canvasItems,
      {
        type: 'action',
        icon: faKey,
        label: t('replicas.proxy.rotatePassword', {}),
        onClick: () => setPending({ kind: 'rotate', proxy }),
        color: 'gray',
        canAccess: canUpdate && !preview && proxy.state === 'ready',
      },
      { type: 'divider', canAccess: canDelete },
      {
        type: 'action',
        icon: faTrash,
        label: t('replicas.proxy.delete', {}),
        onClick: () => setPending({ kind: 'delete', proxy }),
        color: 'red',
        canAccess: canDelete,
      },
    ];

    const memberNode = (member: ReplicaMember): CanvasNode => {
      const href = `/server/${server.uuidShort}/databases/dbev/${member.database_uuid}`;
      return {
        key: member.database_uuid,
        column: 1,
        edge: {
          role: member.role,
          state: member.state,
          label: preview
            ? t('replicas.preview', {})
            : member.role === 'primary'
              ? t('replicas.member.primary', {})
              : t('replicas.member.replica', {}),
        },
        render: (measure) => (
          <MemberNode
            measureRef={measure}
            proxy={proxy}
            member={member}
            href={canReadDatabase ? href : undefined}
            items={[
              {
                type: 'action',
                icon: faArrowUpRightFromSquare,
                label: t('replicas.member.openDatabase', {}),
                onClick: () => navigate(href),
                color: 'gray',
                canAccess: canReadDatabase,
              },
              {
                type: 'action',
                icon: faCrown,
                label: t('replicas.member.makePrimary', {}),
                onClick: () =>
                  void run(
                    () => makeProxyPrimary(server.uuid, proxy.uuid, member.database_uuid),
                    t('replicas.primaryDone', { name: member.display_name }),
                  ),
                color: 'gray',
                canAccess: canUpdate && member.role !== 'primary',
              },
              { type: 'divider', canAccess: canUpdate },
              {
                type: 'action',
                icon: faLinkSlash,
                label: t('replicas.member.remove', {}),
                onClick: () => setPending({ kind: 'remove', proxy, member }),
                color: 'red',
                canAccess: canUpdate,
              },
            ]}
          />
        ),
      };
    };

    return [
      {
        key: 'proxy',
        column: 0,
        render: (measure) => <ProxyNode measureRef={measure} proxy={proxy} items={proxyItems} />,
      },
      ...proxy.members.map(memberNode),
    ];
  }, [proxy, canvasItems, canReadDatabase, canUpdate, canDelete, server, t, navigate]);

  const confirm = async () => {
    if (!pending) {
      return;
    }

    if (pending.kind === 'remove') {
      await run(
        () => removeProxyMember(server.uuid, pending.proxy.uuid, pending.member.database_uuid),
        t('replicas.remove.done', {}),
      );
    } else if (pending.kind === 'rotate') {
      await run(() => rotateProxyPassword(server.uuid, pending.proxy.uuid), t('replicas.rotate.done', {}));
    } else if (pending.kind === 'activate') {
      await run(() => activateProxy(server.uuid, pending.proxy.uuid), t('replicas.activated', {}));
    } else {
      await run(() => deleteProxy(server.uuid, pending.proxy.uuid), t('replicas.delete.done', {}));
    }

    setPending(null);
  };

  function confirmationDetails() {
    switch (pending?.kind) {
      case 'remove':
        return {
          title: t('replicas.remove.title', {}),
          confirm: t('replicas.member.remove', {}),
          content: t('replicas.remove.content', { name: pending.member.display_name }).md(),
          color: 'red',
        };
      case 'rotate':
        return {
          title: t('replicas.rotate.title', {}),
          confirm: t('replicas.proxy.rotatePassword', {}),
          content: t('replicas.rotate.content', {}),
          color: 'blue',
        };
      case 'activate':
        return {
          title: t('replicas.activateTitle', {}),
          confirm: t('replicas.activate', {}),
          content: t('replicas.activateContent', {}),
          color: 'blue',
        };
      default:
        return {
          title: t('replicas.delete.title', {}),
          confirm: t('replicas.proxy.delete', {}),
          content: t('replicas.delete.content', { name: pending?.proxy.name ?? '' }).md(),
          color: 'red',
        };
    }
  }

  function emptyDescription() {
    if (!overview?.settings.enabled) {
      return t('replicas.disabledDescription', {});
    }

    if (overview.engines.length === 0) {
      return t('replicas.noEngines', {});
    }

    return canCreate ? t('replicas.emptyDescription', {}) : t('replicas.emptyDescriptionReadOnly', {});
  }

  const confirmation = confirmationDetails();
  const createButton = canCreate && overview?.settings.enabled && (
    <ConditionalTooltip
      enabled={proxyLimitReached || overview.engines.length === 0}
      label={
        proxyLimitReached
          ? t('replicas.proxyLimitReached', { max: overview.settings.max_proxies_per_server })
          : t('replicas.noEngines', {})
      }
    >
      <Button
        leftSection={<FontAwesomeIcon icon={faPlus} />}
        disabled={proxyLimitReached || overview.engines.length === 0}
        onClick={() => setCreating(true)}
      >
        {t('replicas.createProxy', {})}
      </Button>
    </ConditionalTooltip>
  );

  return (
    <ServerContentContainer
      title={t('replicas.title', {})}
      subtitle={t('replicas.subtitle', {})}
      contentRight={
        proxy && (
          <Group gap='xs'>
            {proxies.length > 1 && (
              <Select
                aria-label={t('replicas.selectProxy', {})}
                value={proxy.uuid}
                data={proxies.map((entry) => ({ value: entry.uuid, label: entry.name }))}
                allowDeselect={false}
                onChange={setSelectedId}
              />
            )}
            {!proxyLimitReached && createButton}
            {canAdd && (
              <ConditionalTooltip
                enabled={memberLimitReached}
                label={t('replicas.memberLimitReached', { max: settings?.max_members_per_proxy ?? 0 })}
              >
                <Button
                  leftSection={<FontAwesomeIcon icon={faPlus} />}
                  disabled={memberLimitReached}
                  onClick={() => setAddingTo(proxy.uuid)}
                >
                  {t('replicas.addDatabase', {})}
                </Button>
              </ConditionalTooltip>
            )}
          </Group>
        )
      }
    >
      {canCreate && overview?.settings.enabled && (
        <CreateProxyModal
          opened={creating}
          server={server.uuid}
          engines={overview.engines}
          onClose={() => setCreating(false)}
          onCreated={(uuid) => {
            setSelectedId(uuid);
            refresh();
          }}
        />
      )}
      {canAdd && proxy && settings && (
        <AddMemberModal
          key={proxy.uuid}
          opened={addingTo === proxy.uuid}
          server={server.uuid}
          proxy={proxy}
          allowWipe={settings.allow_wipe_on_add}
          onClose={() => setAddingTo(null)}
          onAdded={refresh}
        />
      )}

      <ConfirmationModal
        opened={pending !== null}
        onClose={() => setPending(null)}
        title={confirmation.title}
        confirm={confirmation.confirm}
        confirmColor={confirmation.color}
        onConfirmed={confirm}
      >
        {confirmation.content}
      </ConfirmationModal>

      {query.isPending ? (
        <Spinner.Centered />
      ) : query.error ? (
        <Alert color='red'>{httpErrorToHuman(query.error)}</Alert>
      ) : !proxy ? (
        <Paper withBorder p='xl' radius='md'>
          <Stack align='center' gap='sm'>
            <FontAwesomeIcon icon={faDiagramProject} size='xl' />
            <Title order={3} c='dimmed'>
              {settings?.enabled ? t('replicas.emptyTitle', {}) : t('replicas.disabledTitle', {})}
            </Title>
            <Text c='dimmed' ta='center'>
              {emptyDescription()}
            </Text>
            {createButton}
          </Stack>
        </Paper>
      ) : (
        <Stack>
          <ProxyPreview
            proxy={proxy}
            onActivate={canUpdate ? () => setPending({ kind: 'activate', proxy }) : undefined}
          />
          <ReplicaCanvas
            key={proxy.uuid}
            nodes={nodes}
            items={canvasItems}
            hint={
              proxy.members.length === 0 ? canAdd && t('replicas.canvas.emptyHint', {}) : t('replicas.canvas.hint', {})
            }
            onPan={hideContextMenu}
          />
        </Stack>
      )}
    </ServerContentContainer>
  );
}
