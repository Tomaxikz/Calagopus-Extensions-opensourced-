import {
  faArrowLeft,
  faCertificate,
  faCheck,
  faDownload,
  faFileCode,
  faLink,
  faPen,
  faRotate,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { httpErrorToHuman } from '@/api/axios.ts';
import Button from '@/elements/buttons/Button.tsx';
import AdminContentContainer from '@/elements/containers/AdminContentContainer.tsx';
import Card from '@/elements/data-display/Card.tsx';
import Alert from '@/elements/feedback/Alert.tsx';
import Spinner from '@/elements/feedback/Spinner.tsx';
import Group from '@/elements/layout/Group.tsx';
import Stack from '@/elements/layout/Stack.tsx';
import ConfirmationModal from '@/elements/modals/ConfirmationModal.tsx';
import { type ContextMenuItem, useHideContextMenu } from '@/elements/overlays/ContextMenu.tsx';
import Text from '@/elements/typography/Text.tsx';
import Title from '@/elements/typography/Title.tsx';
import { useAdminCan } from '@/plugins/usePermissions.ts';
import { useToast } from '@/providers/ToastProvider.tsx';
import type { TetherLink, TetherNode } from '../../../api/contracts/tetherSchemas.ts';
import { dbevQueryKeys } from '../../../api/queryKeys.ts';
import { createTetherAuthority, getTether, markTetherApplied } from '../../../api/tether.ts';
import translations from '../../../translations.ts';
import { formatTimestamp } from '../../common.tsx';
import EditTetherNodeModal from './modals/EditTetherNodeModal.tsx';
import LinkModal, { type LinkTarget } from './modals/LinkModal.tsx';
import TetherBundleModal from './modals/TetherBundleModal.tsx';
import NodeLinksCanvas, { type GraphEdge, type GraphNode } from './NodeLinksCanvas.tsx';
import TetherNodeCard from './TetherNodeCard.tsx';

function downloadPem(name: string, contents: string) {
  const url = URL.createObjectURL(new Blob([contents], { type: 'application/x-pem-file' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

function edgeLabel(link: TetherLink, noForwards: string) {
  if (link.forwards.length === 0) {
    return noForwards;
  }
  return link.forwards.map((forward) => `${forward.protocol} :${forward.port}`).join(', ');
}

export default function NodeLinksPage() {
  const { t } = translations.useTranslations();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { addToast } = useToast();
  const hideContextMenu = useHideContextMenu();
  const canUpdate = useAdminCan('databases-everywhere-nodes.update');

  const [editing, setEditing] = useState<TetherNode | null>(null);
  const [bundleFor, setBundleFor] = useState<TetherNode | null>(null);
  const [linkTarget, setLinkTarget] = useState<LinkTarget | null>(null);
  const [applying, setApplying] = useState<TetherNode | null>(null);
  const [creatingAuthority, setCreatingAuthority] = useState(false);

  const queryKey = dbevQueryKeys.adminTether();
  const query = useQuery({ queryKey, queryFn: getTether });
  const refresh = () => void queryClient.invalidateQueries({ queryKey });
  const overview = query.data;

  const createAuthority = async () => {
    setCreatingAuthority(true);
    try {
      await createTetherAuthority();
      addToast(t('tether.authority.done', {}), 'success');
      refresh();
    } catch (error) {
      addToast(httpErrorToHuman(error), 'error');
    } finally {
      setCreatingAuthority(false);
    }
  };

  const markApplied = async () => {
    if (!applying) {
      return;
    }
    await markTetherApplied(applying.uuid);
    addToast(t('tether.applied.done', {}), 'success');
    setApplying(null);
    refresh();
  };

  const graph = useMemo(() => {
    if (!overview) {
      return { nodes: [] as GraphNode[], edges: [] as GraphEdge[] };
    }
    const byUuid = new Map(overview.nodes.map((node) => [node.uuid, node]));

    const nodes: GraphNode[] = overview.nodes.map((node) => {
      const items: ContextMenuItem[] = [
        {
          type: 'action',
          icon: faFileCode,
          label: t('tether.node.config', {}),
          onClick: () => setBundleFor(node),
          color: 'gray',
        },
      ];
      if (canUpdate) {
        items.unshift(
          {
            type: 'action',
            icon: faPen,
            label: t('tether.node.edit', {}),
            onClick: () => setEditing(node),
            color: 'gray',
          },
          {
            type: 'action',
            icon: faLink,
            label: t('tether.node.linkTo', {}),
            onClick: () => setLinkTarget({ from: node.uuid, to: null }),
            color: 'gray',
          },
        );
        if (node.configured && node.pending_apply) {
          items.push({
            type: 'action',
            icon: faCheck,
            label: t('tether.node.markApplied', {}),
            onClick: () => setApplying(node),
            color: 'gray',
          });
        }
      }
      return {
        key: node.uuid,
        render: (measure) => <TetherNodeCard measureRef={measure} node={node} items={items} />,
      };
    });

    const edges: GraphEdge[] = overview.links.map((link) => {
      const from = byUuid.get(link.from);
      const to = byUuid.get(link.to);
      const applied = Boolean(from && to && !from.pending_apply && !to.pending_apply);
      return {
        key: `${link.from}>${link.to}`,
        from: link.from,
        to: link.to,
        label: edgeLabel(link, t('tether.edge.noForwards', {})),
        applied,
        description: t('tether.link.titleEdit', { from: from?.node_id ?? '', to: to?.node_id ?? '' }),
        onActivate: () => setLinkTarget({ from: link.from, to: link.to }),
      };
    });

    return { nodes, edges };
  }, [overview, canUpdate, t]);

  return (
    <AdminContentContainer
      title={t('tether.title', {})}
      subtitle={t('tether.subtitle', {})}
      contentRight={
        <Group gap='xs'>
          <Button
            variant='default'
            leftSection={<FontAwesomeIcon icon={faArrowLeft} />}
            onClick={() => navigate('/admin/databases-everywhere')}
          >
            {t('admin.backToNodes', {})}
          </Button>
          <Button
            variant='default'
            loading={query.isFetching}
            leftSection={<FontAwesomeIcon icon={faRotate} />}
            onClick={() => void query.refetch()}
          >
            {t('common.refresh', {})}
          </Button>
        </Group>
      }
    >
      {query.isPending ? (
        <Spinner.Centered />
      ) : query.error ? (
        <Alert color='red'>{httpErrorToHuman(query.error)}</Alert>
      ) : overview && overview.nodes.length === 0 ? (
        <Card p='xl'>
          <Stack align='center' gap='xs' py='lg'>
            <Title order={4}>{t('tether.empty.title', {})}</Title>
            <Text size='sm' c='dimmed' ta='center' maw={520}>
              {t('tether.empty.description', {})}
            </Text>
          </Stack>
        </Card>
      ) : overview ? (
        <Stack>
          <Alert color='gray'>{t('tether.notLive', {})}</Alert>

          <Card px='lg' py='md'>
            <Group justify='space-between' wrap='nowrap' gap='md'>
              <Group gap='sm' wrap='nowrap'>
                <FontAwesomeIcon icon={faCertificate} className='text-(--mantine-color-dimmed)' />
                <div>
                  <Text fw={600}>{t('tether.authority.title', {})}</Text>
                  <Text size='xs' c='dimmed'>
                    {overview.authority
                      ? t('tether.authority.created', { date: formatTimestamp(overview.authority.created) })
                      : t('tether.authority.missing', {})}
                  </Text>
                </div>
              </Group>
              {overview.authority ? (
                <Button
                  variant='default'
                  size='xs'
                  leftSection={<FontAwesomeIcon icon={faDownload} />}
                  onClick={() => downloadPem('ca.pem', overview.authority!.cert_pem)}
                >
                  {t('tether.authority.downloadCa', {})}
                </Button>
              ) : (
                canUpdate && (
                  <Button size='xs' loading={creatingAuthority} onClick={() => void createAuthority()}>
                    {t('tether.authority.create', {})}
                  </Button>
                )
              )}
            </Group>
          </Card>

          <NodeLinksCanvas
            nodes={graph.nodes}
            edges={graph.edges}
            hint={graph.edges.length === 0 ? t('tether.canvas.empty', {}) : t('tether.canvas.hint', {})}
            onPan={hideContextMenu}
          />

          <EditTetherNodeModal node={editing} onClose={() => setEditing(null)} onSaved={refresh} />
          {bundleFor && (
            <TetherBundleModal
              key={bundleFor.uuid}
              node={bundleFor}
              hasAuthority={overview.authority !== null}
              canUpdate={canUpdate}
              onClose={() => setBundleFor(null)}
              onIssued={refresh}
            />
          )}
          <LinkModal
            overview={overview}
            target={linkTarget}
            canUpdate={canUpdate}
            onClose={() => setLinkTarget(null)}
            onSaved={refresh}
          />
          <ConfirmationModal
            opened={applying !== null}
            onClose={() => setApplying(null)}
            title={t('tether.applied.title', {})}
            confirm={t('tether.node.markApplied', {})}
            confirmColor='blue'
            onConfirmed={markApplied}
          >
            {t('tether.applied.content', {})}
          </ConfirmationModal>
        </Stack>
      ) : null}
    </AdminContentContainer>
  );
}
