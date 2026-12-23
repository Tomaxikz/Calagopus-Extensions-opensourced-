import type { ReactNode } from 'react';
import { useCanvasNodeHeights } from '../../../hooks/useCanvasLayout.ts';
import translations from '../../../translations.ts';
import GraphCanvas from '../../GraphCanvas.tsx';
import { EdgeLabel, GraphEdges } from '../../GraphEdges.tsx';

const NODE_WIDTH = 288;
const COLUMN_GAP = 200;
const ROW_GAP = 120;
const FIT_MIN_SCALE = 0.6;
const FIT_PADDING = 48;
const PARALLEL_OFFSET = 10;
const EDGE_GAP = 8;

const APPLIED_COLOR = 'var(--mantine-primary-color-filled)';
const PENDING_COLOR = 'var(--mantine-color-dimmed)';

const MARKERS = {
  'tether-arrow-applied': APPLIED_COLOR,
  'tether-arrow-pending': PENDING_COLOR,
};

export type GraphNode = {
  key: string;
  render: (measure: (element: HTMLDivElement | null) => void) => ReactNode;
};

export type GraphEdge = {
  key: string;
  from: string;
  to: string;
  label: string;
  applied: boolean;
  description: string;
  onActivate?: () => void;
};

type Box = { x: number; y: number; width: number; height: number };
type Point = { x: number; y: number };

function grid(nodes: GraphNode[], heights: Record<string, number>) {
  const columns = Math.max(1, Math.min(3, Math.ceil(Math.sqrt(nodes.length))));
  const rows: GraphNode[][] = [];
  nodes.forEach((node, index) => {
    (rows[Math.floor(index / columns)] ??= []).push(node);
  });
  const rowHeights = rows.map((row) => Math.max(...row.map((node) => heights[node.key] ?? 140)));
  const boxes: Record<string, Box> = {};
  let y = 0;
  rows.forEach((row, rowIndex) => {
    const rowWidth = row.length * NODE_WIDTH + (row.length - 1) * COLUMN_GAP;
    const fullWidth = columns * NODE_WIDTH + (columns - 1) * COLUMN_GAP;
    let x = (fullWidth - rowWidth) / 2;
    for (const node of row) {
      const height = heights[node.key] ?? 140;
      boxes[node.key] = { x, y: y + (rowHeights[rowIndex] - height) / 2, width: NODE_WIDTH, height };
      x += NODE_WIDTH + COLUMN_GAP;
    }
    y += rowHeights[rowIndex] + ROW_GAP;
  });
  return {
    boxes,
    width: Math.max(columns * NODE_WIDTH + (columns - 1) * COLUMN_GAP, 1),
    height: Math.max(y - ROW_GAP, 1),
  };
}

/** Where the line from the box centre towards `towards` leaves the box, pushed out a little. */
function exitPoint(box: Box, towards: Point, offset: Point): Point {
  const centre = { x: box.x + box.width / 2 + offset.x, y: box.y + box.height / 2 + offset.y };
  const dx = towards.x - centre.x;
  const dy = towards.y - centre.y;
  const scale = Math.min(
    dx === 0 ? Infinity : (box.width / 2 + EDGE_GAP) / Math.abs(dx),
    dy === 0 ? Infinity : (box.height / 2 + EDGE_GAP) / Math.abs(dy),
  );
  return { x: centre.x + dx * scale, y: centre.y + dy * scale };
}

function linkEndpoints(from: Box, to: Box, bidirectional: boolean) {
  const fromCentre = { x: from.x + from.width / 2, y: from.y + from.height / 2 };
  const toCentre = { x: to.x + to.width / 2, y: to.y + to.height / 2 };

  // Offset reciprocal links in opposite directions so both arrows remain visible.
  let offset = { x: 0, y: 0 };
  if (bidirectional) {
    const dx = toCentre.x - fromCentre.x;
    const dy = toCentre.y - fromCentre.y;
    const length = Math.hypot(dx, dy) || 1;
    offset = { x: (-dy / length) * PARALLEL_OFFSET, y: (dx / length) * PARALLEL_OFFSET };
  }

  return {
    start: exitPoint(from, { x: toCentre.x + offset.x, y: toCentre.y + offset.y }, offset),
    end: exitPoint(to, { x: fromCentre.x + offset.x, y: fromCentre.y + offset.y }, offset),
  };
}

function Edge({ edge, from, to }: { edge: GraphEdge; from: Point; to: Point }) {
  const marker = edge.applied ? 'tether-arrow-applied' : 'tether-arrow-pending';
  const color = MARKERS[marker];
  const path = `M ${from.x} ${from.y} L ${to.x} ${to.y}`;

  return (
    <g>
      <path
        d={path}
        fill='none'
        stroke={color}
        strokeWidth={2}
        strokeDasharray={edge.applied ? undefined : '6 6'}
        markerEnd={`url(#${marker})`}
      />
      <EdgeLabel x={(from.x + to.x) / 2} y={(from.y + to.y) / 2} color={color}>
        {edge.label}
      </EdgeLabel>
      {edge.onActivate && (
        <path
          d={path}
          fill='none'
          stroke='transparent'
          strokeWidth={20}
          tabIndex={0}
          role='button'
          className='cursor-pointer focus:outline-none focus-visible:stroke-(--mantine-primary-color-filled)'
          onClick={edge.onActivate}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              edge.onActivate?.();
            }
          }}
        >
          <title>{edge.description}</title>
        </path>
      )}
    </g>
  );
}

export default function NodeLinksCanvas({
  nodes,
  edges,
  hint,
  onPan,
}: {
  nodes: GraphNode[];
  edges: GraphEdge[];
  hint?: ReactNode;
  onPan: () => void;
}) {
  const { t } = translations.useTranslations();
  const { heights, measure } = useCanvasNodeHeights();
  const { boxes, width, height } = grid(nodes, heights);

  const pairs = new Set(edges.map((edge) => `${edge.from}>${edge.to}`));

  const legend = [
    { color: APPLIED_COLOR, dashed: false, label: t('tether.node.applied', {}) },
    { color: PENDING_COLOR, dashed: true, label: t('tether.node.pending', {}) },
  ];

  return (
    <GraphCanvas
      width={width}
      height={height}
      fit={{ padding: FIT_PADDING, minScale: FIT_MIN_SCALE }}
      onPan={onPan}
      hint={hint}
      legend={edges.length > 0 ? legend : undefined}
    >
      <GraphEdges width={width} height={height} markers={MARKERS}>
        {edges.map((edge) => {
          const from = boxes[edge.from];
          const to = boxes[edge.to];
          if (!from || !to) {
            return null;
          }

          const bidirectional = pairs.has(`${edge.to}>${edge.from}`);
          const { start, end } = linkEndpoints(from, to, bidirectional);
          return <Edge key={edge.key} edge={edge} from={start} to={end} />;
        })}
      </GraphEdges>

      {nodes.map((node) => {
        const box = boxes[node.key];
        return (
          <div key={node.key} className='absolute' style={{ left: box?.x ?? 0, top: box?.y ?? 0, width: NODE_WIDTH }}>
            {node.render(measure(node.key))}
          </div>
        );
      })}
    </GraphCanvas>
  );
}
