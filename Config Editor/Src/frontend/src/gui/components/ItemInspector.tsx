import { faArrowDown, faArrowUp, faCopy, faPlus, faTrash, faXmark } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { Tabs } from '@mantine/core';
import { useMemo } from 'react';
import ActionIcon from '@/elements/buttons/ActionIcon.tsx';
import Button from '@/elements/buttons/Button.tsx';
import Badge from '@/elements/data-display/Badge.tsx';
import Autocomplete from '@/elements/input/Autocomplete.tsx';
import NumberInput from '@/elements/input/NumberInput.tsx';
import Switch from '@/elements/input/Switch.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import Tooltip from '@/elements/overlays/Tooltip.tsx';
import type { GuiItem, GuiMenu, GuiPluginAdapter } from '../../types/menu.ts';
import { MENU_MATERIALS } from '../../parts/configEditor/menu.ts';
import { useMenuSuggestions } from '../hooks/useMenuSuggestions.ts';
import { COMMON_MATERIALS, materialLabel } from '../materials.ts';
import { DEFAULT_LORE_COLOR, DEFAULT_NAME_COLOR } from '../text.ts';
import { dumpYaml } from '../yaml.ts';
import ActionList from './ActionList.tsx';
import { ItemIcon, ItemTooltip } from './InventoryPreview.tsx';
import TextEditor from './TextEditor.tsx';
import '../gui.css';

export type InspectorTab = 'appearance' | 'clicks' | 'more';

interface ItemInspectorProps {
  item: GuiItem;
  menu: GuiMenu;
  adapter: GuiPluginAdapter;
  tab: InspectorTab;
  onTabChange: (tab: InspectorTab) => void;
  onChange: (patch: Partial<GuiItem>, coalesceKey?: string) => void;
  onDelete: () => void;
  onDuplicate: () => void;
}

function optionalNumber(value: string | number): number | null {
  if (value === '' || value === null) {
    return null;
  }

  const parsed = Number(value);

  return Number.isFinite(parsed) ? parsed : null;
}

export default function ItemInspector({
  item,
  menu,
  adapter,
  tab,
  onTabChange,
  onChange,
  onDelete,
  onDuplicate,
}: ItemInspectorProps) {
  const suggestions = useMenuSuggestions(MENU_MATERIALS, COMMON_MATERIALS);
  const { capabilities } = adapter;

  const extraYaml = useMemo(() => (Object.keys(item.extra).length > 0 ? dumpYaml(item.extra) : ''), [item.extra]);

  const setPrice = (side: 'buy' | 'sell', value: number | string) => {
    const price = { buy: item.price?.buy ?? null, sell: item.price?.sell ?? null };
    price[side] = optionalNumber(value);

    const cleared = price.buy === null && price.sell === null;
    onChange({ price: cleared ? null : price }, side);
  };

  const setLore = (lore: string[], key?: string) => onChange({ lore }, key);

  const moveLore = (index: number, offset: number) => {
    const target = index + offset;
    if (target < 0 || target >= item.lore.length) {
      return;
    }

    const next = item.lore.slice();
    [next[index], next[target]] = [next[target], next[index]];
    setLore(next);
  };

  return (
    <div className='cegui-pad'>
      <div className='cegui-header'>
        <div className='cegui-row' style={{ flexWrap: 'nowrap' }}>
          <div style={{ ['--slot' as string]: '34px', width: 34, height: 34, position: 'relative', flexShrink: 0 }}>
            <span className='cegui-item' style={{ width: '100%', height: '100%', position: 'relative' }}>
              <ItemIcon material={item.material} />
            </span>
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 600 }}>{materialLabel(item.material)}</div>
            <div className='cegui-dim'>
              {item.slots.length === 1 ? `Slot ${item.slots[0]}` : `${item.slots.length} slots`}
            </div>
          </div>
        </div>
        <div className='cegui-row' style={{ flexWrap: 'nowrap' }}>
          <Tooltip label='Duplicate item'>
            <ActionIcon variant='default' onClick={onDuplicate} aria-label='Duplicate item'>
              <FontAwesomeIcon icon={faCopy} />
            </ActionIcon>
          </Tooltip>
          <Tooltip label='Delete item'>
            <ActionIcon variant='default' color='red' onClick={onDelete} aria-label='Delete item'>
              <FontAwesomeIcon icon={faTrash} />
            </ActionIcon>
          </Tooltip>
        </div>
      </div>

      <ItemTooltip item={item} format={menu.textFormat} className='cegui-tip-static' />

      <Tabs value={tab} onChange={(value) => value && onTabChange(value as InspectorTab)}>
        <Tabs.List grow>
          <Tabs.Tab value='appearance'>Appearance</Tabs.Tab>
          <Tabs.Tab value='clicks'>
            Clicks
            {item.actions.length > 0 && (
              <Badge size='xs' variant='light' ml={6}>
                {item.actions.length}
              </Badge>
            )}
          </Tabs.Tab>
          <Tabs.Tab value='more'>More</Tabs.Tab>
        </Tabs.List>

        <Tabs.Panel value='appearance' pt='sm'>
          <div className='cegui-pad' style={{ padding: 0 }}>
            <Autocomplete
              label='Item'
              placeholder='diamond_sword'
              data={suggestions}
              limit={50}
              maxDropdownHeight={280}
              leftSection={
                <span className='cegui-option-icon'>
                  <ItemIcon material={item.material} />
                </span>
              }
              renderOption={({ option }) => (
                <span className='cegui-option'>
                  <span className='cegui-option-icon'>
                    <ItemIcon material={option.value} />
                  </span>
                  <span className='cegui-option-label'>{option.value}</span>
                </span>
              )}
              value={item.material}
              onChange={(material) => onChange({ material: material.trim() }, 'material')}
            />
            <TextEditor
              label='Name'
              placeholder={materialLabel(item.material)}
              value={item.name}
              format={menu.textFormat}
              defaultColor={DEFAULT_NAME_COLOR}
              compact
              onChange={(name) => onChange({ name }, 'name')}
            />

            <span className='cegui-section-label'>Lore</span>
            {item.lore.map((line, index) => (
              <div key={`lore-${index}`} className='cegui-lore-row'>
                <TextEditor
                  value={line}
                  placeholder='Empty line'
                  format={menu.textFormat}
                  defaultColor={DEFAULT_LORE_COLOR}
                  compact
                  onChange={(next) => {
                    const lore = item.lore.map((entry, i) => (i === index ? next : entry));
                    setLore(lore, `lore-${index}`);
                  }}
                />
                <div className='cegui-lore-tools'>
                  <ActionIcon
                    variant='subtle'
                    size='sm'
                    disabled={index === 0}
                    onClick={() => moveLore(index, -1)}
                    aria-label='Move up'
                  >
                    <FontAwesomeIcon icon={faArrowUp} />
                  </ActionIcon>
                  <ActionIcon
                    variant='subtle'
                    size='sm'
                    disabled={index === item.lore.length - 1}
                    onClick={() => moveLore(index, 1)}
                    aria-label='Move down'
                  >
                    <FontAwesomeIcon icon={faArrowDown} />
                  </ActionIcon>
                  <ActionIcon
                    variant='subtle'
                    size='sm'
                    color='red'
                    onClick={() => setLore(item.lore.filter((_, i) => i !== index))}
                    aria-label='Remove line'
                  >
                    <FontAwesomeIcon icon={faTrash} />
                  </ActionIcon>
                </div>
              </div>
            ))}
            <Button size='compact-sm' variant='light' onClick={() => setLore([...item.lore, ''])}>
              <FontAwesomeIcon icon={faPlus} />
              &nbsp;Add lore line
            </Button>

            <NumberInput
              label='Amount'
              min={1}
              max={99}
              allowDecimal={false}
              value={item.amount}
              onChange={(value) => onChange({ amount: Math.max(1, Math.min(99, Number(value) || 1)) }, 'amount')}
            />
            <Switch
              label='Enchantment glint'
              checked={item.glow}
              onChange={(event) => onChange({ glow: event.currentTarget.checked })}
            />
          </div>
        </Tabs.Panel>

        <Tabs.Panel value='clicks' pt='sm'>
          <div className='cegui-pad' style={{ padding: 0 }}>
            <span className='cegui-dim'>What happens when a player clicks this item, from top to bottom.</span>
            <ActionList
              actions={item.actions}
              clickTypes={capabilities.clickTypes}
              onChange={(actions, key) => onChange({ actions }, key)}
            />
            {capabilities.prices && (
              <div className='cegui-row'>
                <NumberInput
                  className='cegui-grow'
                  label='Buy price'
                  placeholder='Not for sale'
                  min={0}
                  value={item.price?.buy ?? ''}
                  onChange={(value) => setPrice('buy', value)}
                />
                <NumberInput
                  className='cegui-grow'
                  label='Sell price'
                  placeholder='Can’t be sold'
                  min={0}
                  value={item.price?.sell ?? ''}
                  onChange={(value) => setPrice('sell', value)}
                />
              </div>
            )}
          </div>
        </Tabs.Panel>

        <Tabs.Panel value='more' pt='sm'>
          <div className='cegui-pad' style={{ padding: 0 }}>
            <div>
              <span className='cegui-section-label'>Slots</span>
              <div className='cegui-chip-row'>
                {item.slots.map((slot) => (
                  <Badge
                    key={slot}
                    variant='light'
                    rightSection={
                      item.slots.length > 1 ? (
                        <ActionIcon
                          size='xs'
                          variant='transparent'
                          aria-label={`Remove slot ${slot}`}
                          onClick={() => onChange({ slots: item.slots.filter((entry) => entry !== slot) })}
                        >
                          <FontAwesomeIcon icon={faXmark} />
                        </ActionIcon>
                      ) : undefined
                    }
                  >
                    {slot}
                  </Badge>
                ))}
              </div>
              {capabilities.multiSlot && (
                <span className='cegui-dim cegui-hint'>
                  Shift-click slots in the preview to show this item in more than one place.
                </span>
              )}
            </div>
            <NumberInput
              label='Custom model data'
              placeholder='None'
              allowDecimal={false}
              value={item.customModelData ?? ''}
              onChange={(value) => onChange({ customModelData: optionalNumber(value) }, 'cmd')}
            />
            {capabilities.viewPermission && (
              <TextInput
                label='Permission to see this item'
                placeholder='Everyone can see it'
                value={item.viewPermission ?? ''}
                onChange={(event) => onChange({ viewPermission: event.currentTarget.value || null }, 'view-perm')}
              />
            )}
            {capabilities.priority && (
              <NumberInput
                label='Priority'
                description='When items share a slot, the lowest number is shown.'
                placeholder='None'
                allowDecimal={false}
                value={item.priority ?? ''}
                onChange={(value) => onChange({ priority: optionalNumber(value) }, 'priority')}
              />
            )}
            <TextInput label='Key in the file' value={item.id} readOnly />
            {extraYaml !== '' && (
              <div>
                <span className='cegui-section-label'>Other settings</span>
                <span className='cegui-dim cegui-hint'> These are kept as they are. Edit them in Text.</span>
                <pre className='cegui-yaml'>{extraYaml}</pre>
              </div>
            )}
          </div>
        </Tabs.Panel>
      </Tabs>
    </div>
  );
}
