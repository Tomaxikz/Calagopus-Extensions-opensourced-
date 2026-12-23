import { Kbd } from '@mantine/core';
import { useEffect, useState } from 'react';
import Button from '@/elements/buttons/Button.tsx';
import NumberInput from '@/elements/input/NumberInput.tsx';
import Select from '@/elements/input/Select.tsx';
import Switch from '@/elements/input/Switch.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import SegmentedControl from '@/elements/layout/SegmentedControl.tsx';
import { Modal, ModalFooter } from '@/elements/modals/Modal.tsx';
import Text from '@/elements/typography/Text.tsx';
import { useExtTranslations } from '../../../translations.ts';
import { ANCHORS, type Anchor, anchorOffset, resizeDimensions } from '../../image/lib/editorState.ts';
import { MAX_SPRITE_SIZE } from '../lib/model.ts';
import type { SheetLayout } from '../lib/sheet.ts';
import { SPRITE_FORMATS, type SpriteFormat } from '../lib/spriteIO.ts';
import { SPRITE_TOOL_GROUPS, SPRITE_TOOL_KEYS } from '../lib/tools.ts';

const SIZE_PRESETS: { id: 'texture' | 'texture32' | 'serverIcon' | 'large'; width: number; height: number }[] = [
  { id: 'texture', width: 16, height: 16 },
  { id: 'texture32', width: 32, height: 32 },
  { id: 'serverIcon', width: 64, height: 64 },
  { id: 'large', width: 128, height: 128 },
];

const clampSize = (value: number) => Math.min(MAX_SPRITE_SIZE, Math.max(1, Math.round(value)));

const extensionFor = (format: SpriteFormat) => SPRITE_FORMATS.find((item) => item.value === format)?.extension ?? 'png';

const withExtension = (name: string, format: SpriteFormat) => {
  const base = name.trim().replace(/\.(aseprite|ase|png|gif)$/i, '');
  return `${base || 'sprite'}.${extensionFor(format)}`;
};

function SizeFields({
  width,
  height,
  onChange,
}: {
  width: number;
  height: number;
  onChange: (size: { width: number; height: number }) => void;
}) {
  const { t } = useExtTranslations();
  return (
    <div className='ft-image-modal-grid ft-image-modal-spaced'>
      <NumberInput
        label={t('sprite.size.width', {})}
        min={1}
        max={MAX_SPRITE_SIZE}
        suffix=' px'
        value={width}
        onChange={(value) => typeof value === 'number' && onChange({ width: clampSize(value), height })}
      />
      <NumberInput
        label={t('sprite.size.height', {})}
        min={1}
        max={MAX_SPRITE_SIZE}
        suffix=' px'
        value={height}
        onChange={(value) => typeof value === 'number' && onChange({ width, height: clampSize(value) })}
      />
    </div>
  );
}

function SizeChooser({
  size,
  onChange,
}: {
  size: { width: number; height: number };
  onChange: (size: { width: number; height: number }) => void;
}) {
  const { t } = useExtTranslations();
  return (
    <>
      <div className='ft-image-modal-presets'>
        {SIZE_PRESETS.map((preset) => (
          <Button
            key={preset.id}
            size='compact-sm'
            variant={size.width === preset.width && size.height === preset.height ? 'filled' : 'default'}
            onClick={() => onChange({ width: preset.width, height: preset.height })}
          >
            {t(`sprite.new.presets.${preset.id}`, {})}
          </Button>
        ))}
      </div>
      <SizeFields width={size.width} height={size.height} onChange={onChange} />
    </>
  );
}

export function NewSpriteModal({
  opened,
  onCreate,
}: {
  opened: boolean;
  onCreate: (width: number, height: number) => void;
}) {
  const { t } = useExtTranslations();
  const [size, setSize] = useState({ width: 16, height: 16 });
  return (
    <Modal
      opened={opened}
      onClose={() => onCreate(size.width, size.height)}
      title={t('sprite.new.title', {})}
      size='sm'
    >
      <Text size='sm' c='dimmed'>
        {t('sprite.new.hint', {})}
      </Text>
      <SizeChooser size={size} onChange={setSize} />
      <ModalFooter>
        <Button onClick={() => onCreate(size.width, size.height)}>{t('sprite.new.create', {})}</Button>
      </ModalFooter>
    </Modal>
  );
}

export type NewSpriteFormat = 'aseprite' | 'png';

export interface NewSpriteFileResult {
  name: string;
  format: NewSpriteFormat;
  width: number;
  height: number;
}

export function NewSpriteFileModal({
  opened,
  busy,
  error,
  onClose,
  onCreate,
}: {
  opened: boolean;
  busy: boolean;
  error: { name: string; message: string } | null;
  onClose: () => void;
  onCreate: (result: NewSpriteFileResult) => void;
}) {
  const { t } = useExtTranslations();
  const [name, setName] = useState('sprite.aseprite');
  const [format, setFormat] = useState<NewSpriteFormat>('aseprite');
  const [size, setSize] = useState({ width: 16, height: 16 });

  useEffect(() => {
    if (!opened) {
      return;
    }

    setName('sprite.aseprite');
    setFormat('aseprite');
    setSize({ width: 16, height: 16 });
  }, [opened]);

  const finalName = name.trim();
  const fileName = withExtension(finalName, format);
  const problem = /[\\/]/.test(finalName) ? t('sprite.newFile.slash', {}) : null;
  const create = () => {
    if (!finalName || problem || busy) {
      return;
    }

    onCreate({ name: fileName, format, ...size });
  };

  return (
    <Modal opened={opened} onClose={onClose} title={t('sprite.new.title', {})} size='sm'>
      <TextInput
        label={t('sprite.saveAs.fileName', {})}
        value={name}
        error={problem ?? (error?.name === fileName ? error.message : null)}
        onChange={(event) => {
          const value = event.currentTarget.value;
          setName(value);
          if (/\.png$/i.test(value)) {
            setFormat('png');
          } else if (/\.(aseprite|ase)$/i.test(value)) {
            setFormat('aseprite');
          }
        }}
        onKeyDown={(event) => event.key === 'Enter' && create()}
        data-autofocus
      />
      <SegmentedControl
        mt='sm'
        fullWidth
        value={format}
        onChange={(value) => {
          setFormat(value as NewSpriteFormat);
          setName((current) => withExtension(current, value as NewSpriteFormat));
        }}
        data={(['aseprite', 'png'] as NewSpriteFormat[]).map((value) => ({
          value,
          label: t(`sprite.newFile.formats.${value}`, {}),
        }))}
      />
      <Text size='sm' c='dimmed' mt='xs'>
        {t(`sprite.newFile.formatHints.${format}`, {})}
      </Text>
      <SizeChooser size={size} onChange={setSize} />
      <ModalFooter>
        <Button variant='default' onClick={onClose}>
          {t('sprite.actions.cancel', {})}
        </Button>
        <Button loading={busy} disabled={!finalName || !!problem} onClick={create}>
          {t('sprite.new.create', {})}
        </Button>
      </ModalFooter>
    </Modal>
  );
}

interface SizeModalProps {
  opened: boolean;
  width: number;
  height: number;
  onClose: () => void;
}

export function CanvasSizeModal({
  opened,
  width,
  height,
  onClose,
  onApply,
}: SizeModalProps & { onApply: (width: number, height: number, offsetX: number, offsetY: number) => void }) {
  const { t } = useExtTranslations();
  const [size, setSize] = useState({ width, height });
  const [anchor, setAnchor] = useState<Anchor>('mc');

  useEffect(() => {
    if (opened) {
      setSize({ width, height });
    }
  }, [opened, width, height]);

  const offset = anchorOffset(anchor, width, height, size.width, size.height);
  return (
    <Modal opened={opened} onClose={onClose} title={t('sprite.canvas.title', {})} size='sm'>
      <Text size='sm' c='dimmed'>
        {t('sprite.canvas.hint', {})}
      </Text>
      <SizeFields width={size.width} height={size.height} onChange={setSize} />
      <Text size='sm' mt='sm'>
        {t('sprite.canvas.anchor', {})}
      </Text>
      <div className='ft-image-anchor'>
        {ANCHORS.map((item) => (
          <Button
            key={item}
            size='compact-sm'
            variant={anchor === item ? 'filled' : 'default'}
            aria-label={item}
            aria-pressed={anchor === item}
            onClick={() => setAnchor(item)}
          >
            {' '}
          </Button>
        ))}
      </div>
      <ModalFooter>
        <Button variant='default' onClick={onClose}>
          {t('sprite.actions.cancel', {})}
        </Button>
        <Button
          disabled={size.width === width && size.height === height}
          onClick={() => onApply(size.width, size.height, offset.x, offset.y)}
        >
          {t('sprite.actions.apply', {})}
        </Button>
      </ModalFooter>
    </Modal>
  );
}

export function ScaleModal({
  opened,
  width,
  height,
  onClose,
  onApply,
}: SizeModalProps & { onApply: (width: number, height: number) => void }) {
  const { t } = useExtTranslations();
  const [size, setSize] = useState({ width, height });
  const [lock, setLock] = useState(true);

  useEffect(() => {
    if (opened) {
      setSize({ width, height });
    }
  }, [opened, width, height]);

  return (
    <Modal opened={opened} onClose={onClose} title={t('sprite.scale.title', {})} size='sm'>
      <Text size='sm' c='dimmed'>
        {t('sprite.scale.hint', {})}
      </Text>
      <SizeFields
        width={size.width}
        height={size.height}
        onChange={(next) =>
          setSize((current) => {
            const patch = next.width !== current.width ? { width: next.width } : { height: next.height };
            const result = resizeDimensions(current.width, current.height, patch, lock);
            return { width: clampSize(result.width), height: clampSize(result.height) };
          })
        }
      />
      <Switch
        mt='sm'
        label={t('sprite.scale.lock', {})}
        checked={lock}
        onChange={(event) => setLock(event.currentTarget.checked)}
      />
      <div className='ft-image-modal-presets'>
        {[50, 200, 300, 400].map((percent) => (
          <Button
            key={percent}
            size='compact-sm'
            variant='default'
            onClick={() =>
              setSize({ width: clampSize((width * percent) / 100), height: clampSize((height * percent) / 100) })
            }
          >
            {percent}%
          </Button>
        ))}
      </div>
      <ModalFooter>
        <Button variant='default' onClick={onClose}>
          {t('sprite.actions.cancel', {})}
        </Button>
        <Button
          disabled={size.width === width && size.height === height}
          onClick={() => onApply(size.width, size.height)}
        >
          {t('sprite.actions.apply', {})}
        </Button>
      </ModalFooter>
    </Modal>
  );
}

export function TilemapModal({
  opened,
  convert,
  defaultSize,
  onClose,
  onApply,
}: {
  opened: boolean;
  convert: boolean;
  defaultSize: number;
  onClose: () => void;
  onApply: (width: number, height: number) => void;
}) {
  const { t } = useExtTranslations();
  const [size, setSize] = useState({ width: defaultSize, height: defaultSize });

  useEffect(() => {
    if (opened) {
      setSize({ width: defaultSize, height: defaultSize });
    }
  }, [opened, defaultSize]);

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={convert ? t('sprite.tilemap.convertTitle', {}) : t('sprite.tilemap.title', {})}
      size='sm'
    >
      <Text size='sm' c='dimmed'>
        {convert ? t('sprite.tilemap.convertHint', {}) : t('sprite.tilemap.hint', {})}
      </Text>
      <div className='ft-image-modal-presets'>
        {[8, 16, 32].map((value) => (
          <Button
            key={value}
            size='compact-sm'
            variant={size.width === value && size.height === value ? 'filled' : 'default'}
            onClick={() => setSize({ width: value, height: value })}
          >
            {value} × {value}
          </Button>
        ))}
      </div>
      <div className='ft-image-modal-grid ft-image-modal-spaced'>
        <NumberInput
          label={t('sprite.tilemap.tileWidth', {})}
          min={1}
          max={256}
          value={size.width}
          onChange={(value) =>
            typeof value === 'number' && setSize((current) => ({ ...current, width: Math.max(1, Math.round(value)) }))
          }
        />
        <NumberInput
          label={t('sprite.tilemap.tileHeight', {})}
          min={1}
          max={256}
          value={size.height}
          onChange={(value) =>
            typeof value === 'number' && setSize((current) => ({ ...current, height: Math.max(1, Math.round(value)) }))
          }
        />
      </div>
      <ModalFooter>
        <Button variant='default' onClick={onClose}>
          {t('sprite.actions.cancel', {})}
        </Button>
        <Button onClick={() => onApply(size.width, size.height)}>
          {convert ? t('sprite.tilemap.convert', {}) : t('sprite.tilemap.create', {})}
        </Button>
      </ModalFooter>
    </Modal>
  );
}

export interface SaveAsResult {
  name: string;
  format: SpriteFormat;
  scale: number;
  layout: SheetLayout;
  json: boolean;
}

export function SpriteSaveAsModal({
  opened,
  defaultName,
  defaultFormat,
  frames,
  busy,
  onClose,
  onSave,
}: {
  opened: boolean;
  defaultName: string;
  defaultFormat: SpriteFormat;
  frames: number;
  busy: boolean;
  onClose: () => void;
  onSave: (result: SaveAsResult) => void;
}) {
  const { t } = useExtTranslations();
  const [name, setName] = useState(defaultName);
  const [format, setFormat] = useState<SpriteFormat>(defaultFormat);
  const [scale, setScale] = useState(1);
  const [layout, setLayout] = useState<SheetLayout>('horizontal');
  const [json, setJson] = useState(false);

  useEffect(() => {
    if (!opened) {
      return;
    }

    setFormat(defaultFormat);
    setName(withExtension(defaultName, defaultFormat));
    setScale(1);
  }, [opened, defaultName, defaultFormat]);

  const finalName = name.trim();
  const scalable = format !== 'aseprite' && format !== 'texture';

  return (
    <Modal opened={opened} onClose={onClose} title={t('sprite.saveAs.title', {})} size='md'>
      <TextInput
        label={t('sprite.saveAs.fileName', {})}
        value={name}
        onChange={(event) => setName(event.currentTarget.value)}
        data-autofocus
      />
      <Select
        mt='sm'
        label={t('sprite.saveAs.format', {})}
        value={format}
        data={SPRITE_FORMATS.map((item) => ({ value: item.value, label: t(`sprite.formats.${item.value}`, {}) }))}
        onChange={(value) => {
          if (!value) {
            return;
          }

          setFormat(value as SpriteFormat);
          setName((current) => withExtension(current, value as SpriteFormat));
        }}
      />
      <Text size='sm' c='dimmed' mt='xs'>
        {t(`sprite.formatHints.${format}`, { frames })}
      </Text>
      {format === 'sheet' && (
        <>
          <SegmentedControl
            mt='sm'
            fullWidth
            size='xs'
            value={layout}
            onChange={(value) => setLayout(value as SheetLayout)}
            data={(['horizontal', 'vertical', 'grid'] as SheetLayout[]).map((value) => ({
              value,
              label: t(`sprite.saveAs.layouts.${value}`, {}),
            }))}
          />
          <Switch
            mt='sm'
            label={t('sprite.saveAs.json', {})}
            checked={json}
            onChange={(event) => setJson(event.currentTarget.checked)}
          />
        </>
      )}
      {scalable && (
        <Select
          mt='sm'
          label={t('sprite.saveAs.scale', {})}
          value={String(scale)}
          data={[1, 2, 3, 4, 5, 6, 8, 10].map((value) => ({ value: String(value), label: `${value}×` }))}
          onChange={(value) => value && setScale(Number(value))}
        />
      )}
      <ModalFooter>
        <Button variant='default' onClick={onClose}>
          {t('sprite.actions.cancel', {})}
        </Button>
        <Button
          loading={busy}
          disabled={!finalName || /[\\/]/.test(finalName)}
          onClick={() =>
            onSave({ name: withExtension(finalName, format), format, scale: scalable ? scale : 1, layout, json })
          }
        >
          {t('sprite.actions.save', {})}
        </Button>
      </ModalFooter>
    </Modal>
  );
}

type ShortcutId =
  | 'undo'
  | 'redo'
  | 'save'
  | 'swap'
  | 'brush'
  | 'copy'
  | 'paste'
  | 'selectAll'
  | 'deselect'
  | 'clear'
  | 'nudge'
  | 'play'
  | 'prevFrame'
  | 'nextFrame'
  | 'newFrame'
  | 'pan'
  | 'fit'
  | 'zoom'
  | 'help';

const EDIT_KEYS: [ShortcutId, string[]][] = [
  ['undo', ['Ctrl', 'Z']],
  ['redo', ['Ctrl', 'Y']],
  ['save', ['Ctrl', 'S']],
  ['swap', ['X']],
  ['brush', ['[', ']']],
  ['copy', ['Ctrl', 'C']],
  ['paste', ['Ctrl', 'V']],
  ['selectAll', ['Ctrl', 'A']],
  ['deselect', ['Ctrl', 'D']],
  ['clear', ['Del']],
  ['nudge', ['←', '↑', '→', '↓']],
];

const FRAME_KEYS: [ShortcutId, string[]][] = [
  ['play', ['Enter']],
  ['prevFrame', [',']],
  ['nextFrame', ['.']],
  ['newFrame', ['Alt', 'N']],
  ['pan', ['Space']],
  ['fit', ['Ctrl', '0']],
  ['zoom', ['+', '-']],
  ['help', ['?']],
];

export function SpriteShortcutsModal({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const { t } = useExtTranslations();
  const rows = (items: [string, string[]][]) =>
    items.map(([label, keys]) => (
      <div key={label} className='ft-image-shortcut'>
        <Text size='sm'>{label}</Text>
        <span className='ft-image-shortcut-keys'>
          {keys.map((key) => (
            <Kbd key={key}>{key}</Kbd>
          ))}
        </span>
      </div>
    ));

  return (
    <Modal opened={opened} onClose={onClose} title={t('sprite.shortcuts.title', {})} size='lg'>
      <div className='ft-image-shortcuts'>
        <div>
          <Text size='xs' fw={600} c='dimmed'>
            {t('sprite.shortcuts.tools', {})}
          </Text>
          {rows(SPRITE_TOOL_GROUPS.flat().map((id) => [t(`sprite.tools.${id}`, {}), [SPRITE_TOOL_KEYS[id]]]))}
        </div>
        <div>
          <Text size='xs' fw={600} c='dimmed'>
            {t('sprite.shortcuts.edit', {})}
          </Text>
          {rows(EDIT_KEYS.map(([id, keys]) => [t(`sprite.shortcuts.${id}`, {}), keys]))}
          <Text size='xs' fw={600} c='dimmed' mt='sm'>
            {t('sprite.shortcuts.frames', {})}
          </Text>
          {rows(FRAME_KEYS.map(([id, keys]) => [t(`sprite.shortcuts.${id}`, {}), keys]))}
        </div>
      </div>
    </Modal>
  );
}
