import { faArrowDown, faArrowUp, faCheck, faClone, faTrash, faXmark } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { Slider } from '@mantine/core';
import classNames from 'classnames';
import type { ReactNode } from 'react';
import ActionIcon from '@/elements/buttons/ActionIcon.tsx';
import Button from '@/elements/buttons/Button.tsx';
import NumberInput from '@/elements/input/NumberInput.tsx';
import SegmentedControl from '@/elements/layout/SegmentedControl.tsx';
import Tooltip from '@/elements/overlays/Tooltip.tsx';
import Text from '@/elements/typography/Text.tsx';
import { useExtTranslations } from '../../../translations.ts';
import { CROP_ASPECTS, SHAPE_TOOLS, TOOL_SHORTCUTS, type ToolId, type ToolOptions } from '../lib/tools.ts';
import { ColorChip } from './ColorField.tsx';
import { TOOL_ICONS } from './Toolbar.tsx';

interface OptionsBarProps {
  tool: ToolId;
  onTool: (tool: ToolId) => void;
  options: ToolOptions;
  onOptions: (patch: Partial<ToolOptions>) => void;
  hasSelection: boolean;
  onBringForward: () => void;
  onSendBack: () => void;
  onDuplicate: () => void;
  onDeleteSelection: () => void;
  cropAspect: string;
  onCropAspect: (value: string) => void;
  onApply: () => void;
  onCancel: () => void;
  angle: number;
  onAngle: (angle: number) => void;
  expand: boolean;
  onExpand: (expand: boolean) => void;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className='ft-image-field'>
      <Text size='xs' c='dimmed'>
        {label}
      </Text>
      {children}
    </div>
  );
}

export default function OptionsBar(props: OptionsBarProps) {
  const { tool, options, onOptions } = props;
  const { t } = useExtTranslations();

  const color = (
    <Field label={t('image.options.color', {})}>
      <ColorChip
        label={t('image.options.color', {})}
        value={options.color}
        onChange={(color) => onOptions({ color })}
      />
    </Field>
  );

  const slider = (
    label: string,
    value: number,
    min: number,
    max: number,
    onChange: (value: number) => void,
    suffix = '',
    wide = false,
  ) => (
    <Field label={label}>
      <Slider
        className={classNames('ft-image-slider', wide && 'ft-image-slider-wide')}
        size='sm'
        min={min}
        max={max}
        step={wide ? 0.1 : 1}
        value={value}
        label={null}
        marks={min < 0 ? [{ value: 0 }] : undefined}
        styles={min < 0 ? { bar: { display: 'none' } } : undefined}
        onChange={onChange}
      />
      <Text size='xs' className='ft-image-field-value'>
        {wide ? value.toFixed(1) : Math.round(value)}
        {suffix}
      </Text>
    </Field>
  );

  const toggle = (label: string, checked: boolean, onChange: (checked: boolean) => void) => (
    <Button
      size='compact-sm'
      variant={checked ? 'filled' : 'default'}
      aria-pressed={checked}
      onClick={() => onChange(!checked)}
    >
      {label}
    </Button>
  );

  const opacity = slider(
    t('image.options.opacity', {}),
    options.opacity,
    5,
    100,
    (value) => onOptions({ opacity: value }),
    '%',
  );

  const hint = (key: 'hintSelect' | 'hintHand' | 'hintEyedropper' | 'hintText' | 'hintRedact') => (
    <Text size='xs' c='dimmed' className='ft-image-hint'>
      {t(`image.options.${key}`, {})}
    </Text>
  );

  const applyCancel = (
    <div className='ft-image-apply'>
      <Button
        size='compact-sm'
        variant='default'
        leftSection={<FontAwesomeIcon icon={faXmark} />}
        onClick={props.onCancel}
      >
        {t('image.options.cancel', {})}
      </Button>
      <Button size='compact-sm' leftSection={<FontAwesomeIcon icon={faCheck} />} onClick={props.onApply}>
        {t('image.options.apply', {})}
      </Button>
    </div>
  );

  let content: ReactNode;
  switch (tool) {
    case 'select':
      content = props.hasSelection ? (
        <>
          <Button
            size='compact-sm'
            variant='default'
            leftSection={<FontAwesomeIcon icon={faArrowUp} />}
            onClick={props.onBringForward}
          >
            {t('image.layers.bringForward', {})}
          </Button>
          <Button
            size='compact-sm'
            variant='default'
            leftSection={<FontAwesomeIcon icon={faArrowDown} />}
            onClick={props.onSendBack}
          >
            {t('image.layers.sendBack', {})}
          </Button>
          <Button
            size='compact-sm'
            variant='default'
            leftSection={<FontAwesomeIcon icon={faClone} />}
            onClick={props.onDuplicate}
          >
            {t('image.layers.duplicateObject', {})}
          </Button>
          <Button
            size='compact-sm'
            variant='default'
            color='red'
            leftSection={<FontAwesomeIcon icon={faTrash} />}
            onClick={props.onDeleteSelection}
          >
            {t('image.layers.delete', {})}
          </Button>
        </>
      ) : (
        hint('hintSelect')
      );
      break;
    case 'hand':
      content = hint('hintHand');
      break;
    case 'eyedropper':
      content = (
        <>
          {color}
          {hint('hintEyedropper')}
        </>
      );
      break;
    case 'crop':
      content = (
        <>
          <Field label={t('image.options.aspect', {})}>
            <SegmentedControl
              size='xs'
              value={props.cropAspect}
              data={CROP_ASPECTS.map((aspect) => ({
                value: aspect.value,
                label:
                  aspect.value === 'free' || aspect.value === 'original'
                    ? t(`image.aspects.${aspect.value}`, {})
                    : aspect.value,
              }))}
              onChange={props.onCropAspect}
            />
          </Field>
          {applyCancel}
        </>
      );
      break;
    case 'straighten':
      content = (
        <>
          {slider(t('image.options.angle', {}), props.angle, -45, 45, props.onAngle, '°', true)}
          {toggle(t('image.options.expand', {}), props.expand, props.onExpand)}
          {applyCancel}
        </>
      );
      break;
    case 'brush':
      content = (
        <>
          {color}
          {slider(
            t('image.options.size', {}),
            options.brushSize,
            1,
            200,
            (value) => onOptions({ brushSize: value }),
            ' px',
          )}
          {opacity}
        </>
      );
      break;
    case 'eraser':
      content = (
        <>
          <Field label={t('image.options.eraseTarget', {})}>
            <SegmentedControl
              size='xs'
              value={options.eraseTarget}
              onChange={(value) => onOptions({ eraseTarget: value as ToolOptions['eraseTarget'] })}
              data={[
                { value: 'pixels', label: t('image.options.pixels', {}) },
                { value: 'strokes', label: t('image.options.strokes', {}) },
              ]}
            />
          </Field>
          {options.eraseTarget === 'pixels' &&
            slider(
              t('image.options.size', {}),
              options.eraserSize,
              1,
              300,
              (value) => onOptions({ eraserSize: value }),
              ' px',
            )}
        </>
      );
      break;
    case 'redact':
      content = (
        <>
          <Field label={t('image.options.redactMode', {})}>
            <SegmentedControl
              size='xs'
              value={options.redactMode}
              onChange={(value) => onOptions({ redactMode: value as ToolOptions['redactMode'] })}
              data={[
                { value: 'pixelate', label: t('image.options.pixelate', {}) },
                { value: 'blur', label: t('image.options.blur', {}) },
              ]}
            />
          </Field>
          {slider(
            t('image.options.strength', {}),
            options.redactAmount,
            2,
            64,
            (value) => onOptions({ redactAmount: value }),
            ' px',
          )}
          {hint('hintRedact')}
        </>
      );
      break;
    case 'text':
      content = (
        <>
          {color}
          <Field label={t('image.options.fontSize', {})}>
            <NumberInput
              size='xs'
              className='ft-image-number'
              min={6}
              max={600}
              suffix=' px'
              value={options.fontSize}
              onChange={(value) => typeof value === 'number' && onOptions({ fontSize: value })}
            />
          </Field>
          {toggle(t('image.options.bold', {}), options.bold, (bold) => onOptions({ bold }))}
          {opacity}
          {hint('hintText')}
        </>
      );
      break;
    default:
      content = (
        <>
          <div className='ft-image-shapes'>
            {SHAPE_TOOLS.map((id) => (
              <Tooltip key={id} label={`${t(`image.tools.${id}`, {})} (${TOOL_SHORTCUTS[id]})`}>
                <ActionIcon
                  size='md'
                  variant={tool === id ? 'filled' : 'subtle'}
                  color={tool === id ? undefined : 'gray'}
                  aria-label={t(`image.tools.${id}`, {})}
                  aria-pressed={tool === id}
                  onClick={() => props.onTool(id)}
                >
                  <FontAwesomeIcon icon={TOOL_ICONS[id]} />
                </ActionIcon>
              </Tooltip>
            ))}
          </div>
          {color}
          {slider(
            t('image.options.strokeWidth', {}),
            options.strokeWidth,
            1,
            60,
            (value) => onOptions({ strokeWidth: value }),
            ' px',
          )}
          {tool === 'rect' &&
            slider(
              t('image.options.cornerRadius', {}),
              options.cornerRadius,
              0,
              100,
              (value) => onOptions({ cornerRadius: value }),
              ' px',
            )}
          {opacity}
          {(tool === 'rect' || tool === 'ellipse') &&
            toggle(t('image.options.fill', {}), options.fill, (fill) => onOptions({ fill }))}
          {toggle(t('image.options.dashed', {}), options.dashed, (dashed) => onOptions({ dashed }))}
        </>
      );
  }

  return (
    <>
      <Text size='sm' fw={600} className='ft-image-tool-title'>
        {t(`image.tools.${tool}`, {})}
      </Text>
      {content}
    </>
  );
}
