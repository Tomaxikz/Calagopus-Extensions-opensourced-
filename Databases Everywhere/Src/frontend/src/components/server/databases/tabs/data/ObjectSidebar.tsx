import { faPlus, faRotate, faSearch } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import ActionIcon from '@/elements/buttons/ActionIcon.tsx';
import Alert from '@/elements/feedback/Alert.tsx';
import Spinner from '@/elements/feedback/Spinner.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import Divider from '@/elements/layout/Divider.tsx';
import Group from '@/elements/layout/Group.tsx';
import Paper from '@/elements/layout/Paper.tsx';
import ScrollArea from '@/elements/layout/ScrollArea.tsx';
import Stack from '@/elements/layout/Stack.tsx';
import NavLink from '@/elements/navigation/NavLink.tsx';
import ContextMenu, { type ContextMenuItem } from '@/elements/overlays/ContextMenu.tsx';
import Tooltip from '@/elements/overlays/Tooltip.tsx';
import Text from '@/elements/typography/Text.tsx';
import type { DataObject } from '../../../../../types/databases.ts';
import translations from '../../../../../translations.ts';

export function dataObjectKey(object: Pick<DataObject, 'namespace' | 'name'>): string {
  return `${object.namespace ?? ''}\u0000${object.name}`;
}

interface Props {
  objects: DataObject[];
  total: number;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  selectedKey: string | null;
  search: string;
  mode: 'table' | 'collection' | 'key';
  createLabel?: string;
  onSearch: (value: string) => void;
  onSelect: (object: DataObject) => void;
  onCreate: () => void;
  onRefresh: () => void;
  menuItems?: ContextMenuItem[];
}

export default function ObjectSidebar({
  objects,
  total,
  loading,
  refreshing,
  error,
  selectedKey,
  search,
  mode,
  createLabel,
  onSearch,
  onSelect,
  onCreate,
  onRefresh,
  menuItems = [],
}: Props) {
  const { t } = translations.useTranslations();
  const hasActions = menuItems.some((item) => item.type === 'action' && !item.hidden && item.canAccess !== false);
  const title =
    mode === 'collection'
      ? t('server.dataEditor.collections', {})
      : mode === 'key'
        ? t('server.dataEditor.keys', {})
        : t('server.dataEditor.tables', {});
  const searchPlaceholder =
    mode === 'collection'
      ? t('server.dataEditor.searchCollections', {})
      : mode === 'key'
        ? t('server.dataEditor.searchKeys', {})
        : t('server.dataEditor.searchTables', {});
  const emptyText =
    mode === 'collection'
      ? t('server.dataEditor.noCollectionsYet', {})
      : mode === 'key'
        ? t('server.dataEditor.noKeysYet', {})
        : t('server.dataEditor.noTablesYet', {});
  return (
    <Paper withBorder radius='md' className='flex flex-col overflow-hidden'>
      <div className='flex items-center justify-between bg-(--mantine-color-default) px-3 py-2'>
        <Text size='xs' fw={600} c='dimmed' tt='uppercase' style={{ letterSpacing: '0.05em' }}>
          {title}
        </Text>
        <Group gap={4} wrap='nowrap'>
          <Tooltip label={t('common.refresh', {})}>
            <ActionIcon
              variant='subtle'
              color='gray'
              size='sm'
              loading={refreshing}
              onClick={onRefresh}
              aria-label={t('common.refresh', {})}
            >
              <FontAwesomeIcon icon={faRotate} />
            </ActionIcon>
          </Tooltip>
          {createLabel && (
            <Tooltip label={createLabel}>
              <ActionIcon variant='subtle' color='gray' size='sm' onClick={onCreate} aria-label={createLabel}>
                <FontAwesomeIcon icon={faPlus} />
              </ActionIcon>
            </Tooltip>
          )}
        </Group>
      </div>
      <Divider />
      <div className='p-2'>
        <TextInput
          value={search}
          onChange={(event) => onSearch(event.currentTarget.value)}
          placeholder={searchPlaceholder}
          leftSection={<FontAwesomeIcon icon={faSearch} />}
        />
      </div>
      <Divider />
      <ScrollArea className='flex-1' mah='max(20rem, calc(100dvh - 26rem))' type='auto'>
        {error ? (
          <Alert color='red' m='xs'>
            {error}
          </Alert>
        ) : loading ? (
          <Spinner.Centered />
        ) : (
          <Stack gap={0} p='xs'>
            {objects.length === 0 && (
              <Text size='sm' c='dimmed' p='xs'>
                {total === 0 ? emptyText : t('server.dataEditor.noSearchMatches', {})}
              </Text>
            )}
            <ContextMenu items={menuItems} enabled={hasActions}>
              {({ openMenu }) =>
                objects.map((object) => {
                  const key = dataObjectKey(object);
                  return (
                    <div
                      key={key}
                      onContextMenu={(event) => {
                        if (!hasActions) {
                          return;
                        }
                        event.preventDefault();
                        onSelect(object);
                        openMenu(event.clientX, event.clientY);
                      }}
                    >
                      <NavLink
                        label={object.namespace ? `${object.namespace}.${object.name}` : object.name}
                        active={key === selectedKey}
                        onClick={() => onSelect(object)}
                        rightSection={
                          object.kind && ![mode, 'table', 'base table'].includes(object.kind.toLowerCase()) ? (
                            <Text size='xs' c='dimmed'>
                              {object.kind}
                            </Text>
                          ) : undefined
                        }
                        style={{
                          borderRadius: 'max(4px, calc(var(--mantine-radius-md) - var(--mantine-spacing-xs)))',
                        }}
                        styles={{
                          label: {
                            fontSize: 'var(--mantine-font-size-sm)',
                            fontFamily: 'var(--mantine-font-family-monospace)',
                          },
                        }}
                      />
                    </div>
                  );
                })
              }
            </ContextMenu>
          </Stack>
        )}
      </ScrollArea>
    </Paper>
  );
}
