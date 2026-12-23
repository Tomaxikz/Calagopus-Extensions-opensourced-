import { faArrowDown, faArrowUp, faPlus, faTrash } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import ActionIcon from '@/elements/buttons/ActionIcon.tsx';
import Button from '@/elements/buttons/Button.tsx';
import Select from '@/elements/input/Select.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import type { GuiAction, GuiActionKind, GuiClickType } from '../../types/menu.ts';
import { ACTION_KINDS, CLICK_TYPES, defaultAction } from '../model.ts';
import '../gui.css';

interface ActionListProps {
  actions: GuiAction[];
  onChange: (actions: GuiAction[], coalesceKey?: string) => void;
  clickTypes: boolean;
}

const KIND_LABELS: Record<GuiActionKind, string> = {
  command: 'Player command',
  console: 'Console command',
  message: 'Message',
  open: 'Open menu',
  close: 'Close menu',
  sound: 'Sound',
  buy: 'Buy',
  sell: 'Sell',
  raw: 'Raw',
};

const VALUE_PLACEHOLDERS: Record<GuiActionKind, string> = {
  command: 'Command the player runs, without the slash',
  console: 'Command the console runs, e.g. give %player_name% diamond 1',
  message: 'Message sent to the player',
  open: 'Name of the menu to open',
  close: '',
  sound: 'Sound name, e.g. ENTITY_PLAYER_LEVELUP',
  buy: 'Price',
  sell: 'Price',
  raw: 'Line written to the file as it is',
};

const CLICK_LABELS: Record<GuiClickType, string> = {
  any: 'Any click',
  left: 'Left click',
  right: 'Right click',
  shift_left: 'Shift + left',
  shift_right: 'Shift + right',
  middle: 'Middle click',
};

export default function ActionList({ actions, onChange, clickTypes }: ActionListProps) {
  const patch = (index: number, change: Partial<GuiAction>, key?: string) => {
    const next = actions.map((action, i) => (i === index ? { ...action, ...change } : action));
    onChange(next, key);
  };

  const move = (index: number, offset: number) => {
    const target = index + offset;
    if (target < 0 || target >= actions.length) {
      return;
    }

    const next = actions.slice();
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  };

  return (
    <div className='cegui-pad' style={{ padding: 0 }}>
      {actions.length === 0 && <span className='cegui-dim'>Clicking this item does nothing yet.</span>}
      {actions.map((action, index) => (
        <div key={`action-${index}`} className='cegui-action'>
          <div className='cegui-row'>
            <Select
              size='xs'
              className='cegui-grow'
              data={ACTION_KINDS.map((kind) => ({ value: kind, label: KIND_LABELS[kind] }))}
              value={action.kind}
              onChange={(value) => value && patch(index, { kind: value as GuiActionKind })}
            />
            {clickTypes && (
              <Select
                size='xs'
                className='cegui-grow'
                data={CLICK_TYPES.map((click) => ({ value: click, label: CLICK_LABELS[click] }))}
                value={action.click}
                onChange={(value) => value && patch(index, { click: value as GuiClickType })}
              />
            )}
            <ActionIcon
              variant='subtle'
              size='sm'
              onClick={() => move(index, -1)}
              disabled={index === 0}
              aria-label='Move up'
            >
              <FontAwesomeIcon icon={faArrowUp} />
            </ActionIcon>
            <ActionIcon
              variant='subtle'
              size='sm'
              onClick={() => move(index, 1)}
              disabled={index === actions.length - 1}
              aria-label='Move down'
            >
              <FontAwesomeIcon icon={faArrowDown} />
            </ActionIcon>
            <ActionIcon
              variant='subtle'
              size='sm'
              color='red'
              onClick={() => onChange(actions.filter((_, i) => i !== index))}
              aria-label='Remove action'
            >
              <FontAwesomeIcon icon={faTrash} />
            </ActionIcon>
          </div>
          {action.kind !== 'close' && (
            <TextInput
              size='xs'
              value={action.value}
              placeholder={VALUE_PLACEHOLDERS[action.kind]}
              onChange={(event) => patch(index, { value: event.currentTarget.value }, `action-${index}`)}
            />
          )}
        </div>
      ))}
      <Button size='compact-sm' variant='light' onClick={() => onChange([...actions, defaultAction()])}>
        <FontAwesomeIcon icon={faPlus} />
        &nbsp;Add action
      </Button>
    </div>
  );
}
