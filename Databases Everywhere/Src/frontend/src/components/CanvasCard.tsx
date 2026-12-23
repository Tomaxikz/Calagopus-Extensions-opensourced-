import type { ReactNode, Ref } from 'react';
import { faArrowUpRightFromSquare, faEllipsis } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { NavLink } from 'react-router';
import ActionIcon from '@/elements/buttons/ActionIcon.tsx';
import Card from '@/elements/data-display/Card.tsx';
import Group from '@/elements/layout/Group.tsx';
import Stack from '@/elements/layout/Stack.tsx';
import ContextMenu, { type ContextMenuItem } from '@/elements/overlays/ContextMenu.tsx';
import Text from '@/elements/typography/Text.tsx';

/** A card on a pan-and-zoom canvas: icon, title or link, and a menu from "..." or a right click. */
export default function CanvasCard({
  measureRef,
  icon,
  title,
  href,
  highlighted = false,
  menuLabel,
  items,
  children,
}: {
  measureRef: Ref<HTMLDivElement>;
  icon: ReactNode;
  title: string;
  href?: string;
  highlighted?: boolean;
  menuLabel: string;
  items: ContextMenuItem[];
  children: ReactNode;
}) {
  return (
    <ContextMenu items={items}>
      {({ items: resolved, openMenu }) => (
        <div ref={measureRef}>
          <Card
            withBorder
            className={highlighted ? 'border-(--mantine-primary-color-filled)!' : undefined}
            onContextMenu={(event) => {
              event.preventDefault();
              event.stopPropagation();
              openMenu(event.clientX, event.clientY);
            }}
          >
            <Stack gap='xs'>
              <Group justify='space-between' align='center' wrap='nowrap' gap='xs'>
                <Group gap='xs' align='center' wrap='nowrap' className='min-w-0 flex-1'>
                  {icon}
                  {href ? (
                    <NavLink to={href} className='min-w-0 truncate font-medium hover:underline'>
                      {title}
                      <FontAwesomeIcon icon={faArrowUpRightFromSquare} className='ml-1.5 opacity-60' size='xs' />
                    </NavLink>
                  ) : (
                    <Text fw={500} className='min-w-0 truncate'>
                      {title}
                    </Text>
                  )}
                </Group>

                {resolved.some((item) => item.type === 'action' && !item.hidden && item.canAccess !== false) && (
                  <ActionIcon
                    size='sm'
                    variant='subtle'
                    color='gray'
                    aria-label={menuLabel}
                    onClick={(event) => {
                      event.stopPropagation();
                      openMenu(event.clientX, event.clientY);
                    }}
                  >
                    <FontAwesomeIcon icon={faEllipsis} />
                  </ActionIcon>
                )}
              </Group>
              {children}
            </Stack>
          </Card>
        </div>
      )}
    </ContextMenu>
  );
}
