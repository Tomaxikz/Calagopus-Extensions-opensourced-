import { faArrowsToDot, faMagnifyingGlassMinus, faMagnifyingGlassPlus } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { type ReactNode, useMemo, useRef } from 'react';
import { TransformComponent, TransformWrapper, useControls, useTransformEffect } from 'react-zoom-pan-pinch';
import ActionIcon from '@/elements/buttons/ActionIcon.tsx';
import Group from '@/elements/layout/Group.tsx';
import ContextMenu, { type ContextMenuItem } from '@/elements/overlays/ContextMenu.tsx';
import Tooltip from '@/elements/overlays/Tooltip.tsx';
import Text from '@/elements/typography/Text.tsx';
import { type CanvasFit, useCanvasViewport } from '../hooks/useCanvasLayout.ts';
import translations from '../translations.ts';

function CanvasControls({ onFit }: { onFit: () => void }) {
  const { t } = translations.useTranslations();
  const { zoomIn, zoomOut } = useControls();

  return (
    <Group gap={4} className='absolute bottom-3 right-3 z-10'>
      <Tooltip label={t('replicas.canvas.zoomOut', {})}>
        <ActionIcon variant='default' aria-label={t('replicas.canvas.zoomOut', {})} onClick={() => zoomOut()}>
          <FontAwesomeIcon icon={faMagnifyingGlassMinus} />
        </ActionIcon>
      </Tooltip>
      <Tooltip label={t('replicas.canvas.zoomIn', {})}>
        <ActionIcon variant='default' aria-label={t('replicas.canvas.zoomIn', {})} onClick={() => zoomIn()}>
          <FontAwesomeIcon icon={faMagnifyingGlassPlus} />
        </ActionIcon>
      </Tooltip>
      <Tooltip label={t('replicas.canvas.fit', {})}>
        <ActionIcon variant='default' aria-label={t('replicas.canvas.fit', {})} onClick={onFit}>
          <FontAwesomeIcon icon={faArrowsToDot} />
        </ActionIcon>
      </Tooltip>
    </Group>
  );
}

// Only the viewport needs a background, even for very large graphs.
function CanvasDots() {
  const ref = useRef<HTMLDivElement>(null);

  useTransformEffect(({ state }) => {
    if (!ref.current) {
      return;
    }

    ref.current.style.backgroundSize = `${24 * state.scale}px ${24 * state.scale}px`;
    ref.current.style.backgroundPosition = `${state.positionX}px ${state.positionY}px`;
  });

  return (
    <div
      ref={ref}
      aria-hidden
      className='pointer-events-none absolute inset-0 bg-[radial-gradient(var(--chart-grid-color)_1.5px,transparent_1.5px)]'
      style={{ backgroundSize: '24px 24px' }}
    />
  );
}

function CloseMenusOnPan({ onPan }: { onPan: () => void }) {
  useTransformEffect(() => onPan());

  return null;
}

type LegendEntry = { color: string; label: string; dashed?: boolean; rounded?: boolean };

function Legend({ entries }: { entries: LegendEntry[] }) {
  return (
    <Group
      gap='sm'
      className='absolute left-3 top-3 z-10 rounded-md border border-(--chart-grid-color) bg-(--mantine-color-body) px-2 py-1'
    >
      {entries.map((entry) => (
        <span key={entry.label} className='flex items-center gap-1.5 text-xs whitespace-nowrap'>
          <svg width={14} height={2} viewBox='0 0 14 2' className='shrink-0 overflow-visible' aria-hidden>
            <line
              x1={1}
              y1={1}
              x2={13}
              y2={1}
              stroke={entry.color}
              strokeWidth={2}
              strokeLinecap={entry.rounded ? 'round' : undefined}
              strokeDasharray={entry.dashed ? '3 3' : undefined}
            />
          </svg>
          {entry.label}
        </span>
      ))}
    </Group>
  );
}

type GraphCanvasProps = {
  width: number;
  height: number;
  fit: CanvasFit;
  items?: ContextMenuItem[];
  showZoomActions?: boolean;
  onPan: () => void;
  hint?: ReactNode;
  legend?: LegendEntry[];
  children: ReactNode;
};

export default function GraphCanvas({
  width,
  height,
  fit: fitOptions,
  items,
  showZoomActions,
  onPan,
  hint,
  legend,
  children,
}: GraphCanvasProps) {
  const { t } = translations.useTranslations();
  const { containerRef, controls, fit } = useCanvasViewport(width, height, fitOptions);

  const backgroundItems = useMemo<ContextMenuItem[]>(() => {
    const actions = items ? [...items] : [];
    if (actions.some((item) => item.type === 'action' && !item.hidden && item.canAccess !== false)) {
      actions.push({ type: 'divider' });
    }

    actions.push({
      type: 'action',
      icon: faArrowsToDot,
      label: t('replicas.canvas.fit', {}),
      onClick: () => fit(true),
      color: 'gray',
    });

    if (!showZoomActions) {
      return actions;
    }

    return [
      ...actions,
      {
        type: 'action',
        icon: faMagnifyingGlassPlus,
        label: t('replicas.canvas.zoomIn', {}),
        onClick: () => controls.current?.zoomIn(),
        color: 'gray',
      },
      {
        type: 'action',
        icon: faMagnifyingGlassMinus,
        label: t('replicas.canvas.zoomOut', {}),
        onClick: () => controls.current?.zoomOut(),
        color: 'gray',
      },
    ];
  }, [items, showZoomActions, fit, t, controls]);

  return (
    <ContextMenu items={backgroundItems}>
      {({ openMenu }) => (
        <div className='relative'>
          <div
            ref={containerRef}
            className='absolute w-full overflow-hidden rounded-md border border-(--chart-grid-color) bg-(--mantine-color-body)'
            onContextMenu={(event) => {
              event.preventDefault();
              openMenu(event.clientX, event.clientY);
            }}
          >
            <TransformWrapper
              ref={controls}
              minScale={0.2}
              maxScale={2}
              limitToBounds={false}
              doubleClick={{ disabled: true }}
              wheel={{
                step: 0.001,
                activationKeys: (keys) => keys.includes('Control') || keys.includes('Meta'),
              }}
              panning={{
                velocityDisabled: true,
                excluded: ['input', 'button', 'a', 'textarea'],
              }}
            >
              <CanvasDots />
              <CloseMenusOnPan onPan={onPan} />
              {legend && <Legend entries={legend} />}
              <CanvasControls onFit={() => fit(true)} />
              {hint && (
                <div className='absolute bottom-3 left-3 z-10 max-w-[60%] rounded-md border border-(--chart-grid-color) bg-(--mantine-color-body) px-2 py-1'>
                  <Text size='xs' c='dimmed'>
                    {hint}
                  </Text>
                </div>
              )}

              <TransformComponent wrapperClass='h-full! w-full! cursor-grab active:cursor-grabbing'>
                <div className='relative' style={{ width, height }}>
                  {children}
                </div>
              </TransformComponent>
            </TransformWrapper>
          </div>
        </div>
      )}
    </ContextMenu>
  );
}
