import { ColorInput, ColorPicker } from '@mantine/core';
import { useMemo, useState } from 'react';
import UnstyledButton from '@/elements/buttons/UnstyledButton.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import Popover from '@/elements/overlays/Popover.tsx';
import { rememberColor, useRecentColors } from '../../../shared/hooks/useRecentColors.ts';

export const SWATCHES = [
  '#ff3b30',
  '#ff9500',
  '#ffcc00',
  '#34c759',
  '#00c7be',
  '#007aff',
  '#af52de',
  '#ffffff',
  '#8e8e93',
  '#000000',
];

const HEX = /^#[0-9a-f]{6}$/i;

function useSwatches() {
  const recent = useRecentColors();
  return useMemo(() => [...recent, ...SWATCHES.filter((item) => !recent.includes(item))], [recent]);
}

interface ColorFieldProps {
  value: string;
  onChange: (color: string) => void;
  className?: string;
  label?: string;
  disabled?: boolean;
}

export default function ColorField({ value, onChange, className, label, disabled }: ColorFieldProps) {
  const swatches = useSwatches();

  return (
    <ColorInput
      size='xs'
      format='hex'
      className={className}
      label={label}
      disabled={disabled}
      value={value}
      onChange={onChange}
      onChangeEnd={rememberColor}
      onBlur={() => rememberColor(value)}
      swatches={swatches}
      swatchesPerRow={9}
      withEyeDropper={false}
      popoverProps={{ withinPortal: true }}
    />
  );
}

export function ColorChip({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (color: string) => void;
  label: string;
}) {
  const swatches = useSwatches();
  const [draft, setDraft] = useState<string | null>(null);

  return (
    <Popover
      position='bottom-start'
      shadow='md'
      withinPortal
      onClose={() => {
        setDraft(null);
        rememberColor(value);
      }}
    >
      <Popover.Target>
        <UnstyledButton className='ft-image-chip' aria-label={label}>
          <span style={{ background: value }} />
        </UnstyledButton>
      </Popover.Target>
      <Popover.Dropdown className='ft-image-chip-dropdown'>
        <ColorPicker
          size='sm'
          format='hex'
          value={value}
          onChange={(color) => {
            setDraft(null);
            onChange(color);
          }}
          onChangeEnd={rememberColor}
          swatches={swatches}
          swatchesPerRow={8}
        />
        <TextInput
          size='xs'
          aria-label={label}
          value={draft ?? value}
          onChange={(event) => {
            const next = event.currentTarget.value.trim();
            setDraft(next);
            if (HEX.test(next)) {
              onChange(next.toLowerCase());
            }
          }}
          onBlur={() => setDraft(null)}
        />
      </Popover.Dropdown>
    </Popover>
  );
}
