import { Kbd, Slider } from '@mantine/core';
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
import { ANCHORS, type Anchor, anchorOffset, resizeDimensions } from '../lib/editorState.ts';
import { ensureExtension, type ImageFormat, SAVE_FORMATS, supportsQuality } from '../lib/imageFormats.ts';
import { TOOL_ORDER, TOOL_SHORTCUTS } from '../lib/tools.ts';
import ColorField from './ColorField.tsx';

const PERCENT_PRESETS = [25, 50, 75, 200];

interface ResizeModalProps {
  opened: boolean;
  width: number;
  height: number;
  onClose: () => void;
  onApply: (width: number, height: number) => void;
}

export function ResizeModal({ opened, width, height, onClose, onApply }: ResizeModalProps) {
  const { t } = useExtTranslations();
  const [size, setSize] = useState({ width, height });
  const [lock, setLock] = useState(true);

  useEffect(() => {
    if (opened) {
      setSize({ width, height });
    }
  }, [opened, width, height]);

  const change = (patch: { width?: number; height?: number }) =>
    setSize((current) => resizeDimensions(current.width, current.height, patch, lock));

  return (
    <Modal opened={opened} onClose={onClose} title={t('image.resize.title', {})} size='sm'>
      <div className='ft-image-modal-grid'>
        <NumberInput
          label={t('image.resize.width', {})}
          min={1}
          max={16384}
          value={size.width}
          onChange={(value) => typeof value === 'number' && change({ width: value })}
        />
        <NumberInput
          label={t('image.resize.height', {})}
          min={1}
          max={16384}
          value={size.height}
          onChange={(value) => typeof value === 'number' && change({ height: value })}
        />
      </div>
      <Switch
        mt='sm'
        label={t('image.resize.lock', {})}
        checked={lock}
        onChange={(event) => setLock(event.currentTarget.checked)}
      />
      <div className='ft-image-modal-presets'>
        {PERCENT_PRESETS.map((percent) => (
          <Button
            key={percent}
            size='compact-sm'
            variant='default'
            onClick={() =>
              setSize({
                width: Math.max(1, Math.round((width * percent) / 100)),
                height: Math.max(1, Math.round((height * percent) / 100)),
              })
            }
          >
            {percent}%
          </Button>
        ))}
      </div>
      <ModalFooter>
        <Button variant='default' onClick={onClose}>
          {t('image.options.cancel', {})}
        </Button>
        <Button
          disabled={(size.width === width && size.height === height) || size.width > 16384 || size.height > 16384}
          onClick={() => onApply(size.width, size.height)}
        >
          {t('image.options.apply', {})}
        </Button>
      </ModalFooter>
    </Modal>
  );
}

interface SaveAsModalProps {
  opened: boolean;
  defaultName: string;
  defaultFormat: ImageFormat;
  busy: boolean;
  onClose: () => void;
  onSave: (name: string, format: ImageFormat, quality: number) => void;
}

export function SaveAsModal({ opened, defaultName, defaultFormat, busy, onClose, onSave }: SaveAsModalProps) {
  const { t } = useExtTranslations();
  const [name, setName] = useState(defaultName);
  const [format, setFormat] = useState<ImageFormat>(defaultFormat);
  const [quality, setQuality] = useState(92);

  useEffect(() => {
    if (opened) {
      setName(defaultName);
      setFormat(defaultFormat);
    }
  }, [opened, defaultName, defaultFormat]);

  const changeFormat = (next: ImageFormat) => {
    setFormat(next);
    setName((current) => ensureExtension(current, next));
  };

  const finalName = name.trim();

  return (
    <Modal opened={opened} onClose={onClose} title={t('image.saveAs.title', {})} size='md'>
      <TextInput
        label={t('image.saveAs.fileName', {})}
        value={name}
        onChange={(event) => setName(event.currentTarget.value)}
        data-autofocus
      />
      <Select
        mt='sm'
        label={t('image.saveAs.format', {})}
        value={format}
        data={SAVE_FORMATS.map((option) => ({ value: option.value, label: option.label }))}
        onChange={(value) => value && changeFormat(value as ImageFormat)}
      />
      {supportsQuality(format) && (
        <div className='ft-image-modal-quality'>
          <Text size='sm'>
            {t('image.saveAs.quality', {})} · {quality}
          </Text>
          <Slider min={1} max={100} value={quality} label={null} onChange={setQuality} />
        </div>
      )}
      {format === 'gif' && (
        <Text size='sm' c='yellow' mt='sm'>
          {t('image.saveAs.gifWarning', {})}
        </Text>
      )}
      {format === 'psd' && (
        <Text size='sm' c='dimmed' mt='sm'>
          {t('image.saveAs.psdHint', {})}
        </Text>
      )}
      <ModalFooter>
        <Button variant='default' onClick={onClose}>
          {t('image.options.cancel', {})}
        </Button>
        <Button
          loading={busy}
          disabled={!finalName || /[\\/]/.test(finalName)}
          onClick={() => onSave(ensureExtension(finalName, format), format, quality)}
        >
          {t('image.actions.save', {})}
        </Button>
      </ModalFooter>
    </Modal>
  );
}

export interface CanvasSizeResult {
  width: number;
  height: number;
  offsetX: number;
  offsetY: number;
  fill: string | null;
}

interface CanvasSizeModalProps {
  opened: boolean;
  width: number;
  height: number;
  onClose: () => void;
  onApply: (result: CanvasSizeResult) => void;
}

const MAX_CANVAS = 16384;

export function CanvasSizeModal({ opened, width, height, onClose, onApply }: CanvasSizeModalProps) {
  const { t } = useExtTranslations();
  const [mode, setMode] = useState<'size' | 'border'>('border');
  const [size, setSize] = useState({ width, height });
  const [border, setBorder] = useState(32);
  const [anchor, setAnchor] = useState<Anchor>('mc');
  const [fill, setFill] = useState('#ffffff');
  const [transparent, setTransparent] = useState(false);

  useEffect(() => {
    if (opened) {
      setSize({ width, height });
    }
  }, [opened, width, height]);

  const target = mode === 'border' ? { width: width + border * 2, height: height + border * 2 } : size;
  const offset =
    mode === 'border' ? { x: border, y: border } : anchorOffset(anchor, width, height, target.width, target.height);

  const invalid =
    target.width < 1 ||
    target.height < 1 ||
    target.width > MAX_CANVAS ||
    target.height > MAX_CANVAS ||
    (target.width === width && target.height === height);

  return (
    <Modal opened={opened} onClose={onClose} title={t('image.canvas.title', {})} size='sm'>
      <SegmentedControl
        fullWidth
        size='xs'
        value={mode}
        onChange={(value) => setMode(value as 'size' | 'border')}
        data={[
          { value: 'border', label: t('image.canvas.border', {}) },
          { value: 'size', label: t('image.canvas.size', {}) },
        ]}
      />
      {mode === 'border' ? (
        <NumberInput
          mt='sm'
          label={t('image.canvas.borderWidth', {})}
          min={1}
          max={4096}
          value={border}
          onChange={(value) => typeof value === 'number' && setBorder(Math.max(1, Math.round(value)))}
        />
      ) : (
        <>
          <div className='ft-image-modal-grid ft-image-modal-spaced'>
            <NumberInput
              label={t('image.resize.width', {})}
              min={1}
              max={MAX_CANVAS}
              value={size.width}
              onChange={(value) => typeof value === 'number' && setSize((current) => ({ ...current, width: value }))}
            />
            <NumberInput
              label={t('image.resize.height', {})}
              min={1}
              max={MAX_CANVAS}
              value={size.height}
              onChange={(value) => typeof value === 'number' && setSize((current) => ({ ...current, height: value }))}
            />
          </div>
          <Text size='sm' mt='sm'>
            {t('image.canvas.anchor', {})}
          </Text>
          <div className='ft-image-anchor'>
            {ANCHORS.map((item) => (
              <Button
                key={item}
                size='compact-sm'
                variant={anchor === item ? 'filled' : 'default'}
                aria-label={item}
                onClick={() => setAnchor(item)}
              >
                {anchor === item ? '●' : '○'}
              </Button>
            ))}
          </div>
        </>
      )}
      <div className='ft-image-modal-spaced'>
        <ColorField label={t('image.canvas.fill', {})} value={fill} onChange={setFill} disabled={transparent} />
      </div>
      <Switch
        mt='sm'
        label={t('image.canvas.transparent', {})}
        checked={transparent}
        onChange={(event) => setTransparent(event.currentTarget.checked)}
      />
      <Text size='xs' c='dimmed' mt='sm'>
        {target.width} × {target.height}
      </Text>
      <ModalFooter>
        <Button variant='default' onClick={onClose}>
          {t('image.options.cancel', {})}
        </Button>
        <Button
          disabled={invalid}
          onClick={() =>
            onApply({
              width: target.width,
              height: target.height,
              offsetX: offset.x,
              offsetY: offset.y,
              fill: transparent ? null : fill,
            })
          }
        >
          {t('image.options.apply', {})}
        </Button>
      </ModalFooter>
    </Modal>
  );
}

type ShortcutId =
  | 'undo'
  | 'redo'
  | 'save'
  | 'copyObject'
  | 'cutObject'
  | 'paste'
  | 'duplicate'
  | 'nudge'
  | 'nudgeFar'
  | 'copy'
  | 'delete'
  | 'apply'
  | 'cancel'
  | 'brushSize'
  | 'fit'
  | 'actual'
  | 'pan'
  | 'compare'
  | 'help';

const EDIT_SHORTCUTS: Array<[ShortcutId, string[]]> = [
  ['undo', ['Ctrl', 'Z']],
  ['redo', ['Ctrl', 'Shift', 'Z']],
  ['save', ['Ctrl', 'S']],
  ['copyObject', ['Ctrl', 'C']],
  ['cutObject', ['Ctrl', 'X']],
  ['paste', ['Ctrl', 'V']],
  ['duplicate', ['Ctrl', 'D']],
  ['nudge', ['←', '↑', '→', '↓']],
  ['nudgeFar', ['Shift', '←', '↑', '→', '↓']],
  ['copy', ['Ctrl', 'Shift', 'C']],
  ['delete', ['Del']],
  ['apply', ['Enter']],
  ['cancel', ['Esc']],
  ['brushSize', ['[', ']']],
];

const VIEW_SHORTCUTS: Array<[ShortcutId, string[]]> = [
  ['fit', ['Ctrl', '0']],
  ['actual', ['Ctrl', '1']],
  ['pan', ['Space']],
  ['compare', ['\\']],
  ['help', ['?']],
];

export function ShortcutsModal({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const { t } = useExtTranslations();

  const rows = (items: Array<[string, string[]]>) =>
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
    <Modal opened={opened} onClose={onClose} title={t('image.shortcuts.title', {})} size='lg'>
      <div className='ft-image-shortcuts'>
        <div>
          <Text size='xs' fw={600} c='dimmed'>
            {t('image.shortcuts.tools', {})}
          </Text>
          {rows(TOOL_ORDER.map((id) => [t(`image.tools.${id}`, {}), [TOOL_SHORTCUTS[id]]]))}
        </div>
        <div>
          <Text size='xs' fw={600} c='dimmed'>
            {t('image.shortcuts.edit', {})}
          </Text>
          {rows(EDIT_SHORTCUTS.map(([id, keys]) => [t(`image.shortcuts.${id}`, {}), keys]))}
          <Text size='xs' fw={600} c='dimmed' mt='sm'>
            {t('image.shortcuts.view', {})}
          </Text>
          {rows(VIEW_SHORTCUTS.map(([id, keys]) => [t(`image.shortcuts.${id}`, {}), keys]))}
        </div>
      </div>
    </Modal>
  );
}
