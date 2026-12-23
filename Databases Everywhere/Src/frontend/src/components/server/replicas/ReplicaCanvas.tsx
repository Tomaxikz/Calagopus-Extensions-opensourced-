import type { ReactNode } from 'react';
import type { ContextMenuItem } from '@/elements/overlays/ContextMenu.tsx';
import type { ReplicaMember } from '../../../api/contracts/replicaSchemas.ts';
import { useCanvasNodeHeights } from '../../../hooks/useCanvasLayout.ts';
import translations from '../../../translations.ts';
import GraphCanvas from '../../GraphCanvas.tsx';
import { EdgeLabel, GraphEdges } from '../../GraphEdges.tsx';

const NODE_WIDTH = 288;
const COLUMN_GAP = 220;
const ROW_GAP = 24;
const FIT_MIN_SCALE = 0.7;
const FIT_PADDING = 32;
const LABEL_MEMBER_LIMIT = 6;
const EDGE_GAP = 6;

export const PRIMARY_COLOR = 'var(--mantine-primary-color-filled)';
export const REPLICA_COLOR = 'var(--mantine-color-teal-6)';

const MARKERS = {
  'replica-arrow-primary': PRIMARY_COLOR,
  'replica-arrow-replica': REPLICA_COLOR,
  'replica-arrow-failed': 'var(--mantine-color-red-6)',
  'replica-arrow-preview': 'var(--mantine-color-dimmed)',
};

export type CanvasEdge = {
  role: 'primary' | 'replica';
  state: ReplicaMember['state'];
  label: string;
};

export type CanvasNode = {
  key: string;
  column: 0 | 1;
  edge?: CanvasEdge;
  render: (measure: (element: HTMLDivElement | null) => void) => ReactNode;
};

type Placed = CanvasNode & { x: number; y: number; height: number };
type Point = { x: number; y: number };

/** The proxy on the left and its members stacked on the right, both centred vertically. */
function layout(
  nodes: CanvasNode[],
  heights: Record<string, number>,
): { placed: Placed[]; width: number; height: number } {
  const columns: Record<number, CanvasNode[]> = { 0: [], 1: [] };
  for (const node of nodes) {
    columns[node.column].push(node);
  }

  const heightOf = (node: CanvasNode) => heights[node.key] ?? 120;
  const columnHeight = (column: CanvasNode[]) =>
    column.reduce((total, node) => total + heightOf(node) + ROW_GAP, -ROW_GAP);

  const tallest = Math.max(...Object.values(columns).map((column) => (column.length ? columnHeight(column) : 0)), 0);
  const placed: Placed[] = [];
  const occupied = ([0, 1] as const).filter((key) => columns[key].length > 0);

  occupied.forEach((key, index) => {
    let y = (tallest - columnHeight(columns[key])) / 2;
    for (const node of columns[key]) {
      const height = heightOf(node);
      placed.push({ ...node, x: index * (NODE_WIDTH + COLUMN_GAP), y, height });
      y += height + ROW_GAP;
    }
  });

  return {
    placed,
    width: Math.max(occupied.length * NODE_WIDTH + Math.max(occupied.length - 1, 0) * COLUMN_GAP, 1),
    height: Math.max(tallest, 1),
  };
}

function edgeMarker(edge: CanvasEdge): keyof typeof MARKERS {
  switch (edge.state) {
    case 'not_running':
    case 'unknown':
    case 'not_member':
      return 'replica-arrow-preview';
    case 'failed':
      return 'replica-arrow-failed';
    default:
      return edge.role === 'primary' ? 'replica-arrow-primary' : 'replica-arrow-replica';
  }
}

function Edge({ edge, from, to, labelled }: { edge: CanvasEdge; from: Point; to: Point; labelled: boolean }) {
  const delta = Math.max(Math.abs(to.x - from.x) / 2, 60) * (Math.sign(to.x - from.x) || 1);
  const path = `M ${from.x} ${from.y} C ${from.x + delta} ${from.y}, ${to.x - delta} ${to.y}, ${to.x} ${to.y}`;
  const marker = edgeMarker(edge);
  const color = MARKERS[marker];

  return (
    <g>
      <path
        d={path}
        fill='none'
        stroke={color}
        strokeWidth={2}
        strokeDasharray={edge.state === 'ready' ? undefined : '6 6'}
        markerEnd={`url(#${marker})`}
      />
      {labelled && (
        <EdgeLabel x={(from.x + to.x) / 2} y={(from.y + to.y) / 2} color={color}>
          {edge.label}
        </EdgeLabel>
      )}
    </g>
  );
}

export default function ReplicaCanvas({
  nodes,
  items,
  hint,
  onPan,
}: {
  nodes: CanvasNode[];
  items?: ContextMenuItem[];
  hint?: ReactNode;
  onPan: () => void;
}) {
  const { t } = translations.useTranslations();
  const { heights, measure } = useCanvasNodeHeights();
  const { placed, width, height } = layout(nodes, heights);
  const proxy = placed.find((node) => node.column === 0);
  const members = placed.filter((node): node is Placed & { edge: CanvasEdge } => node.edge !== undefined);
  const labelled = members.length <= LABEL_MEMBER_LIMIT;

  const anchor = {
    x: (proxy?.x ?? 0) + NODE_WIDTH / 2,
    y: (proxy?.y ?? 0) + (proxy?.height ?? 0) / 2,
  };

  const legend = [
    { color: PRIMARY_COLOR, rounded: true, label: t('replicas.member.primary', {}) },
    { color: REPLICA_COLOR, rounded: true, label: t('replicas.member.replica', {}) },
  ];

  return (
    <GraphCanvas
      width={width}
      height={height}
      fit={{ padding: FIT_PADDING, minScale: FIT_MIN_SCALE, anchor }}
      items={items}
      showZoomActions
      onPan={onPan}
      hint={hint}
      legend={members.length > 0 ? legend : undefined}
    >
      <GraphEdges width={width} height={height} markers={MARKERS}>
        {proxy &&
          members.map((node) => (
            <Edge
              key={`${node.key}-edge`}
              edge={node.edge}
              from={{ x: proxy.x + NODE_WIDTH + EDGE_GAP, y: proxy.y + proxy.height / 2 }}
              to={{ x: node.x - EDGE_GAP, y: node.y + node.height / 2 }}
              labelled={labelled}
            />
          ))}
      </GraphEdges>

      {placed.map((node) => (
        <div key={node.key} className='absolute' style={{ left: node.x, top: node.y, width: NODE_WIDTH }}>
          {node.render(measure(node.key))}
        </div>
      ))}
    </GraphCanvas>
  );
}
