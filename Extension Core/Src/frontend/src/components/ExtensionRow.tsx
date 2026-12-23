import { faArrowUpRightFromSquare } from '@fortawesome/free-solid-svg-icons';
import { Anchor, Badge, Skeleton } from '@mantine/core';
import { Link } from 'react-router';
import Icon from '@/elements/data-display/Icon.tsx';
import type { InventoryItem } from '../managerInventory.ts';

interface ExtensionRowProps {
  item: InventoryItem;
  canManage: boolean;
  failure?: string;
}

function stateColor(state: InventoryItem['state']) {
  if (state === 'Ready') {
    return 'green';
  }
  if (state === 'Startup failed' || state === 'Not installed') {
    return 'red';
  }

  return 'yellow';
}

export function ExtensionRow({ item, canManage, failure }: ExtensionRowProps) {
  const { name, extension, pending, state, update } = item;

  return (
    <div
      className='flex h-11 items-center gap-3 border-t border-(--mantine-color-default-border)'
      title={state === 'Startup failed' ? failure : undefined}
    >
      <span className='min-w-0 flex-1 truncate text-sm font-semibold'>{name}</span>
      {update && (
        <Anchor size='xs' href={update.url} target='_blank' rel='noreferrer' title={update.changelog}>
          {update.version} available <Icon icon={faArrowUpRightFromSquare} />
        </Anchor>
      )}
      {state && state !== 'Ready' && canManage && (
        <Anchor size='xs' component={Link} to='/admin/extensions'>
          Manage
        </Anchor>
      )}
      <span className='w-28 shrink-0 text-right text-xs text-(--mantine-color-dimmed)'>
        {state ? (
          <>
            {extension?.version ?? 'Not installed'}
            {pending && ' → ' + pending.version}
          </>
        ) : (
          <Skeleton height={10} width={48} className='ml-auto' />
        )}
      </span>
      <span className='flex w-48 shrink-0 justify-end'>
        {state ? (
          <Badge variant='outline' color={stateColor(state)}>
            {state}
          </Badge>
        ) : (
          <Skeleton height={18} width={64} />
        )}
      </span>
    </div>
  );
}
