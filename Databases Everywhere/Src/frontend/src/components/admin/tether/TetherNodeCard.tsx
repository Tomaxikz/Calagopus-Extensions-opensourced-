import type { Ref } from 'react';
import { faServer } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import type { ContextMenuItem } from '@/elements/overlays/ContextMenu.tsx';
import Badge from '@/elements/data-display/Badge.tsx';
import ThemeIcon from '@/elements/data-display/ThemeIcon.tsx';
import Group from '@/elements/layout/Group.tsx';
import Stack from '@/elements/layout/Stack.tsx';
import Text from '@/elements/typography/Text.tsx';
import type { TetherNode } from '../../../api/contracts/tetherSchemas.ts';
import translations from '../../../translations.ts';
import CanvasCard from '../../CanvasCard.tsx';

function Row({ label, value, muted = false }: { label: string; value: string; muted?: boolean }) {
  return (
    <Group justify='space-between' wrap='nowrap' gap='xs'>
      <Text size='xs' c='dimmed' className='shrink-0'>
        {label}
      </Text>
      <Text size='xs' ff='monospace' c={muted ? 'dimmed' : undefined} className='truncate'>
        {value}
      </Text>
    </Group>
  );
}

export default function TetherNodeCard({
  measureRef,
  node,
  items,
}: {
  measureRef: Ref<HTMLDivElement>;
  node: TetherNode;
  items: ContextMenuItem[];
}) {
  const { t } = translations.useTranslations();

  return (
    <CanvasCard
      measureRef={measureRef}
      icon={
        <ThemeIcon size='md' color='gray' className='shrink-0'>
          <FontAwesomeIcon icon={faServer} />
        </ThemeIcon>
      }
      title={node.name}
      menuLabel={t('tether.node.actions', {})}
      items={items}
    >
      <Group gap={4}>
        <Badge variant='default' tt='none'>
          {node.node_id}
        </Badge>
        {!node.configured ? (
          <Badge color='gray' variant='light' size='sm'>
            {t('tether.node.notConfigured', {})}
          </Badge>
        ) : node.pending_apply ? (
          <Badge color='yellow' size='sm'>
            {t('tether.node.pending', {})}
          </Badge>
        ) : (
          <Badge color='green' size='sm'>
            {t('tether.node.applied', {})}
          </Badge>
        )}
        {node.live && (
          <Badge color='blue' variant='light' size='sm'>
            {t('tether.node.live', {})}
          </Badge>
        )}
      </Group>
      <Stack gap={4}>
        <Row
          label={t('tether.node.address', {})}
          value={node.address || t('tether.node.noAddress', {})}
          muted={!node.address}
        />
        <Row label={t('tether.node.bind', {})} value={node.bind} />
      </Stack>
      <Text size='xs' c='dimmed'>
        {node.bundle_issued_at
          ? t('tether.bundle.lastIssued', { date: new Date(node.bundle_issued_at).toLocaleString() })
          : t('tether.bundle.neverIssued', {})}
      </Text>
    </CanvasCard>
  );
}
