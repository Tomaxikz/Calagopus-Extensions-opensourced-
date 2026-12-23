import {
  faArrowDown,
  faArrowRightLong,
  faArrowUp,
  faChevronRight,
  faClone,
  faEye,
  faEyeSlash,
  faFont,
  faImage,
  faLayerGroup,
  faObjectGroup,
  faPaintbrush,
  faPlus,
  faRing,
  faRotateLeft,
  faSlash,
  faTrash,
  faWandMagicSparkles,
  type IconDefinition,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { Slider } from '@mantine/core';
import { Fragment, memo, useEffect, useMemo, useRef, useState } from 'react';
import ActionIcon from '@/elements/buttons/ActionIcon.tsx';
import Button from '@/elements/buttons/Button.tsx';
import UnstyledButton from '@/elements/buttons/UnstyledButton.tsx';
import Select from '@/elements/input/Select.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import Tooltip from '@/elements/overlays/Tooltip.tsx';
import Text from '@/elements/typography/Text.tsx';
import { useExtTranslations } from '../../../translations.ts';
import { renderAdjustedInto } from '../lib/adjustRender.ts';
import {
  ADJUSTMENT_DEFAULTS,
  ADJUSTMENT_KEYS,
  ADJUSTMENT_RANGES,
  type AdjustmentKey,
  type Adjustments,
  type Annotation,
  type AnnotationKind,
  adjustmentsActive,
  BLEND_MODES,
  type BlendMode,
  defaultAdjustments,
  type EditorDoc,
  EFFECT_IDS,
  type EffectId,
  type ImageLayer,
} from '../lib/editorState.ts';
import type { Histogram, HistogramStore } from '../lib/histogram.ts';
import { layerThumbnail } from '../lib/layers.ts';
import { PRESETS, type PresetId, presetAdjustments } from '../lib/presets.ts';
import { checkerPattern, createCanvas, releaseCanvas, thumbnailCanvas } from '../lib/raster.ts';

const KIND_ICONS: Record<AnnotationKind, IconDefinition> = {
  brush: faPaintbrush,
  line: faSlash,
  arrow: faArrowRightLong,
  rect: faObjectGroup,
  ellipse: faRing,
  text: faFont,
  redact: faEyeSlash,
  image: faImage,
};

export type AdjustSectionId = 'light' | 'color' | 'levels' | 'detail';

const ADJUST_SECTIONS: { id: AdjustSectionId; keys: AdjustmentKey[] }[] = [
  { id: 'light', keys: ['exposure', 'brightness', 'contrast', 'highlights', 'shadows'] },
  { id: 'color', keys: ['temperature', 'tint', 'vibrance', 'saturation', 'hue'] },
  { id: 'levels', keys: ['levelsBlack', 'gamma', 'levelsWhite'] },
  { id: 'detail', keys: ['sharpen', 'blur', 'noise', 'vignette', 'pixelate'] },
];

const sameAdjustments = (a: Adjustments, b: Adjustments) =>
  ADJUSTMENT_KEYS.every((key) => a[key] === b[key]) &&
  a.effects.length === b.effects.length &&
  a.effects.every((effect) => b.effects.includes(effect));

const HISTOGRAM_WIDTH = 256;
const HISTOGRAM_HEIGHT = 72;

function cssColor(element: HTMLElement, name: string, fallback: string): string {
  return getComputedStyle(element).getPropertyValue(name).trim() || fallback;
}

function drawHistogram(canvas: HTMLCanvasElement, data: Histogram | null): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return;
  }

  ctx.clearRect(0, 0, HISTOGRAM_WIDTH, HISTOGRAM_HEIGHT);
  if (!data || data.count === 0) {
    return;
  }

  const plot = (bins: Uint32Array) => {
    ctx.beginPath();
    ctx.moveTo(0, HISTOGRAM_HEIGHT);
    for (let i = 0; i < 256; i++) {
      const height = Math.min(1, bins[i] / data.max) * (HISTOGRAM_HEIGHT - 2);
      ctx.lineTo(i, HISTOGRAM_HEIGHT - height);
    }

    ctx.lineTo(255, HISTOGRAM_HEIGHT);
  };
  ctx.globalAlpha = 0.25;
  ctx.fillStyle = cssColor(canvas, '--mantine-color-text', '#888888');
  plot(data.l);
  ctx.fill();
  ctx.globalAlpha = 0.9;
  ctx.lineWidth = 1;
  const channels: Array<[Uint32Array, string]> = [
    [data.r, cssColor(canvas, '--mantine-color-red-6', '#fa5252')],
    [data.g, cssColor(canvas, '--mantine-color-green-6', '#40c057')],
    [data.b, cssColor(canvas, '--mantine-color-blue-6', '#228be6')],
  ];
  for (const [bins, color] of channels) {
    ctx.strokeStyle = color;
    plot(bins);
    ctx.stroke();
  }

  ctx.globalAlpha = 1;
}

const HistogramView = memo(function HistogramView({ store }: { store: HistogramStore }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) {
      return;
    }

    const paint = () => drawHistogram(canvas, store.get());
    paint();
    const unsubscribe = store.subscribe(paint);
    if (!store.get()) {
      store.refresh?.();
    }

    return unsubscribe;
  }, [store]);

  return <canvas ref={ref} className='ft-image-histogram' width={HISTOGRAM_WIDTH} height={HISTOGRAM_HEIGHT} />;
});

interface AdjustRowProps {
  name: AdjustmentKey;
  label: string;
  value: number;
  resetLabel: string;
  onPreview: (key: AdjustmentKey, value: number) => void;
  onCommit: (key: AdjustmentKey, value: number) => void;
  onReset: (key: AdjustmentKey) => void;
}

const AdjustRow = memo(function AdjustRow({
  name,
  label,
  value,
  resetLabel,
  onPreview,
  onCommit,
  onReset,
}: AdjustRowProps) {
  const [drag, setDrag] = useState<number | null>(null);
  const resetAt = useRef(0);
  const range = ADJUSTMENT_RANGES[name];
  const shown = drag ?? value;
  const changed = shown !== ADJUSTMENT_DEFAULTS[name];
  const centered = range.min < 0;
  const justReset = () => performance.now() - resetAt.current < 300;
  const reset = () => {
    resetAt.current = performance.now();
    setDrag(null);
    onReset(name);
  };

  return (
    <div className='ft-image-adjust' data-changed={changed}>
      <div className='ft-image-adjust-head'>
        <Text size='xs'>{label}</Text>
        <Text size='xs' c={changed ? undefined : 'dimmed'} className='ft-image-adjust-value'>
          {name === 'gamma' ? (shown / 100).toFixed(2) : shown}
        </Text>
        <ActionIcon
          variant='subtle'
          color='gray'
          size='xs'
          className='ft-image-adjust-reset'
          disabled={!changed}
          aria-label={resetLabel}
          onClick={reset}
        >
          <FontAwesomeIcon icon={faRotateLeft} />
        </ActionIcon>
      </div>
      <Slider
        size='xs'
        min={range.min}
        max={range.max}
        step={range.step}
        value={shown}
        label={null}
        marks={centered ? [{ value: 0 }] : undefined}
        styles={centered ? { bar: { display: 'none' } } : undefined}
        onDoubleClick={reset}
        onChange={(next) => {
          if (justReset()) {
            return;
          }

          setDrag(next);
          onPreview(name, next);
        }}
        onChangeEnd={(next) => {
          setDrag(null);
          if (!justReset()) {
            onCommit(name, next);
          }
        }}
      />
    </div>
  );
});

interface AdjustTabProps {
  adjustments: Adjustments;
  histogram: HistogramStore;
  openSections: AdjustSectionId[];
  onToggleSection: (id: AdjustSectionId) => void;
  onPreview: (key: AdjustmentKey, value: number) => void;
  onCommit: (key: AdjustmentKey, value: number) => void;
  onReset: (key: AdjustmentKey) => void;
  onResetAll: () => void;
  onAuto: () => void;
}

export const AdjustTab = memo(function AdjustTab({
  adjustments,
  histogram,
  openSections,
  onToggleSection,
  onPreview,
  onCommit,
  onReset,
  onResetAll,
  onAuto,
}: AdjustTabProps) {
  const { t } = useExtTranslations();

  return (
    <div className='ft-image-tab'>
      <HistogramView store={histogram} />
      <div className='ft-image-adjust-actions'>
        <Button
          size='compact-sm'
          variant='default'
          leftSection={<FontAwesomeIcon icon={faWandMagicSparkles} />}
          onClick={onAuto}
        >
          {t('image.adjust.auto', {})}
        </Button>
        <Button size='compact-sm' variant='default' disabled={!adjustmentsActive(adjustments)} onClick={onResetAll}>
          {t('image.adjust.resetAll', {})}
        </Button>
      </div>
      {ADJUST_SECTIONS.map((section) => {
        const open = openSections.includes(section.id);
        const changed = section.keys.filter((key) => adjustments[key] !== ADJUSTMENT_DEFAULTS[key]).length;
        return (
          <div key={section.id} className='ft-image-section'>
            <UnstyledButton
              className='ft-image-section-head'
              aria-expanded={open}
              onClick={() => onToggleSection(section.id)}
            >
              <FontAwesomeIcon icon={faChevronRight} className='ft-image-section-chevron' />
              <Text size='xs' fw={600}>
                {t(`image.adjust.sections.${section.id}`, {})}
              </Text>
              {changed > 0 && (
                <Text size='xs' c='dimmed' className='ft-image-section-count'>
                  {t('image.adjust.changed', { count: changed })}
                </Text>
              )}
            </UnstyledButton>
            {open && (
              <div className='ft-image-section-body'>
                {section.keys.map((key) => (
                  <AdjustRow
                    key={key}
                    name={key}
                    label={t(`image.adjust.names.${key}`, {})}
                    value={adjustments[key]}
                    resetLabel={t('image.adjust.reset', {})}
                    onPreview={onPreview}
                    onCommit={onCommit}
                    onReset={onReset}
                  />
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
});

const PresetThumb = memo(function PresetThumb({
  source,
  adjustments,
}: {
  source: HTMLCanvasElement;
  adjustments: Adjustments;
}) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) {
      return;
    }

    renderAdjustedInto(source, 0, adjustments, source.width, source.height, canvas);
  }, [source, adjustments]);

  return <canvas ref={ref} className='ft-image-preset-thumb' />;
});

interface FiltersTabProps {
  raster: HTMLCanvasElement;
  adjustments: Adjustments;
  onToggle: (effect: EffectId) => void;
  onPreset: (adjustments: Adjustments) => void;
}

export const FiltersTab = memo(function FiltersTab({ raster, adjustments, onToggle, onPreset }: FiltersTabProps) {
  const { t } = useExtTranslations();
  const source = useMemo(() => (raster.width > 0 ? thumbnailCanvas(raster, 72) : createCanvas(1, 1)), [raster]);
  const entries = useMemo(
    () => [
      { id: 'none' as 'none' | PresetId, adjustments: defaultAdjustments() },
      ...PRESETS.map((preset) => ({ id: preset.id, adjustments: presetAdjustments(preset) })),
    ],
    [],
  );

  return (
    <div className='ft-image-tab'>
      <Text size='xs' fw={600} className='ft-image-group'>
        {t('image.presets.title', {})}
      </Text>
      <div className='ft-image-presets'>
        {entries.map((entry) => (
          <div
            key={entry.id}
            className='ft-image-preset'
            data-active={sameAdjustments(adjustments, entry.adjustments)}
            role='button'
            tabIndex={0}
            onClick={() => onPreset(entry.adjustments)}
            onKeyDown={(event) => event.key === 'Enter' && onPreset(entry.adjustments)}
          >
            <PresetThumb source={source} adjustments={entry.adjustments} />
            <Text size='xs'>{t(`image.presets.${entry.id}`, {})}</Text>
          </div>
        ))}
      </div>
      <Text size='xs' fw={600} className='ft-image-group'>
        {t('image.filters.effects', {})}
      </Text>
      <div className='ft-image-filters'>
        {EFFECT_IDS.map((effect) => (
          <Button
            key={effect}
            size='compact-md'
            variant={adjustments.effects.includes(effect) ? 'filled' : 'default'}
            aria-pressed={adjustments.effects.includes(effect)}
            onClick={() => onToggle(effect)}
          >
            {t(`image.filters.${effect}`, {})}
          </Button>
        ))}
      </div>
    </div>
  );
});

const ObjectRow = memo(function ObjectRow({
  annotation,
  selected,
  onSelect,
  onDelete,
  onMove,
}: {
  annotation: Annotation;
  selected: boolean;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
  onMove: (id: string, delta: number) => void;
}) {
  const { t } = useExtTranslations();
  return (
    <div
      className='ft-image-layer'
      data-selected={selected}
      onClick={() => onSelect(annotation.id)}
      onKeyDown={(event) => event.key === 'Enter' && onSelect(annotation.id)}
      role='button'
      tabIndex={0}
    >
      <span className='ft-image-layer-icon' style={{ color: annotation.stroke }}>
        <FontAwesomeIcon icon={KIND_ICONS[annotation.kind]} />
      </span>
      <Text size='sm' className='ft-image-layer-name'>
        {annotation.kind === 'text' && annotation.text
          ? annotation.text
          : t(`image.layers.kinds.${annotation.kind}`, {})}
      </Text>
      <Tooltip label={t('image.layers.bringForward', {})}>
        <ActionIcon
          variant='subtle'
          color='gray'
          size='sm'
          onClick={(event) => {
            event.stopPropagation();
            onMove(annotation.id, 1);
          }}
        >
          <FontAwesomeIcon icon={faArrowUp} />
        </ActionIcon>
      </Tooltip>
      <Tooltip label={t('image.layers.sendBack', {})}>
        <ActionIcon
          variant='subtle'
          color='gray'
          size='sm'
          onClick={(event) => {
            event.stopPropagation();
            onMove(annotation.id, -1);
          }}
        >
          <FontAwesomeIcon icon={faArrowDown} />
        </ActionIcon>
      </Tooltip>
      <Tooltip label={t('image.layers.delete', {})}>
        <ActionIcon
          variant='subtle'
          color='red'
          size='sm'
          onClick={(event) => {
            event.stopPropagation();
            onDelete(annotation.id);
          }}
        >
          <FontAwesomeIcon icon={faTrash} />
        </ActionIcon>
      </Tooltip>
    </div>
  );
});

const LayerThumb = memo(function LayerThumb({
  layer,
  width,
  height,
}: {
  layer: ImageLayer;
  width: number;
  height: number;
}) {
  const url = useMemo(() => {
    const thumb = layerThumbnail(layer, width, height, 64);
    const data = thumb.toDataURL();
    releaseCanvas(thumb);

    return data;
  }, [layer, width, height]);
  return (
    <span className='ft-image-layer-thumb'>
      <img src={url} alt='' style={{ backgroundImage: `url(${checkerPattern()})` }} />
    </span>
  );
});

function LayerName({ name, onRename }: { name: string; onRename: (name: string) => void }) {
  const { t } = useExtTranslations();
  const [editing, setEditing] = useState<string | null>(null);
  if (editing !== null) {
    const finish = (commit: boolean) => {
      if (commit && editing.trim() && editing.trim() !== name) {
        onRename(editing.trim());
      }
      setEditing(null);
    };
    return (
      <TextInput
        autoFocus
        size='xs'
        className='ft-image-layer-rename'
        value={editing}
        onClick={(event) => event.stopPropagation()}
        onChange={(event) => setEditing(event.currentTarget.value)}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === 'Enter') {
            finish(true);
          } else if (event.key === 'Escape') {
            finish(false);
          }
        }}
        onBlur={() => finish(true)}
      />
    );
  }

  return (
    <Tooltip label={t('image.layers.rename', {})} openDelay={600}>
      <Text size='sm' className='ft-image-layer-name' onDoubleClick={() => setEditing(name)}>
        {name}
      </Text>
    </Tooltip>
  );
}

function OpacityControl({
  value,
  onPreview,
  onCommit,
}: {
  value: number;
  onPreview: (value: number) => void;
  onCommit: (value: number) => void;
}) {
  const { t } = useExtTranslations();
  const [drag, setDrag] = useState<number | null>(null);
  const shown = drag ?? Math.round(value * 100);
  return (
    <div className='ft-image-adjust'>
      <div className='ft-image-adjust-head'>
        <Text size='xs'>{t('image.layers.opacity', {})}</Text>
        <Text size='xs' c='dimmed' className='ft-image-adjust-value'>
          {shown}%
        </Text>
      </div>
      <Slider
        size='xs'
        min={0}
        max={100}
        step={1}
        value={shown}
        label={null}
        onChange={(next) => {
          setDrag(next);
          onPreview(next / 100);
        }}
        onChangeEnd={(next) => {
          setDrag(null);
          onCommit(next / 100);
        }}
      />
    </div>
  );
}

interface LayersTabProps {
  doc: EditorDoc;
  activeLayerId: string;
  selectedId: string | null;
  onActivate: (id: string) => void;
  onAdd: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onMergeDown: () => void;
  onMove: (delta: number) => void;
  onToggleVisible: (id: string) => void;
  onRename: (id: string, name: string) => void;
  onOpacityPreview: (opacity: number) => void;
  onOpacity: (opacity: number) => void;
  onBlend: (blend: BlendMode) => void;
  onSelectObject: (id: string) => void;
  onDeleteObject: (id: string) => void;
  onMoveObject: (id: string, delta: number) => void;
}

export const LayersTab = memo(function LayersTab({
  doc,
  activeLayerId,
  selectedId,
  onActivate,
  onAdd,
  onDuplicate,
  onDelete,
  onMergeDown,
  onMove,
  onToggleVisible,
  onRename,
  onOpacityPreview,
  onOpacity,
  onBlend,
  onSelectObject,
  onDeleteObject,
  onMoveObject,
}: LayersTabProps) {
  const { t } = useExtTranslations();
  const index = doc.layers.findIndex((layer) => layer.id === activeLayerId);
  const active = doc.layers[index];
  const blendOptions = useMemo(
    () => BLEND_MODES.map((mode) => ({ value: mode, label: t(`image.layers.blendModes.${mode}`, {}) })),
    [t],
  );
  if (!active) {
    return null;
  }

  const action = (label: string, icon: IconDefinition, onClick: () => void, disabled = false, color = 'gray') => (
    <Tooltip label={label}>
      <ActionIcon variant='subtle' color={color} disabled={disabled} onClick={onClick} aria-label={label}>
        <FontAwesomeIcon icon={icon} />
      </ActionIcon>
    </Tooltip>
  );

  return (
    <div className='ft-image-tab ft-image-layers'>
      <OpacityControl key={active.id} value={active.opacity} onPreview={onOpacityPreview} onCommit={onOpacity} />
      <Select
        size='xs'
        label={t('image.layers.blend', {})}
        data={blendOptions}
        value={active.blend}
        allowDeselect={false}
        onChange={(value) => value && onBlend(value as BlendMode)}
      />

      <div className='ft-image-layer-box'>
        <div className='ft-image-layer-list'>
          {[...doc.layers].reverse().map((layer) => (
            <Fragment key={layer.id}>
              <div
                className='ft-image-layer-row'
                data-active={layer.id === activeLayerId}
                data-hidden={!layer.visible}
                onClick={() => onActivate(layer.id)}
                onKeyDown={(event) => event.key === 'Enter' && onActivate(layer.id)}
                role='button'
                tabIndex={0}
              >
                <Tooltip label={layer.visible ? t('image.layers.hide', {}) : t('image.layers.show', {})}>
                  <ActionIcon
                    variant='subtle'
                    color='gray'
                    size='sm'
                    aria-label={layer.visible ? t('image.layers.hide', {}) : t('image.layers.show', {})}
                    onClick={(event) => {
                      event.stopPropagation();
                      onToggleVisible(layer.id);
                    }}
                  >
                    <FontAwesomeIcon icon={layer.visible ? faEye : faEyeSlash} />
                  </ActionIcon>
                </Tooltip>
                <LayerThumb layer={layer} width={doc.width} height={doc.height} />
                <LayerName name={layer.name} onRename={(name) => onRename(layer.id, name)} />
                {(layer.opacity < 1 || layer.blend !== 'normal') && (
                  <Text size='xs' c='dimmed' className='ft-image-layer-meta'>
                    {layer.blend !== 'normal' ? t(`image.layers.blendModes.${layer.blend}`, {}) : ''}
                    {layer.blend !== 'normal' && layer.opacity < 1 ? ' · ' : ''}
                    {layer.opacity < 1 ? `${Math.round(layer.opacity * 100)}%` : ''}
                  </Text>
                )}
              </div>
              {layer.id === activeLayerId && layer.annotations.length > 0 && (
                <div className='ft-image-layer-objects'>
                  {[...layer.annotations].reverse().map((annotation) => (
                    <ObjectRow
                      key={annotation.id}
                      annotation={annotation}
                      selected={annotation.id === selectedId}
                      onSelect={onSelectObject}
                      onDelete={onDeleteObject}
                      onMove={onMoveObject}
                    />
                  ))}
                </div>
              )}
            </Fragment>
          ))}
        </div>
        <div className='ft-image-layer-actions'>
          {action(t('image.layers.add', {}), faPlus, onAdd)}
          {action(t('image.layers.duplicate', {}), faClone, onDuplicate)}
          {action(t('image.layers.mergeDown', {}), faLayerGroup, onMergeDown, index < 1)}
          {action(t('image.layers.moveUp', {}), faArrowUp, () => onMove(1), index >= doc.layers.length - 1)}
          {action(t('image.layers.moveDown', {}), faArrowDown, () => onMove(-1), index < 1)}
          {action(t('image.layers.deleteLayer', {}), faTrash, onDelete, doc.layers.length < 2, 'red')}
        </div>
      </div>

      <Text size='xs' c='dimmed'>
        {t('image.layers.hint', {})}
      </Text>
    </div>
  );
});
