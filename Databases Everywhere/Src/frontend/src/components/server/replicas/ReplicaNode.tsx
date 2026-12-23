import type { Ref } from 'react';
import { faNetworkWired } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import type { ContextMenuItem } from '@/elements/overlays/ContextMenu.tsx';
import CopyOnClick from '@/elements/CopyOnClick.tsx';
import Badge from '@/elements/data-display/Badge.tsx';
import ThemeIcon from '@/elements/data-display/ThemeIcon.tsx';
import Group from '@/elements/layout/Group.tsx';
import Stack from '@/elements/layout/Stack.tsx';
import Text from '@/elements/typography/Text.tsx';
import type { ReplicaMember, ReplicaProxy } from '../../../api/contracts/replicaSchemas.ts';
import { connectionAddress } from '../../../server/databases/databasePresentation.ts';
import translations from '../../../translations.ts';
import CanvasCard from '../../CanvasCard.tsx';
import ProtocolIcon from '../../ProtocolIcon.tsx';

const STATE_COLORS: Record<string, string> = {
  creating: 'blue',
  syncing: 'blue',
  ready: 'green',
  failed: 'red',
  not_running: 'gray',
  unknown: 'gray',
  not_member: 'gray',
};

function CredentialRow({ label, value, copy }: { label: string; value: string; copy?: string | null }) {
  return (
    <Group justify='space-between' wrap='nowrap' gap='xs'>
      <Text size='xs' c='dimmed' className='shrink-0'>
        {label}
      </Text>
      {copy ? (
        <CopyOnClick content={copy}>
          <Badge variant='default' tt='none' className='max-w-[180px] cursor-pointer'>
            <span className='block truncate'>{value}</span>
          </Badge>
        </CopyOnClick>
      ) : (
        <Text size='xs' c='dimmed' className='truncate'>
          {value}
        </Text>
      )}
    </Group>
  );
}

export function ProxyNode({
  measureRef,
  proxy,
  items,
}: {
  measureRef: Ref<HTMLDivElement>;
  proxy: ReplicaProxy;
  items: ContextMenuItem[];
}) {
  const { t } = translations.useTranslations();
  const address = connectionAddress(proxy.host, proxy.port);
  const preview = proxy.backend === 'stub';

  return (
    <CanvasCard
      measureRef={measureRef}
      highlighted
      icon={
        <ThemeIcon size='md' className='shrink-0'>
          <FontAwesomeIcon icon={faNetworkWired} />
        </ThemeIcon>
      }
      title={proxy.name}
      menuLabel={t('replicas.proxy.actions', {})}
      items={items}
    >
      <Group gap={4}>
        <Badge variant='light' size='sm' tt='none'>
          {t('replicas.proxy.caption', {})}
        </Badge>
        {preview ? (
          <Badge color='gray' size='sm'>
            {t('replicas.preview', {})}
          </Badge>
        ) : (
          <Badge color={STATE_COLORS[proxy.state]} size='sm'>
            {t(`replicas.proxy.states.${proxy.state}`, {})}
          </Badge>
        )}
      </Group>
      {!preview && proxy.state === 'ready' && (
        <Stack gap={4}>
          <CredentialRow label={t('replicas.proxy.host', {})} value={address} copy={address} />
          <CredentialRow label={t('replicas.proxy.username', {})} value={proxy.username} copy={proxy.username} />
          <CredentialRow
            label={t('replicas.proxy.password', {})}
            value={proxy.password ? '••••••••••••' : t('replicas.proxy.passwordHidden', {})}
            copy={proxy.password}
          />
        </Stack>
      )}
      <Text size='xs' c='dimmed' className='truncate'>
        {t('replicas.proxy.node', { node: proxy.node_name })}
      </Text>
    </CanvasCard>
  );
}

export function MemberNode({
  measureRef,
  proxy,
  member,
  href,
  items,
}: {
  measureRef: Ref<HTMLDivElement>;
  proxy: ReplicaProxy;
  member: ReplicaMember;
  href?: string;
  items: ContextMenuItem[];
}) {
  const { t } = translations.useTranslations();

  return (
    <CanvasCard
      measureRef={measureRef}
      icon={<ProtocolIcon protocol={proxy.engine} size={24} />}
      title={member.display_name}
      href={href}
      menuLabel={t('replicas.member.actions', {})}
      items={items}
    >
      <Group gap={4}>
        <Badge color={member.role === 'primary' ? undefined : 'teal'} variant='light' size='sm'>
          {member.role === 'primary' ? t('replicas.member.primary', {}) : t('replicas.member.replica', {})}
        </Badge>
        {proxy.backend === 'stub' ? (
          <Badge color='gray' variant='light' size='sm'>
            {t('replicas.plannedMember', {})}
          </Badge>
        ) : (
          <Badge color={STATE_COLORS[member.state]} size='sm'>
            {t(`replicas.member.states.${member.state}`, {})}
          </Badge>
        )}
      </Group>
      {member.state_message && (
        <Text size='xs' c={member.state === 'failed' ? 'red' : 'dimmed'}>
          {member.state_message}
        </Text>
      )}
      <Text size='xs' c='dimmed' className='truncate'>
        {t('replicas.proxy.node', { node: member.node_name })}
      </Text>
    </CanvasCard>
  );
}
