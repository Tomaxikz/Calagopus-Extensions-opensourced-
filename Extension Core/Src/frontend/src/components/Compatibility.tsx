import { faArrowRightLong, faChevronDown, faLink, faPlug } from '@fortawesome/free-solid-svg-icons';
import { useReducedMotion } from '@mantine/hooks';
import { useId, useState, useSyncExternalStore } from 'react';
import UnstyledButton from '@/elements/buttons/UnstyledButton.tsx';
import Badge from '@/elements/data-display/Badge.tsx';
import Card from '@/elements/data-display/Card.tsx';
import Icon from '@/elements/data-display/Icon.tsx';
import ThemeIcon from '@/elements/data-display/ThemeIcon.tsx';
import Collapse from '@/elements/layout/Collapse.tsx';
import Group from '@/elements/layout/Group.tsx';
import Stack from '@/elements/layout/Stack.tsx';
import Code from '@/elements/typography/Code.tsx';
import Text from '@/elements/typography/Text.tsx';
import Title from '@/elements/typography/Title.tsx';
import type { PartRegistry } from '../partRegistry.ts';
import type { Registration } from '../sdk/contract.ts';
import { groupHooks, type Hook, type HookGroup, type Contribution } from '../compatibility.ts';

function HookGroups({ groups }: { groups: HookGroup[] }) {
  return groups.map((group) => (
    <section
      key={group.id}
      className='grid gap-x-4 border-t border-[var(--mantine-color-default-border)] px-4 py-1.5 md:grid-cols-[11rem_minmax(0,1fr)]'
    >
      <Group gap='xs' wrap='nowrap' align='baseline' className='min-w-0 py-1'>
        <Icon icon={group.icon ?? faPlug} aria-hidden />
        <Title order={5} size='sm' className='min-w-0 break-words'>
          {group.name}
        </Title>
      </Group>
      <ul className='m-0 min-w-0 list-none p-0'>
        {group.hooks.map((hook) => (
          <HookRow key={hook.key} hook={hook} />
        ))}
      </ul>
    </section>
  ));
}

function ProviderLine({ provider }: { provider: Contribution }) {
  const { id, label, name, recipients, usedLocally } = provider;

  return (
    <span className='mt-1 flex flex-wrap items-center gap-x-2 gap-y-1'>
      <Badge size='sm' variant='light' color='teal' tt='none'>
        {name}
      </Badge>
      {label !== id && label !== name && (
        <Text span size='xs'>
          {label}
        </Text>
      )}
      {recipients.length > 0 && (
        <>
          <Icon icon={faArrowRightLong} aria-hidden className='text-xs opacity-60' />
          <span className='sr-only'>Used by</span>
          {recipients.map((recipient) => (
            <Badge key={recipient.id} size='sm' variant='light' color='blue' tt='none'>
              {recipient.name}
            </Badge>
          ))}
        </>
      )}
      {usedLocally && (
        <Text span size='xs' c='dimmed'>
          Used within {name}
        </Text>
      )}
    </span>
  );
}

function availability({ providers, users }: Hook) {
  const extensions = providers.length ? providers : users;
  const names = new Set(extensions.map((extension) => extension.name));

  return (providers.length ? 'Offered by ' : 'Open in ') + [...names].join(', ');
}

function HookRow({ hook }: { hook: Hook }) {
  const { key, title, providers } = hook;

  return (
    <li>
      <details className='group/row'>
        <summary className='flex cursor-pointer list-none items-center gap-2 rounded px-2 py-2 text-sm hover:bg-[var(--mantine-color-default-hover)] [&::-webkit-details-marker]:hidden'>
          {hook.active ? (
            <span className='min-w-0 flex-1'>
              <Text span size='sm' fw={600}>
                {title}
              </Text>
              {providers.map((provider) => (
                <ProviderLine key={provider.id} provider={provider} />
              ))}
            </span>
          ) : (
            <span className='flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3'>
              <span className='break-words font-medium'>{title}</span>
              <Text span size='xs' c='dimmed' className='break-words'>
                {availability(hook)}
              </Text>
            </span>
          )}
          <Icon
            icon={faChevronDown}
            aria-hidden
            className='shrink-0 text-[10px] opacity-60 transition-transform group-open/row:rotate-180 motion-reduce:transition-none'
          />
        </summary>
        <div className='mx-1 mb-2 border-l border-[var(--mantine-color-default-border)] pl-3'>
          <Code className='break-all'>{key}</Code>
          {providers.map(({ id, label }) => (
            <Text key={id} size='xs' className='break-words'>
              {label !== id && `${label} · `}
              {id}
            </Text>
          ))}
        </div>
      </details>
    </li>
  );
}

export function Compatibility({ entries, parts }: { entries: Registration[]; parts: PartRegistry }) {
  const [expanded, setExpanded] = useState(false);
  const hooksId = useId();
  const reducedMotion = useReducedMotion();

  useSyncExternalStore(parts.subscribe, parts.currentVersion);

  const hooks = parts.describe();
  if (hooks.length === 0) {
    return (
      <Card p='lg'>
        <Text c='dimmed'>No extension hooks have been registered.</Text>
      </Card>
    );
  }

  const { connected, available, availableCount } = groupHooks(hooks, entries);

  return (
    <Stack gap='xs' w='100%'>
      <Card p={0}>
        <Group gap='xs' px='md' py='xs'>
          <ThemeIcon size='sm' variant='light' color='teal' radius='md'>
            <Icon icon={faLink} aria-hidden />
          </ThemeIcon>
          <Title order={4} size='sm'>
            Active integrations
          </Title>
        </Group>
        {connected.length === 0 && (
          <Text px='lg' pb='md' c='dimmed'>
            No extensions are connected yet.
          </Text>
        )}
        <HookGroups groups={connected} />
      </Card>

      {availableCount > 0 && (
        <Card p={0}>
          <UnstyledButton
            w='100%'
            type='button'
            aria-expanded={expanded}
            aria-controls={hooksId}
            onClick={() => setExpanded((open) => !open)}
            className='group flex w-full cursor-pointer items-center gap-2 px-4 py-2 text-left focus-visible:outline-offset-[-3px]'
          >
            <ThemeIcon size='sm' variant='light' color='gray' radius='md'>
              <Icon icon={faPlug} aria-hidden />
            </ThemeIcon>
            <Text span size='sm' fw={600}>
              Available hooks ({availableCount})
            </Text>
            <Icon
              icon={faChevronDown}
              aria-hidden
              className='ml-auto shrink-0 transition-transform duration-200 group-aria-expanded:rotate-180 motion-reduce:transition-none'
            />
          </UnstyledButton>
          <Collapse id={hooksId} expanded={expanded} transitionDuration={reducedMotion ? 0 : 200}>
            <HookGroups groups={available} />
          </Collapse>
        </Card>
      )}
    </Stack>
  );
}
