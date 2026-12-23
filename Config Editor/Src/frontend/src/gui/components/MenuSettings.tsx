import { faPlus, faTrash } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import ActionIcon from '@/elements/buttons/ActionIcon.tsx';
import Button from '@/elements/buttons/Button.tsx';
import NumberInput from '@/elements/input/NumberInput.tsx';
import Select from '@/elements/input/Select.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import type { GuiInventoryType, GuiMenu, GuiPluginAdapter } from '../../types/menu.ts';
import { clampRows } from '../model.ts';
import TextEditor from './TextEditor.tsx';
import '../gui.css';

interface MenuSettingsProps {
  menu: GuiMenu;
  adapter: GuiPluginAdapter;
  onChange: (change: Partial<GuiMenu>, coalesceKey?: string) => void;
}

const TYPES: { value: GuiInventoryType; label: string }[] = [
  { value: 'chest', label: 'Chest' },
  { value: 'hopper', label: 'Hopper (5)' },
  { value: 'dispenser', label: 'Dispenser (9)' },
  { value: 'dropper', label: 'Dropper (9)' },
];

export default function MenuSettings({ menu, adapter, onChange }: MenuSettingsProps) {
  const { capabilities } = adapter;

  return (
    <div className='cegui-pad'>
      <TextEditor
        label='Title'
        value={menu.title}
        format={menu.textFormat}
        defaultColor='#404040'
        onChange={(title) => onChange({ title }, 'menu-title')}
      />
      <div className='cegui-row'>
        <Select
          className='cegui-grow'
          label='Inventory type'
          data={TYPES}
          value={menu.inventoryType}
          onChange={(value) => value && onChange({ inventoryType: value as GuiInventoryType })}
        />
        <NumberInput
          className='cegui-grow'
          label='Rows'
          min={1}
          max={6}
          disabled={menu.inventoryType !== 'chest'}
          value={menu.rows}
          onChange={(value) => onChange({ rows: clampRows(Number(value) || 1) }, 'menu-rows')}
        />
      </div>
      {capabilities.openCommands && (
        <div className='cegui-pad' style={{ padding: 0 }}>
          <span className='cegui-dim'>Open commands</span>
          {menu.openCommands.map((command, index) => (
            <div key={`open-${index}`} className='cegui-row' style={{ flexWrap: 'nowrap' }}>
              <TextInput
                className='cegui-grow'
                size='xs'
                value={command}
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  const openCommands = menu.openCommands.map((entry, i) => (i === index ? value : entry));
                  onChange({ openCommands }, `open-${index}`);
                }}
              />
              <ActionIcon
                variant='subtle'
                color='red'
                size='sm'
                aria-label='Remove command'
                onClick={() => onChange({ openCommands: menu.openCommands.filter((_, i) => i !== index) })}
              >
                <FontAwesomeIcon icon={faTrash} />
              </ActionIcon>
            </div>
          ))}
          <Button
            size='compact-sm'
            variant='light'
            onClick={() => onChange({ openCommands: [...menu.openCommands, ''] })}
          >
            <FontAwesomeIcon icon={faPlus} />
            &nbsp;Add command
          </Button>
        </div>
      )}
      <TextInput
        label='Open permission'
        placeholder='none'
        value={menu.openPermission ?? ''}
        onChange={(event) => onChange({ openPermission: event.currentTarget.value || null }, 'menu-perm')}
      />
      {capabilities.updateInterval && (
        <NumberInput
          label='Update interval (ticks)'
          min={0}
          allowDecimal={false}
          value={menu.updateInterval ?? ''}
          onChange={(value) =>
            onChange({ updateInterval: value === '' || value === null ? null : Number(value) }, 'menu-interval')
          }
        />
      )}
    </div>
  );
}
