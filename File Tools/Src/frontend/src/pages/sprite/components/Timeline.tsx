import {
  faAnglesLeft,
  faAnglesRight,
  faArrowDown,
  faArrowLeft,
  faArrowRight,
  faArrowsLeftRight,
  faArrowUp,
  faBorderNone,
  faCaretDown,
  faCaretRight,
  faChevronLeft,
  faChevronRight,
  faClock,
  faClone,
  faCopy,
  faEllipsisVertical,
  faEraser,
  faEye,
  faEyeSlash,
  faFolder,
  faGhost,
  faLayerGroup,
  faLink,
  faLinkSlash,
  faLock,
  faLockOpen,
  faObjectGroup,
  faPaste,
  faPause,
  faPen,
  faPlay,
  faPlus,
  faRightLeft,
  faScissors,
  faTableCells,
  faTag,
  faTrash,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { type MouseEvent, useRef, useState } from 'react';
import ActionIcon from '@/elements/buttons/ActionIcon.tsx';
import Button from '@/elements/buttons/Button.tsx';
import UnstyledButton from '@/elements/buttons/UnstyledButton.tsx';
import NumberInput from '@/elements/input/NumberInput.tsx';
import Select from '@/elements/input/Select.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import { type ContextMenuItem, useContextMenu } from '@/elements/overlays/ContextMenu.tsx';
import Menu from '@/elements/overlays/Menu.tsx';
import Popover from '@/elements/overlays/Popover.tsx';
import Tooltip from '@/elements/overlays/Tooltip.tsx';
import Text from '@/elements/typography/Text.tsx';
import { useExtTranslations } from '../../../translations.ts';
import type { Sprite, Tag, TagDirection } from '../lib/model.ts';
import { childrenOf, isSolo } from '../lib/ops.ts';
import { hasPixelClip } from '../lib/pixelClipboard.ts';

const TAG_DIRECTIONS: TagDirection[] = ['forward', 'reverse', 'pingpong', 'pingpong-reverse'];

export interface TimelineProps {
  sprite: Sprite;
  frame: number;
  layer: number;
  range: [number, number];
  playing: boolean;
  onion: boolean;
  loopTag: number;
  readOnly: boolean;
  onPick: (layer: number | null, frame: number | null, extend: boolean) => void;
  onPlay: () => void;
  onStep: (to: 'first' | 'prev' | 'next' | 'last') => void;
  onAddFrame: (copy: boolean) => void;
  onRemoveFrame: () => void;
  onMoveFrame: (direction: 1 | -1) => void;
  onDuration: (ms: number) => void;
  onToggleOnion: () => void;
  onLoopTag: (index: number) => void;
  onAddTag: () => void;
  onTag: (index: number, tag: Tag | null) => void;
  onToggleLink: () => void;
  onLayerChange: (
    index: number,
    patch: { visible?: boolean; locked?: boolean; collapsed?: boolean; name?: string },
  ) => void;
  onAddLayer: () => void;
  onAddTilemap: () => void;
  onAddGroup: () => void;
  onDuplicateLayer: () => void;
  onRemoveLayer: () => void;
  onMoveLayer: (direction: 1 | -1) => void;
  onMergeDown: () => void;
  onConvertLayer: () => void;
  onMenuPick: (layer: number | null, frame: number | null) => void;
  onPickRange: (from: number, to: number) => void;
  onPlayTag: (index: number) => void;
  onSoloLayer: (index: number) => void;
  onSelectDrawn: () => void;
  onCopy: (cut: boolean) => void;
  onPaste: () => void;
  onClearCel: () => void;
  onReverseFrames: () => void;
  onDurationForAll: () => void;
}

function visibleRows(sprite: Sprite) {
  const hidden = new Set<number>();
  sprite.layers.forEach((layer, index) => {
    if (layer.kind === 'group' && layer.collapsed) {
      for (const child of childrenOf(sprite, index)) hidden.add(child);
    }
  });

  return sprite.layers
    .map((_, index) => index)
    .filter((index) => !hidden.has(index))
    .reverse();
}

function TagEditor({ tag, onChange }: { tag: Tag; onChange: (tag: Tag | null) => void }) {
  const { t } = useExtTranslations();
  return (
    <div className='ft-sprite-tag-editor'>
      <TextInput
        size='xs'
        label={t('sprite.tags.name', {})}
        value={tag.name}
        onChange={(event) => onChange({ ...tag, name: event.currentTarget.value })}
      />
      <Select
        size='xs'
        label={t('sprite.tags.direction', {})}
        value={tag.direction}
        data={TAG_DIRECTIONS.map((value) => ({ value, label: t(`sprite.tags.directions.${value}`, {}) }))}
        onChange={(value) => value && onChange({ ...tag, direction: value as TagDirection })}
        comboboxProps={{ withinPortal: false }}
      />
      <TextInput
        size='xs'
        label={t('sprite.tags.color', {})}
        value={tag.color}
        onChange={(event) => {
          const value = event.currentTarget.value.trim();
          if (/^#[0-9a-f]{6}$/i.test(value)) {
            onChange({ ...tag, color: value.toLowerCase() });
          }
        }}
      />
      <Text size='xs' c='dimmed'>
        {t('sprite.tags.frames', { from: tag.from + 1, to: tag.to + 1 })}
      </Text>
      <Button
        size='compact-sm'
        variant='default'
        color='red'
        leftSection={<FontAwesomeIcon icon={faTrash} />}
        onClick={() => onChange(null)}
      >
        {t('sprite.tags.delete', {})}
      </Button>
    </div>
  );
}

export default function Timeline(props: TimelineProps) {
  const { sprite, frame, layer: activeLayer, range, readOnly } = props;
  const { t } = useExtTranslations();
  const [renaming, setRenaming] = useState<number | null>(null);
  const [draft, setDraft] = useState('');
  const rows = visibleRows(sprite);
  const frames = sprite.frames.map((_, index) => index);
  const current = sprite.layers[activeLayer];
  const cel = current?.cels[frame] ?? null;
  const linked = !!cel && frame > 0 && current.cels[frame - 1] === cel;
  const animated = sprite.frames.length > 1;
  const inRange = (index: number) => index >= Math.min(...range) && index <= Math.max(...range);
  const contextMenu = useContextMenu();
  const latest = useRef(props);
  latest.current = props;
  const run = (action: (current: TimelineProps) => void) => () => action(latest.current);
  const shortcut = (keys: string) => (
    <Text size='xs' c='dimmed'>
      {keys}
    </Text>
  );

  const openMenu = (
    event: MouseEvent,
    items: ContextMenuItem[],
    layerIndex: number | null,
    frameIndex: number | null,
  ) => {
    if ((event.target as HTMLElement).closest('input')) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    props.onMenuPick(layerIndex, frameIndex);
    contextMenu.showMenu(event.clientX, event.clientY, items);
  };

  const layerItems = (index: number): ContextMenuItem[] => {
    const layer = sprite.layers[index];
    const group = layer.kind === 'group';
    return [
      {
        type: 'action',
        icon: faPen,
        label: t('sprite.contextMenu.rename', {}),
        hidden: readOnly,
        onClick: () => {
          setDraft(layer.name);
          setRenaming(index);
        },
      },
      {
        type: 'action',
        icon: layer.visible ? faEyeSlash : faEye,
        label: layer.visible ? t('sprite.layers.hide', {}) : t('sprite.layers.show', {}),
        onClick: run((current) => current.onLayerChange(index, { visible: !layer.visible })),
      },
      {
        type: 'action',
        icon: faEye,
        label: isSolo(sprite, index) ? t('sprite.contextMenu.showAll', {}) : t('sprite.contextMenu.showOnly', {}),
        disabled: sprite.layers.length < 2,
        onClick: run((current) => current.onSoloLayer(index)),
      },
      {
        type: 'action',
        icon: layer.locked ? faLockOpen : faLock,
        label: layer.locked ? t('sprite.layers.unlock', {}) : t('sprite.layers.lock', {}),
        hidden: readOnly,
        onClick: run((current) => current.onLayerChange(index, { locked: !layer.locked })),
      },
      {
        type: 'action',
        icon: layer.collapsed ? faCaretRight : faCaretDown,
        label: layer.collapsed ? t('sprite.layers.expand', {}) : t('sprite.layers.collapse', {}),
        hidden: !group,
        onClick: run((current) => current.onLayerChange(index, { collapsed: !layer.collapsed })),
      },
      {
        type: 'action',
        icon: faBorderNone,
        label: t('sprite.contextMenu.selectDrawn', {}),
        hidden: group,
        onClick: run((current) => current.onSelectDrawn()),
      },
      { type: 'divider', hidden: readOnly },
      {
        type: 'action',
        icon: faPlus,
        label: t('sprite.contextMenu.new', {}),
        hidden: readOnly,
        items: [
          {
            type: 'action',
            icon: faLayerGroup,
            label: t('sprite.layers.addImage', {}),
            onClick: run((current) => current.onAddLayer()),
          },
          {
            type: 'action',
            icon: faTableCells,
            label: t('sprite.layers.addTilemap', {}),
            onClick: run((current) => current.onAddTilemap()),
          },
          {
            type: 'action',
            icon: faFolder,
            label: t('sprite.layers.addGroup', {}),
            onClick: run((current) => current.onAddGroup()),
          },
        ],
      },
      {
        type: 'action',
        icon: faClone,
        label: t('sprite.layers.duplicate', {}),
        hidden: readOnly,
        disabled: group,
        onClick: run((current) => current.onDuplicateLayer()),
      },
      {
        type: 'action',
        icon: faObjectGroup,
        label: t('sprite.layers.mergeDown', {}),
        hidden: readOnly,
        disabled: index < 1 || group,
        onClick: run((current) => current.onMergeDown()),
      },
      {
        type: 'action',
        icon: faTableCells,
        label: t('sprite.layers.convert', {}),
        hidden: readOnly || layer.kind !== 'image',
        onClick: run((current) => current.onConvertLayer()),
      },
      {
        type: 'action',
        icon: faArrowUp,
        label: t('sprite.layers.moveUp', {}),
        hidden: readOnly,
        onClick: run((current) => current.onMoveLayer(1)),
      },
      {
        type: 'action',
        icon: faArrowDown,
        label: t('sprite.layers.moveDown', {}),
        hidden: readOnly,
        onClick: run((current) => current.onMoveLayer(-1)),
      },
      { type: 'divider', hidden: readOnly },
      {
        type: 'action',
        icon: faTrash,
        label: t('sprite.layers.remove', {}),
        color: 'red',
        hidden: readOnly,
        onClick: run((current) => current.onRemoveLayer()),
      },
    ];
  };

  const frameItems = (index: number): ContextMenuItem[] => {
    const [from, to] = [Math.min(...range), Math.max(...range)];
    const picked = from !== to && index >= from && index <= to ? to - from + 1 : 1;
    const last = sprite.frames.length - 1;
    return [
      {
        type: 'action',
        icon: faClone,
        label: t('sprite.contextMenu.newFrame', {}),
        rightSection: shortcut('Alt+N'),
        hidden: readOnly,
        onClick: run((current) => current.onAddFrame(true)),
      },
      {
        type: 'action',
        icon: faPlus,
        label: t('sprite.contextMenu.newEmptyFrame', {}),
        hidden: readOnly,
        onClick: run((current) => current.onAddFrame(false)),
      },
      {
        type: 'action',
        icon: faArrowLeft,
        label: t('sprite.timeline.moveLeft', {}),
        hidden: readOnly,
        disabled: index === 0,
        onClick: run((current) => current.onMoveFrame(-1)),
      },
      {
        type: 'action',
        icon: faArrowRight,
        label: t('sprite.timeline.moveRight', {}),
        hidden: readOnly,
        disabled: index === last,
        onClick: run((current) => current.onMoveFrame(1)),
      },
      {
        type: 'action',
        icon: faRightLeft,
        label: t('sprite.contextMenu.reverse', { count: picked }),
        hidden: readOnly || picked < 2,
        onClick: run((current) => current.onReverseFrames()),
      },
      {
        type: 'action',
        icon: faClock,
        label: t('sprite.contextMenu.sameTime', { ms: sprite.frames[index].duration }),
        hidden: readOnly || last < 1,
        onClick: run((current) => current.onDurationForAll()),
      },
      {
        type: 'action',
        icon: faTag,
        label: picked > 1 ? t('sprite.contextMenu.tagFrames', { count: picked }) : t('sprite.contextMenu.newTag', {}),
        hidden: readOnly,
        onClick: run((current) => current.onAddTag()),
      },
      {
        type: 'action',
        icon: faArrowsLeftRight,
        label: t('sprite.contextMenu.pickAll', {}),
        hidden: last < 1,
        onClick: run((current) => current.onPickRange(0, last)),
      },
      { type: 'divider', hidden: readOnly },
      {
        type: 'action',
        icon: faTrash,
        label:
          picked > 1 ? t('sprite.contextMenu.deleteFrames', { count: picked }) : t('sprite.timeline.removeFrame', {}),
        color: 'red',
        hidden: readOnly,
        disabled: last < 1 || picked > last,
        onClick: run((current) => current.onRemoveFrame()),
      },
    ];
  };

  const celItems = (index: number, frameIndex: number): ContextMenuItem[] => {
    const layer = sprite.layers[index];
    if (layer.kind === 'group') {
      return layerItems(index);
    }

    const item = layer.cels[frameIndex];
    const linkedHere = !!item && frameIndex > 0 && layer.cels[frameIndex - 1] === item;
    return [
      {
        type: 'action',
        icon: faCopy,
        label: t('sprite.contextMenu.copy', {}),
        rightSection: shortcut('Ctrl+C'),
        disabled: !item,
        onClick: run((current) => current.onCopy(false)),
      },
      {
        type: 'action',
        icon: faScissors,
        label: t('sprite.contextMenu.cut', {}),
        rightSection: shortcut('Ctrl+X'),
        hidden: readOnly,
        disabled: !item || layer.locked,
        onClick: run((current) => current.onCopy(true)),
      },
      {
        type: 'action',
        icon: faPaste,
        label: t('sprite.contextMenu.paste', {}),
        rightSection: shortcut('Ctrl+V'),
        hidden: readOnly,
        disabled: !hasPixelClip() || layer.kind !== 'image' || layer.locked,
        onClick: run((current) => current.onPaste()),
      },
      {
        type: 'action',
        icon: faBorderNone,
        label: t('sprite.contextMenu.selectDrawn', {}),
        disabled: !item,
        onClick: run((current) => current.onSelectDrawn()),
      },
      { type: 'divider', hidden: readOnly },
      {
        type: 'action',
        icon: linkedHere ? faLinkSlash : faLink,
        label: linkedHere ? t('sprite.contextMenu.unlink', {}) : t('sprite.contextMenu.link', {}),
        hidden: readOnly,
        disabled: frameIndex === 0,
        onClick: run((current) => current.onToggleLink()),
      },
      {
        type: 'action',
        icon: faEraser,
        label: t('sprite.contextMenu.clear', {}),
        color: 'red',
        hidden: readOnly,
        disabled: !item || layer.locked,
        onClick: run((current) => current.onClearCel()),
      },
    ];
  };

  const tagItems = (index: number): ContextMenuItem[] => {
    const tag = sprite.tags[index];
    return [
      {
        type: 'action',
        icon: faPlay,
        label: t('sprite.contextMenu.playTag', {}),
        onClick: run((current) => current.onPlayTag(index)),
      },
      {
        type: 'action',
        icon: faArrowsLeftRight,
        label: t('sprite.contextMenu.pickTag', {}),
        onClick: run((current) => current.onPickRange(tag.from, tag.to)),
      },
      { type: 'divider', hidden: readOnly },
      {
        type: 'action',
        icon: faTrash,
        label: t('sprite.tags.delete', {}),
        color: 'red',
        hidden: readOnly,
        onClick: run((current) => current.onTag(index, null)),
      },
    ];
  };

  const icon = (
    label: string,
    iconDef: Parameters<typeof FontAwesomeIcon>[0]['icon'],
    onClick: () => void,
    options: { disabled?: boolean; active?: boolean } = {},
  ) => (
    <Tooltip label={label}>
      <ActionIcon
        size='sm'
        variant={options.active ? 'filled' : 'subtle'}
        color={options.active ? undefined : 'gray'}
        aria-label={label}
        aria-pressed={options.active}
        disabled={options.disabled}
        onClick={onClick}
      >
        <FontAwesomeIcon icon={iconDef} />
      </ActionIcon>
    </Tooltip>
  );

  return (
    <div className='ft-sprite-timeline'>
      <div className='ft-sprite-timeline-bar'>
        {animated && (
          <>
            <div className='ft-sprite-timeline-group'>
              {icon(t('sprite.timeline.previous', {}), faChevronLeft, () => props.onStep('prev'))}
              {icon(
                props.playing ? t('sprite.timeline.pause', {}) : t('sprite.timeline.play', {}),
                props.playing ? faPause : faPlay,
                props.onPlay,
                {
                  active: props.playing,
                },
              )}
              {icon(t('sprite.timeline.next', {}), faChevronRight, () => props.onStep('next'))}
            </div>
            <Text size='xs' className='ft-sprite-timeline-position'>
              {t('sprite.timeline.position', { frame: frame + 1, total: sprite.frames.length })}
            </Text>
            <NumberInput
              size='xs'
              className='ft-sprite-duration'
              aria-label={t('sprite.timeline.duration', {})}
              min={1}
              max={65535}
              suffix=' ms'
              value={sprite.frames[frame]?.duration ?? 100}
              disabled={readOnly}
              onChange={(value) => typeof value === 'number' && value >= 1 && props.onDuration(value)}
            />
          </>
        )}
        <div className='ft-sprite-timeline-group'>
          {animated ? (
            icon(t('sprite.timeline.addFrame', {}), faClone, () => props.onAddFrame(true), { disabled: readOnly })
          ) : (
            <Button
              size='compact-xs'
              variant='default'
              leftSection={<FontAwesomeIcon icon={faClone} />}
              disabled={readOnly}
              onClick={() => props.onAddFrame(true)}
            >
              {t('sprite.contextMenu.newFrame', {})}
            </Button>
          )}
          {animated && icon(t('sprite.timeline.onion', {}), faGhost, props.onToggleOnion, { active: props.onion })}
          <Menu position='bottom-start' withinPortal>
            <Menu.Target>
              <ActionIcon size='sm' variant='subtle' color='gray' aria-label={t('sprite.timeline.more', {})}>
                <FontAwesomeIcon icon={faEllipsisVertical} />
              </ActionIcon>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Item
                leftSection={<FontAwesomeIcon icon={faPlus} />}
                disabled={readOnly}
                onClick={() => props.onAddFrame(false)}
              >
                {t('sprite.timeline.addEmptyFrame', {})}
              </Menu.Item>
              <Menu.Item leftSection={<FontAwesomeIcon icon={faTag} />} disabled={readOnly} onClick={props.onAddTag}>
                {t('sprite.contextMenu.newTag', {})}
              </Menu.Item>
              <Menu.Divider />
              <Menu.Item
                leftSection={<FontAwesomeIcon icon={faArrowLeft} />}
                disabled={readOnly || frame === 0}
                onClick={() => props.onMoveFrame(-1)}
              >
                {t('sprite.timeline.moveLeft', {})}
              </Menu.Item>
              <Menu.Item
                leftSection={<FontAwesomeIcon icon={faArrowRight} />}
                disabled={readOnly || frame === sprite.frames.length - 1}
                onClick={() => props.onMoveFrame(1)}
              >
                {t('sprite.timeline.moveRight', {})}
              </Menu.Item>
              <Menu.Item
                leftSection={<FontAwesomeIcon icon={linked ? faLinkSlash : faLink} />}
                disabled={readOnly || frame === 0 || current?.kind === 'group'}
                onClick={props.onToggleLink}
              >
                {linked ? t('sprite.contextMenu.unlink', {}) : t('sprite.contextMenu.link', {})}
              </Menu.Item>
              <Menu.Divider />
              <Menu.Item
                leftSection={<FontAwesomeIcon icon={faAnglesLeft} />}
                disabled={!animated}
                onClick={() => props.onStep('first')}
              >
                {t('sprite.timeline.first', {})}
              </Menu.Item>
              <Menu.Item
                leftSection={<FontAwesomeIcon icon={faAnglesRight} />}
                disabled={!animated}
                onClick={() => props.onStep('last')}
              >
                {t('sprite.timeline.last', {})}
              </Menu.Item>
              <Menu.Divider />
              <Menu.Item
                color='red'
                leftSection={<FontAwesomeIcon icon={faTrash} />}
                disabled={readOnly || !animated}
                onClick={props.onRemoveFrame}
              >
                {t('sprite.timeline.removeFrame', {})}
              </Menu.Item>
            </Menu.Dropdown>
          </Menu>
        </div>
        {sprite.tags.length > 0 && (
          <Select
            size='xs'
            className='ft-sprite-loop'
            aria-label={t('sprite.timeline.loop', {})}
            value={String(props.loopTag)}
            data={[
              { value: '-1', label: t('sprite.timeline.allFrames', {}) },
              ...sprite.tags.map((tag, index) => ({
                value: String(index),
                label: tag.name || t('sprite.tags.untitled', {}),
              })),
            ]}
            onChange={(value) => value !== null && props.onLoopTag(Number(value))}
          />
        )}
      </div>

      <div className='ft-sprite-timeline-body'>
        <div className='ft-sprite-grid' style={{ gridTemplateColumns: `13rem repeat(${frames.length}, 1.6rem)` }}>
          <div className='ft-sprite-corner'>
            <Menu position='bottom-start' withinPortal>
              <Menu.Target>
                <Button
                  size='compact-xs'
                  variant='default'
                  leftSection={<FontAwesomeIcon icon={faPlus} />}
                  disabled={readOnly}
                >
                  {t('sprite.layers.add', {})}
                </Button>
              </Menu.Target>
              <Menu.Dropdown>
                <Menu.Item leftSection={<FontAwesomeIcon icon={faLayerGroup} />} onClick={props.onAddLayer}>
                  {t('sprite.layers.addImage', {})}
                </Menu.Item>
                <Menu.Item leftSection={<FontAwesomeIcon icon={faTableCells} />} onClick={props.onAddTilemap}>
                  {t('sprite.layers.addTilemap', {})}
                </Menu.Item>
                <Menu.Item leftSection={<FontAwesomeIcon icon={faFolder} />} onClick={props.onAddGroup}>
                  {t('sprite.layers.addGroup', {})}
                </Menu.Item>
              </Menu.Dropdown>
            </Menu>
            <div className='ft-sprite-layer-tools'>
              <Menu position='bottom-end' withinPortal>
                <Menu.Target>
                  <ActionIcon
                    size='sm'
                    variant='subtle'
                    color='gray'
                    aria-label={t('sprite.layers.more', {})}
                    disabled={readOnly}
                  >
                    <FontAwesomeIcon icon={faEllipsisVertical} />
                  </ActionIcon>
                </Menu.Target>
                <Menu.Dropdown>
                  <Menu.Item onClick={() => props.onMoveLayer(1)}>{t('sprite.layers.moveUp', {})}</Menu.Item>
                  <Menu.Item onClick={() => props.onMoveLayer(-1)}>{t('sprite.layers.moveDown', {})}</Menu.Item>
                  <Menu.Divider />
                  <Menu.Item onClick={props.onDuplicateLayer} disabled={current?.kind === 'group'}>
                    {t('sprite.layers.duplicate', {})}
                  </Menu.Item>
                  <Menu.Item onClick={props.onMergeDown} disabled={activeLayer < 1 || current?.kind === 'group'}>
                    {t('sprite.layers.mergeDown', {})}
                  </Menu.Item>
                  <Menu.Item onClick={props.onConvertLayer} disabled={current?.kind !== 'image'}>
                    {t('sprite.layers.convert', {})}
                  </Menu.Item>
                  <Menu.Divider />
                  <Menu.Item color='red' onClick={props.onRemoveLayer}>
                    {t('sprite.layers.remove', {})}
                  </Menu.Item>
                </Menu.Dropdown>
              </Menu>
            </div>
          </div>
          {frames.map((index) => (
            <UnstyledButton
              key={index}
              className='ft-sprite-frame-head'
              data-current={index === frame}
              data-range={inRange(index) && range[0] !== range[1]}
              title={t('sprite.timeline.frameTitle', { frame: index + 1, ms: sprite.frames[index].duration })}
              onClick={(event) => props.onPick(null, index, event.shiftKey)}
              onContextMenu={(event) => openMenu(event, frameItems(index), null, index)}
            >
              {index + 1}
            </UnstyledButton>
          ))}

          {sprite.tags.length > 0 && (
            <>
              <Text size='xs' c='dimmed' className='ft-sprite-tags-label'>
                {t('sprite.tags.title', {})}
              </Text>
              <div className='ft-sprite-tags' style={{ gridColumn: `2 / span ${frames.length}` }}>
                {sprite.tags.map((tag, index) => (
                  <Popover key={`${tag.name}-${index}`} position='bottom' withinPortal shadow='md' disabled={readOnly}>
                    <Popover.Target>
                      <UnstyledButton
                        className='ft-sprite-tag'
                        onContextMenu={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          contextMenu.showMenu(event.clientX, event.clientY, tagItems(index));
                        }}
                        style={{
                          left: `calc(${tag.from} * 1.6rem)`,
                          width: `calc(${tag.to - tag.from + 1} * 1.6rem - 2px)`,
                          top: `calc(${index % 3} * 0.95rem)`,
                          borderColor: tag.color,
                        }}
                      >
                        <span style={{ background: tag.color }} />
                        {tag.name || t('sprite.tags.untitled', {})}
                      </UnstyledButton>
                    </Popover.Target>
                    <Popover.Dropdown>
                      <TagEditor tag={tag} onChange={(next) => props.onTag(index, next)} />
                    </Popover.Dropdown>
                  </Popover>
                ))}
              </div>
            </>
          )}

          {rows.map((index) => {
            const layer = sprite.layers[index];
            const kindIcon = layer.kind === 'tilemap' ? faTableCells : layer.kind === 'group' ? faFolder : null;
            return [
              <div
                key={`${layer.id}-name`}
                className='ft-sprite-layer'
                data-active={index === activeLayer}
                data-hidden={!layer.visible}
                style={{ paddingLeft: `${0.25 + layer.level * 0.9}rem` }}
                onContextMenu={(event) => openMenu(event, layerItems(index), index, null)}
              >
                <ActionIcon
                  size='xs'
                  variant='subtle'
                  color='gray'
                  aria-label={layer.visible ? t('sprite.layers.hide', {}) : t('sprite.layers.show', {})}
                  onClick={() => props.onLayerChange(index, { visible: !layer.visible })}
                >
                  <FontAwesomeIcon icon={layer.visible ? faEye : faEyeSlash} />
                </ActionIcon>
                <ActionIcon
                  size='xs'
                  variant='subtle'
                  color='gray'
                  aria-label={layer.locked ? t('sprite.layers.unlock', {}) : t('sprite.layers.lock', {})}
                  onClick={() => props.onLayerChange(index, { locked: !layer.locked })}
                >
                  <FontAwesomeIcon icon={layer.locked ? faLock : faLockOpen} />
                </ActionIcon>
                {layer.kind === 'group' && (
                  <ActionIcon
                    size='xs'
                    variant='subtle'
                    color='gray'
                    aria-label={layer.collapsed ? t('sprite.layers.expand', {}) : t('sprite.layers.collapse', {})}
                    onClick={() => props.onLayerChange(index, { collapsed: !layer.collapsed })}
                  >
                    <FontAwesomeIcon icon={layer.collapsed ? faCaretRight : faCaretDown} />
                  </ActionIcon>
                )}
                {kindIcon && <FontAwesomeIcon className='ft-sprite-layer-kind' icon={kindIcon} />}
                {renaming === index ? (
                  <TextInput
                    size='xs'
                    className='ft-sprite-layer-rename'
                    value={draft}
                    autoFocus
                    onChange={(event) => setDraft(event.currentTarget.value)}
                    onBlur={() => {
                      if (draft.trim()) {
                        props.onLayerChange(index, { name: draft.trim() });
                      }
                      setRenaming(null);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.currentTarget.blur();
                      }
                      if (event.key === 'Escape') {
                        setRenaming(null);
                      }
                    }}
                  />
                ) : (
                  <UnstyledButton
                    className='ft-sprite-layer-name'
                    title={t('sprite.layers.rename', {})}
                    onClick={() => props.onPick(index, null, false)}
                    onDoubleClick={() => {
                      if (readOnly) {
                        return;
                      }

                      setDraft(layer.name);
                      setRenaming(index);
                    }}
                  >
                    {layer.name}
                  </UnstyledButton>
                )}
              </div>,
              ...frames.map((frameIndex) => {
                const item = layer.cels[frameIndex];
                const before = frameIndex > 0 && item && layer.cels[frameIndex - 1] === item;
                const after = frameIndex < frames.length - 1 && item && layer.cels[frameIndex + 1] === item;
                return (
                  <UnstyledButton
                    key={`${layer.id}-${frameIndex}`}
                    className='ft-sprite-cel'
                    data-current={frameIndex === frame}
                    data-active={index === activeLayer}
                    data-range={inRange(frameIndex) && range[0] !== range[1]}
                    aria-label={t('sprite.timeline.celLabel', { layer: layer.name, frame: frameIndex + 1 })}
                    onClick={(event) => props.onPick(index, frameIndex, event.shiftKey)}
                    onContextMenu={(event) => openMenu(event, celItems(index, frameIndex), index, frameIndex)}
                  >
                    {layer.kind !== 'group' && (
                      <span
                        className='ft-sprite-cel-dot'
                        data-filled={!!item && (item.kind === 'image' || item.tiles.some((tile) => tile !== 0))}
                        data-link-before={!!before}
                        data-link-after={!!after}
                      />
                    )}
                  </UnstyledButton>
                );
              }),
            ];
          })}
        </div>
      </div>
    </div>
  );
}
