import { faEraser, faPalette } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { ColorInput, Popover } from '@mantine/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import ActionIcon from '@/elements/buttons/ActionIcon.tsx';
import Button from '@/elements/buttons/Button.tsx';
import NumberInput from '@/elements/input/NumberInput.tsx';
import Select from '@/elements/input/Select.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import Tooltip from '@/elements/overlays/Tooltip.tsx';
import type { TextFormat } from '../../types/menu.ts';
import { MENU_PLACEHOLDERS } from '../../parts/configEditor/menu.ts';
import { useMenuSuggestions } from '../hooks/useMenuSuggestions.ts';
import {
  gradient,
  LEGACY_COLORS,
  parseText,
  stripFormatting,
  type TextSpan,
  type FormatKey,
  serializeText,
} from '../text.ts';
import McText from './McText.tsx';
import '../gui.css';

const SWATCHES = Object.entries(LEGACY_COLORS);

const STYLE_BUTTONS: { key: FormatKey; label: string; title: string }[] = [
  { key: 'bold', label: 'B', title: 'Bold' },
  { key: 'italic', label: 'I', title: 'Italic' },
  { key: 'underlined', label: 'U', title: 'Underline' },
  { key: 'strikethrough', label: 'S', title: 'Strikethrough' },
  { key: 'obfuscated', label: '?', title: 'Obfuscated' },
];

const PLACEHOLDERS = [
  '%player_name%',
  '%player_displayname%',
  '%player_uuid%',
  '%vault_eco_balance%',
  '%vault_eco_balance_formatted%',
  '%player_level%',
  '%server_online%',
  '%server_max_players%',
  '{player}',
  '<papi:player_name>',
];

const DEFAULT_STOPS = ['#ff5555', '#5555ff', '#55ff55', '#ffff55'];

interface TextEditorProps {
  value: string;
  onChange: (value: string) => void;
  format: TextFormat;
  label?: string;
  placeholder?: string;
  defaultColor?: string;
  compact?: boolean;
}

export default function TextEditor({
  value,
  onChange,
  format,
  label,
  placeholder,
  defaultColor = '#FFFFFF',
  compact = false,
}: TextEditorProps) {
  const suggestions = useMenuSuggestions(MENU_PLACEHOLDERS, PLACEHOLDERS);
  const inputRef = useRef<HTMLInputElement>(null);
  const selection = useRef({ start: 0, end: 0 });
  const [hex, setHex] = useState('#ff5555');
  const [stopCount, setStopCount] = useState(2);
  const [stops, setStops] = useState(DEFAULT_STOPS);
  const [gradientOpen, setGradientOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!gradientOpen && !wrapperRef.current?.contains(document.activeElement)) {
      setEditing(false);
    }
  }, [gradientOpen]);

  const rememberSelection = useCallback(() => {
    const input = inputRef.current;
    if (!input) {
      return;
    }

    selection.current = { start: input.selectionStart ?? 0, end: input.selectionEnd ?? 0 };
  }, []);

  const placeCaret = useCallback((caret: number) => {
    selection.current = { start: caret, end: caret };
    window.requestAnimationFrame(() => {
      const input = inputRef.current;
      if (!input) {
        return;
      }

      input.focus();
      input.setSelectionRange(caret, caret);
    });
  }, []);

  const replaceRange = useCallback(
    (transform: (selected: string, tail: string) => string) => {
      const { start, end } = selection.current;
      const hasSelection = end > start;
      const from = hasSelection ? Math.min(start, value.length) : 0;
      const to = hasSelection ? Math.min(end, value.length) : value.length;
      const selected = value.slice(from, to);
      const tail = value.slice(to);
      const replaced = transform(selected, tail);

      onChange(value.slice(0, from) + replaced + tail);
      placeCaret(from + replaced.length);
    },
    [value, onChange, placeCaret],
  );

  const restyle = useCallback(
    (mutate: (spans: TextSpan[]) => TextSpan[]) => {
      replaceRange((selected, tail) => {
        if (selected === '') {
          return selected;
        }

        const spans = parseText(selected, format);
        const text = serializeText(mutate(spans), format);

        return format === 'legacy' && tail !== '' ? `${text}&r` : text;
      });
    },
    [format, replaceRange],
  );

  const applyColor = (color: string) => restyle((spans) => spans.map((span) => ({ ...span, color })));

  const toggleStyle = (key: FormatKey) =>
    restyle((spans) => {
      const allOn = spans.length > 0 && spans.every((span) => span[key]);
      return spans.map((span) => ({ ...span, [key]: !allOn }));
    });

  const resetFormatting = () => replaceRange((selected) => stripFormatting(selected, format));

  const insertPlaceholder = (token: string | null) => {
    if (!token) {
      return;
    }

    const { start, end } = selection.current;
    onChange(value.slice(0, start) + token + value.slice(end));
    placeCaret(start + token.length);
  };

  const applyGradient = () => {
    replaceRange((selected) => {
      const plain = stripFormatting(selected, format);
      if (plain === '') {
        return selected;
      }

      return gradient(plain, stops.slice(0, stopCount), format);
    });
    setGradientOpen(false);
  };

  return (
    <div
      ref={wrapperRef}
      className='cegui-texteditor'
      onFocus={() => setEditing(true)}
      onBlur={(event) => {
        if (gradientOpen || event.currentTarget.contains(event.relatedTarget as Node | null)) {
          return;
        }

        setEditing(false);
      }}
    >
      <TextInput
        ref={inputRef}
        label={label}
        placeholder={placeholder}
        value={value}
        onChange={(event) => {
          onChange(event.currentTarget.value);
          rememberSelection();
        }}
        onSelect={rememberSelection}
        onKeyUp={rememberSelection}
        onClick={rememberSelection}
        onBlur={rememberSelection}
      />
      {editing && (
        <div className='cegui-toolbar' onMouseDown={(event) => event.preventDefault()} role='toolbar'>
          <span className='cegui-dim cegui-hint'>Select part of the text to style only that part.</span>
          <div className='cegui-swatches'>
            {SWATCHES.map(([code, info]) => (
              <Tooltip key={code} label={info.name}>
                <button
                  type='button'
                  className='cegui-swatch'
                  style={{ background: info.hex }}
                  onClick={() => applyColor(info.hex)}
                  aria-label={info.name}
                />
              </Tooltip>
            ))}
          </div>
          <div className='cegui-toolbar-row'>
            <Popover
              opened={gradientOpen}
              onChange={setGradientOpen}
              width={280}
              position='bottom'
              withArrow
              shadow='md'
              withinPortal={false}
            >
              <Popover.Target>
                <Button size='compact-xs' variant='default' onClick={() => setGradientOpen((open) => !open)}>
                  <FontAwesomeIcon icon={faPalette} />
                  &nbsp;Gradient
                </Button>
              </Popover.Target>
              <Popover.Dropdown onMouseDown={(event) => event.stopPropagation()}>
                <div className='cegui-gradient'>
                  <NumberInput
                    label='Stops'
                    min={2}
                    max={4}
                    value={stopCount}
                    onChange={(next) => setStopCount(Math.min(4, Math.max(2, Number(next) || 2)))}
                  />
                  {stops.slice(0, stopCount).map((stop, index) => (
                    <ColorInput
                      key={`stop-${index}`}
                      size='xs'
                      label={`Color ${index + 1}`}
                      value={stop}
                      popoverProps={{ withinPortal: false }}
                      onChange={(next) =>
                        setStops((current) => current.map((entry, i) => (i === index ? next : entry)))
                      }
                    />
                  ))}
                  <div
                    className='cegui-gradient-bar'
                    style={{ background: `linear-gradient(90deg, ${stops.slice(0, stopCount).join(', ')})` }}
                  />
                  <Button size='xs' onClick={applyGradient}>
                    Apply to selection
                  </Button>
                </div>
              </Popover.Dropdown>
            </Popover>
            <ColorInput
              size='xs'
              className='cegui-hex'
              value={hex}
              onChange={setHex}
              popoverProps={{ withinPortal: false }}
              onMouseDown={(event) => event.stopPropagation()}
              rightSection={
                <Button size='compact-xs' variant='light' onClick={() => applyColor(hex)}>
                  Apply
                </Button>
              }
              rightSectionWidth={56}
              aria-label='Hex color'
            />
            {STYLE_BUTTONS.map((entry) => (
              <Tooltip key={entry.key} label={entry.title}>
                <ActionIcon variant='default' size='sm' onClick={() => toggleStyle(entry.key)} aria-label={entry.title}>
                  <span className={`cegui-style-glyph cegui-style-${entry.key}`}>{entry.label}</span>
                </ActionIcon>
              </Tooltip>
            ))}
            <Tooltip label='Remove formatting'>
              <ActionIcon variant='default' size='sm' onClick={resetFormatting} aria-label='Reset'>
                <FontAwesomeIcon icon={faEraser} />
              </ActionIcon>
            </Tooltip>
            <Select
              size='xs'
              className='cegui-placeholder-select'
              placeholder='Placeholder'
              data={suggestions}
              value={null}
              searchable
              comboboxProps={{ withinPortal: false }}
              onChange={insertPlaceholder}
              onMouseDown={(event) => event.stopPropagation()}
            />
          </div>
        </div>
      )}
      {!compact && (
        <div className='cegui-text-preview'>
          {value === '' ? (
            <span className='cegui-dim'>Preview</span>
          ) : (
            <McText value={value} format={format} fallbackColor={defaultColor} />
          )}
        </div>
      )}
    </div>
  );
}
