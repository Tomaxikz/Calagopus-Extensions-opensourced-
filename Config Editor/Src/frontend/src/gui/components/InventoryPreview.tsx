import {
  DndContext,
  type DragEndEvent,
  DragOverlay,
  type DragStartEvent,
  MouseSensor,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import { memo, useCallback, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import type { GuiItem, GuiMenu, TextFormat } from '../../types/menu.ts';
import { iconUrls, materialLabel } from '../materials.ts';
import { inventorySize } from '../model.ts';
import { DEFAULT_LORE_COLOR, DEFAULT_NAME_COLOR } from '../text.ts';
import McText from './McText.tsx';
import '../gui.css';

const failedIcons = new Set<string>();

function tileColor(material: string): string {
  let hash = 0;
  for (let index = 0; index < material.length; index++) {
    hash = (hash * 31 + material.charCodeAt(index)) | 0;
  }

  return `hsl(${Math.abs(hash) % 360} 45% 42%)`;
}

export function ItemIcon({ material }: { material: string }) {
  return <IconImage key={material} material={material} />;
}

function IconImage({ material }: { material: string }) {
  const [urls] = useState(() => iconUrls(material).filter((url) => !failedIcons.has(url)));
  const [index, setIndex] = useState(0);
  const url = urls[index];

  if (!url || material.trim() === '') {
    const label = material.startsWith('head:') ? 'H' : (material.trim().charAt(0) || '?').toUpperCase();

    return (
      <span className='cegui-tile' style={{ background: tileColor(material) }}>
        {label}
      </span>
    );
  }

  return (
    <img
      key={url}
      src={url}
      alt=''
      draggable={false}
      loading='lazy'
      onError={() => {
        failedIcons.add(url);
        setIndex((current) => current + 1);
      }}
    />
  );
}

interface SlotCellProps {
  readOnly: boolean;
  slot: number;
  item: GuiItem | null;
  itemIndex: number;
  selected: boolean;
  related: boolean;
  onActivate: (slot: number, itemIndex: number, shift: boolean) => void;
  onHover: (slot: number | null, event?: React.MouseEvent) => void;
}

const SlotCell = memo(function SlotCell({
  readOnly,
  slot,
  item,
  itemIndex,
  selected,
  related,
  onActivate,
  onHover,
}: SlotCellProps) {
  const drag = useDraggable({ id: `slot-${slot}`, data: { slot, itemIndex }, disabled: readOnly || item === null });
  const drop = useDroppable({ id: `drop-${slot}`, data: { slot } });

  return (
    <button
      type='button'
      ref={(node) => {
        drag.setNodeRef(node);
        drop.setNodeRef(node);
      }}
      className='cegui-slot'
      data-selected={selected}
      data-multi={related && !selected}
      data-over={drop.isOver && !drag.isDragging}
      data-dragging={drag.isDragging}
      aria-label={item ? `Slot ${slot}: ${item.name || item.material}` : `Empty slot ${slot}`}
      onClick={(event) => onActivate(slot, itemIndex, event.shiftKey)}
      onMouseEnter={(event) => onHover(slot, event)}
      onMouseMove={(event) => onHover(slot, event)}
      onMouseLeave={() => onHover(null)}
      {...drag.attributes}
      {...drag.listeners}
    >
      {item && (
        <span className='cegui-item'>
          <ItemIcon material={item.material} />
          {item.glow && <span className='cegui-glint' />}
        </span>
      )}
      {item && item.amount > 1 && <span className='cegui-count'>{item.amount}</span>}
    </button>
  );
});

interface InventoryPreviewProps {
  readOnly: boolean;
  menu: GuiMenu;
  selectedIndex: number | null;
  multiSlot: boolean;
  onSelect: (index: number | null, emptySlot: number | null) => void;
  onMove: (itemIndex: number, from: number, to: number) => void;
  onToggleSlot: (itemIndex: number, slot: number) => void;
}

function topItemPerSlot(items: GuiItem[]): Map<number, number> {
  const best = new Map<number, number>();
  items.forEach((item, index) => {
    const rank = item.priority ?? Number.MAX_SAFE_INTEGER;
    for (const slot of item.slots) {
      const current = best.get(slot);
      if (current === undefined || rank < (items[current].priority ?? Number.MAX_SAFE_INTEGER)) {
        best.set(slot, index);
      }
    }
  });

  return best;
}

export function ItemTooltip({
  item,
  format,
  className,
  style,
}: {
  item: GuiItem;
  format: TextFormat;
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <div className={`cegui-tip${className ? ` ${className}` : ''}`} style={style}>
      <div className='cegui-tip-line'>
        <McText
          value={item.name === '' ? materialLabel(item.material) : item.name}
          format={format}
          fallbackColor={DEFAULT_NAME_COLOR}
        />
      </div>
      {item.lore.map((line, index) => (
        <div key={`${index}:${line}`} className='cegui-tip-line'>
          <McText value={line} format={format} fallbackColor={DEFAULT_LORE_COLOR} />
        </div>
      ))}
    </div>
  );
}

export default function InventoryPreview({
  readOnly,
  menu,
  selectedIndex,
  multiSlot,
  onSelect,
  onMove,
  onToggleSlot,
}: InventoryPreviewProps) {
  const size = inventorySize(menu);
  const columns = menu.inventoryType === 'hopper' ? 5 : menu.inventoryType === 'chest' ? 9 : 3;
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } }),
  );
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [hover, setHover] = useState<{ slot: number; x: number; y: number } | null>(null);

  const placement = useMemo(() => topItemPerSlot(menu.items), [menu.items]);
  const selectedSlots = useMemo(
    () => new Set(selectedIndex !== null ? (menu.items[selectedIndex]?.slots ?? []) : []),
    [menu.items, selectedIndex],
  );
  const outside = useMemo(
    () => menu.items.reduce((count, item) => count + item.slots.filter((slot) => slot >= size || slot < 0).length, 0),
    [menu.items, size],
  );

  const onActivate = useCallback(
    (slot: number, itemIndex: number, shift: boolean) => {
      if (!readOnly && shift && multiSlot && selectedIndex !== null) {
        onToggleSlot(selectedIndex, slot);
        return;
      }

      if (itemIndex >= 0) {
        onSelect(itemIndex, null);
      } else {
        onSelect(null, slot);
      }
    },
    [readOnly, multiSlot, selectedIndex, onSelect, onToggleSlot],
  );

  const onHover = useCallback((slot: number | null, event?: React.MouseEvent) => {
    if (slot === null || !event) {
      setHover(null);
    } else {
      setHover({ slot, x: event.clientX, y: event.clientY });
    }
  }, []);

  const onDragStart = (event: DragStartEvent) => {
    setHover(null);
    const index = event.active.data.current?.itemIndex;
    setDragIndex(typeof index === 'number' ? index : null);
  };

  const onDragEnd = (event: DragEndEvent) => {
    setDragIndex(null);

    const source = event.active.data.current;
    const from = source?.slot;
    const index = source?.itemIndex;
    const to = event.over?.data.current?.slot;
    if (typeof from !== 'number' || typeof to !== 'number' || typeof index !== 'number') {
      return;
    }

    if (!readOnly && from !== to) {
      onMove(index, from, to);
    }
  };

  const hoverItem = hover ? (menu.items[placement.get(hover.slot) ?? -1] ?? null) : null;
  const dragItem = dragIndex !== null ? (menu.items[dragIndex] ?? null) : null;

  return (
    <DndContext
      sensors={sensors}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragCancel={() => setDragIndex(null)}
    >
      <div className='cegui-chest'>
        <div className='cegui-chest-title'>
          {menu.title === '' ? (
            <span style={{ opacity: 0.5 }}>Untitled</span>
          ) : (
            <McText value={menu.title} format={menu.textFormat} fallbackColor='#404040' />
          )}
        </div>
        <div className='cegui-grid' style={{ gridTemplateColumns: `repeat(${columns}, var(--slot))` }}>
          {Array.from({ length: size }, (_, slot) => {
            const itemIndex = placement.get(slot) ?? -1;

            return (
              <SlotCell
                key={slot}
                readOnly={readOnly}
                slot={slot}
                item={itemIndex >= 0 ? menu.items[itemIndex] : null}
                itemIndex={itemIndex}
                selected={itemIndex >= 0 && itemIndex === selectedIndex}
                related={selectedSlots.has(slot)}
                onActivate={onActivate}
                onHover={onHover}
              />
            );
          })}
        </div>
      </div>
      {outside > 0 && <div className='cegui-dim'>{outside} slot assignment(s) are outside this inventory size</div>}
      {typeof document !== 'undefined' &&
        createPortal(
          <>
            <DragOverlay dropAnimation={null}>
              {dragItem && (
                <div className='cegui-ghost' style={{ ['--slot' as string]: '48px' }}>
                  <ItemIcon material={dragItem.material} />
                </div>
              )}
            </DragOverlay>
            {hover && hoverItem && dragIndex === null && (
              <ItemTooltip item={hoverItem} format={menu.textFormat} style={{ left: hover.x + 14, top: hover.y - 8 }} />
            )}
          </>,
          document.body,
        )}
    </DndContext>
  );
}
