import { faChevronDown, type IconDefinition } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { Autocomplete, ColorPicker, type ComboboxItem, type OptionsFilter } from '@mantine/core';
import classNames from 'classnames';
import { type MouseEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import ActionIcon from '@/elements/buttons/ActionIcon.tsx';
import Button from '@/elements/buttons/Button.tsx';
import Popover from '@/elements/overlays/Popover.tsx';
import Tooltip from '@/elements/overlays/Tooltip.tsx';
import Text from '@/elements/typography/Text.tsx';
import { rememberColor, useRecentColors } from '../../../shared/hooks/useRecentColors.ts';
import { useExtTranslations } from '../../../translations.ts';

export const FONTS = [
  'Aptos',
  'Arial',
  'Calibri',
  'Cambria',
  'Candara',
  'Comic Sans MS',
  'Consolas',
  'Courier New',
  'Georgia',
  'Liberation Mono',
  'Liberation Sans',
  'Liberation Serif',
  'Segoe UI',
  'Tahoma',
  'Times New Roman',
  'Trebuchet MS',
  'Verdana',
];

export const FONT_SIZES = [8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 22, 24, 26, 28, 36, 48, 72];

const PALETTE = [
  '#000000',
  '#434343',
  '#666666',
  '#999999',
  '#b7b7b7',
  '#cccccc',
  '#d9d9d9',
  '#efefef',
  '#f3f3f3',
  '#ffffff',
  '#980000',
  '#ff0000',
  '#ff9900',
  '#ffff00',
  '#00ff00',
  '#00ffff',
  '#4a86e8',
  '#0000ff',
  '#9900ff',
  '#ff00ff',
  '#e6b8af',
  '#f4cccc',
  '#fce5cd',
  '#fff2cc',
  '#d9ead3',
  '#d0e0e3',
  '#c9daf8',
  '#cfe2f3',
  '#d9d2e9',
  '#ead1dc',
  '#dd7e6b',
  '#ea9999',
  '#f9cb9c',
  '#ffe599',
  '#b6d7a8',
  '#a2c4c9',
  '#a4c2f4',
  '#9fc5e8',
  '#b4a7d6',
  '#d5a6bd',
  '#a61c00',
  '#cc0000',
  '#e69138',
  '#f1c232',
  '#6aa84f',
  '#45818e',
  '#3c78d8',
  '#3d85c6',
  '#674ea7',
  '#a64d79',
  '#5b0f00',
  '#660000',
  '#783f04',
  '#7f6000',
  '#274e13',
  '#0c343d',
  '#1c4587',
  '#073763',
  '#20124d',
  '#4c1130',
];

const HEX = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;

function normalizeHex(value: string) {
  const match = HEX.exec(value.trim());
  if (!match) {
    return null;
  }

  const digits = match[1].length === 3 ? [...match[1]].map((digit) => digit + digit).join('') : match[1];
  return `#${digits.toLowerCase()}`;
}

export const keepSelection = (event: MouseEvent) => event.preventDefault();

interface ToolButtonProps {
  label: string;
  icon?: IconDefinition;
  active?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  children?: ReactNode;
}

export function ToolButton({ label, icon, active, disabled, onClick, children }: ToolButtonProps) {
  return (
    <Tooltip label={label}>
      <ActionIcon
        variant={active ? 'light' : 'subtle'}
        color={active ? undefined : 'gray'}
        size='md'
        disabled={disabled}
        aria-pressed={active}
        onMouseDown={keepSelection}
        onClick={onClick}
      >
        {children ?? (icon && <FontAwesomeIcon icon={icon} />)}
      </ActionIcon>
    </Tooltip>
  );
}

export function ToolGroup({ children }: { children: ReactNode }) {
  return <div className='ft-format-group'>{children}</div>;
}

interface ColorButtonProps {
  label: string;
  icon: IconDefinition;
  value?: string;
  noneLabel: string;
  disabled?: boolean;
  withinPortal?: boolean;
  onChange: (color: string) => void;
}

export function ColorButton({
  label,
  icon,
  value,
  noneLabel,
  disabled,
  withinPortal = true,
  onChange,
}: ColorButtonProps) {
  const { t } = useExtTranslations();
  const recent = useRecentColors();
  const [opened, setOpened] = useState(false);
  const [custom, setCustom] = useState('#000000');
  const [hex, setHex] = useState('#000000');

  useEffect(() => {
    if (!opened) {
      return;
    }

    const start = normalizeHex(value ?? '') ?? '#000000';
    setCustom(start);
    setHex(start);
  }, [opened, value]);

  const choose = (color: string) => {
    if (color) {
      rememberColor(color);
    }
    onChange(color);
    setOpened(false);
  };

  const swatch = (color: string) => (
    <button
      key={color}
      type='button'
      className={classNames('ft-format-swatch', normalizeHex(value ?? '') === color && 'ft-format-swatch-active')}
      style={{ background: color }}
      title={color}
      aria-label={color}
      onMouseDown={keepSelection}
      onClick={() => choose(color)}
    />
  );

  return (
    <Popover
      opened={opened}
      onChange={setOpened}
      position='bottom-start'
      shadow='md'
      width={252}
      trapFocus={false}
      returnFocus={false}
      withinPortal={withinPortal}
    >
      <Popover.Target>
        <Tooltip label={label} disabled={opened}>
          <ActionIcon
            variant={opened ? 'light' : 'subtle'}
            color={opened ? undefined : 'gray'}
            size='md'
            className='ft-format-color'
            disabled={disabled}
            onMouseDown={keepSelection}
            onClick={() => setOpened((current) => !current)}
          >
            <FontAwesomeIcon icon={icon} />
            <span
              className={classNames('ft-format-color-bar', !value && 'ft-format-color-bar-empty')}
              style={value ? { background: value } : undefined}
            />
          </ActionIcon>
        </Tooltip>
      </Popover.Target>
      <Popover.Dropdown className='ft-format-palette'>
        <Button size='compact-xs' variant='default' fullWidth onClick={() => choose('')}>
          {noneLabel}
        </Button>
        {recent.length > 0 && (
          <>
            <Text size='xs' c='dimmed'>
              {t('documents.format.recent', {})}
            </Text>
            <div className='ft-format-swatches'>{recent.map(swatch)}</div>
          </>
        )}
        <div className='ft-format-swatches'>{PALETTE.map(swatch)}</div>
        <Text size='xs' c='dimmed'>
          {t('documents.format.custom', {})}
        </Text>
        <ColorPicker
          size='sm'
          format='hex'
          fullWidth
          value={custom}
          onChange={(color) => {
            setCustom(color);
            setHex(color);
          }}
        />
        <div className='ft-format-hex'>
          <span className='ft-format-hex-preview' style={{ background: custom }} />
          <input
            className='ft-format-hex-input'
            value={hex}
            spellCheck={false}
            aria-label={t('documents.format.hex', {})}
            onChange={(event) => {
              setHex(event.currentTarget.value);
              const color = normalizeHex(event.currentTarget.value);
              if (color) {
                setCustom(color);
              }
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                const color = normalizeHex(hex);
                if (color) {
                  choose(color);
                }
              }
            }}
          />
          <Button size='compact-xs' onClick={() => choose(custom)}>
            {t('documents.format.apply', {})}
          </Button>
        </div>
      </Popover.Dropdown>
    </Popover>
  );
}

interface ComboFieldProps {
  label: string;
  value: string;
  options: string[];
  width: number;
  disabled?: boolean;
  onCommit: (value: string) => boolean | undefined;
  onDone?: () => void;
}

export function ComboField({ label, value, options, width, disabled, onCommit, onDone }: ComboFieldProps) {
  const [text, setText] = useState(value);
  const [typing, setTyping] = useState(false);
  const picked = useRef(false);

  useEffect(() => {
    if (!typing) {
      setText(value);
    }
  }, [value, typing]);

  const filter: OptionsFilter = ({ options: items, search }) => {
    if (!typing || !search.trim()) {
      return items;
    }

    const needle = search.trim().toLowerCase();
    return items.filter((item) => 'label' in item && (item as ComboboxItem).label.toLowerCase().includes(needle));
  };

  const commit = (next: string) => {
    setTyping(false);
    const trimmed = next.trim();
    if (!trimmed || trimmed === value || onCommit(trimmed) === false) {
      setText(value);
    } else {
      setText(trimmed);
    }
    setTimeout(() => onDone?.(), 0);
  };

  return (
    <Tooltip label={label}>
      <Autocomplete
        size='xs'
        className='ft-format-combo'
        style={{ width }}
        aria-label={label}
        value={text}
        data={options}
        disabled={disabled}
        filter={filter}
        limit={60}
        maxDropdownHeight={280}
        comboboxProps={{ withinPortal: true, width: Math.max(width, 160), position: 'bottom-start' }}
        rightSection={<FontAwesomeIcon icon={faChevronDown} className='ft-format-combo-chevron' />}
        rightSectionPointerEvents='none'
        onFocus={(event) => {
          picked.current = false;
          event.currentTarget.select();
        }}
        onChange={(next) => {
          setTyping(true);
          setText(next);
        }}
        onOptionSubmit={(option) => {
          picked.current = true;
          commit(option);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            const typed = event.currentTarget.value;
            setTimeout(() => {
              if (!picked.current) {
                commit(typed);
              }
              picked.current = false;
            }, 0);
          } else if (event.key === 'Escape') {
            event.preventDefault();
            setTyping(false);
            setText(value);
            setTimeout(() => onDone?.(), 0);
          }
        }}
        onBlur={() => {
          setTyping(false);
          setText(value);
        }}
      />
    </Tooltip>
  );
}

type Side = 'top' | 'right' | 'bottom' | 'left' | 'insideH' | 'insideV';

export function BorderGlyph({ sides }: { sides: Side[] }) {
  const on = (side: Side) => sides.includes(side);
  const line = (side: Side, x1: number, y1: number, x2: number, y2: number) => (
    <line
      key={side}
      x1={x1}
      y1={y1}
      x2={x2}
      y2={y2}
      stroke='currentColor'
      strokeWidth={on(side) ? 1.6 : 0.8}
      strokeDasharray={on(side) ? undefined : '1.5 1.5'}
      opacity={on(side) ? 1 : 0.45}
    />
  );

  return (
    <svg className='ft-format-border-glyph' viewBox='0 0 16 16' aria-hidden='true'>
      {line('top', 1, 1, 15, 1)}
      {line('bottom', 1, 15, 15, 15)}
      {line('left', 1, 1, 1, 15)}
      {line('right', 15, 1, 15, 15)}
      {line('insideH', 1, 8, 15, 8)}
      {line('insideV', 8, 1, 8, 15)}
    </svg>
  );
}
