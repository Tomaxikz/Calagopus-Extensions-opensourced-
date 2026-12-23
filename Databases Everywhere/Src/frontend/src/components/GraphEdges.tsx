import type { ReactNode } from 'react';

export function GraphEdges({
  width,
  height,
  markers,
  children,
}: {
  width: number;
  height: number;
  markers: Record<string, string>;
  children: ReactNode;
}) {
  return (
    <svg className='absolute inset-0 overflow-visible' width={width} height={height}>
      <defs>
        {Object.entries(markers).map(([id, color]) => (
          <marker
            key={id}
            id={id}
            viewBox='0 0 10 10'
            refX='9'
            refY='5'
            markerWidth='6'
            markerHeight='6'
            orient='auto-start-reverse'
          >
            <path d='M 0 0 L 10 5 L 0 10 z' fill={color} />
          </marker>
        ))}
      </defs>
      {children}
    </svg>
  );
}

export function EdgeLabel({ x, y, color, children }: { x: number; y: number; color: string; children: ReactNode }) {
  return (
    <text
      x={x}
      y={y}
      textAnchor='middle'
      dominantBaseline='middle'
      fontSize={12}
      fill={color}
      stroke='var(--mantine-color-body)'
      strokeWidth={4}
      paintOrder='stroke'
      className='pointer-events-none select-none'
    >
      {children}
    </text>
  );
}
