import type { ReactZoomPanPinchRef } from 'react-zoom-pan-pinch';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useContainerAutoHeight } from '@/plugins/viewport/useContainerAutoHeight.ts';
import { useCurrentWindow } from '@/providers/CurrentWindowProvider.tsx';

export function useCanvasNodeHeights() {
  const [heights, setHeights] = useState<Record<string, number>>({});
  const elements = useRef(new Map<string, HTMLDivElement>());

  const measure = (key: string) => (element: HTMLDivElement | null) => {
    if (element) {
      elements.current.set(key, element);
    } else {
      elements.current.delete(key);
    }
  };

  useLayoutEffect(() => {
    const next: Record<string, number> = {};
    for (const [key, element] of elements.current) {
      next[key] = element.offsetHeight;
    }

    setHeights((current) => {
      if (Object.keys(next).length !== Object.keys(current).length) {
        return next;
      }

      const changed = Object.entries(next).some(([key, height]) => current[key] !== height);
      return changed ? next : current;
    });
  });

  return { heights, measure };
}

export type CanvasFit = {
  padding: number;
  minScale: number;
  anchor?: { x: number; y: number };
};

export function useCanvasViewport(width: number, height: number, { padding, minScale, anchor }: CanvasFit) {
  const { getParent } = useCurrentWindow();
  const containerRef = useRef<HTMLDivElement>(null);
  const controls = useRef<ReactZoomPanPinchRef>(null);
  const fitted = useRef('');
  const anchorX = anchor?.x;
  const anchorY = anchor?.y;

  const fit = useCallback(
    (force = false) => {
      const view = controls.current;
      const wrapper = view?.instance.wrapperComponent;
      if (!view || !wrapper) {
        return;
      }

      // Preserve the user's pan when a resize notification hasn't changed the viewport.
      const { clientWidth, clientHeight } = wrapper;
      const signature = `${width}:${height}:${clientWidth}:${clientHeight}`;
      if (!force && fitted.current === signature) {
        return;
      }
      fitted.current = signature;

      const scale = Math.min(1, (clientWidth - padding) / width, (clientHeight - padding) / height);
      if (scale >= minScale || anchorX === undefined || anchorY === undefined) {
        view.centerView(Math.max(scale, minScale), 0);
        return;
      }

      // Keep the anchor visible when the whole graph would be too small to read.
      const scaledWidth = width * minScale;
      const x = scaledWidth <= clientWidth ? (clientWidth - scaledWidth) / 2 : clientWidth / 2 - anchorX * minScale;
      const y = clientHeight / 2 - anchorY * minScale;

      view.setTransform(x, y, minScale, 0);
    },
    [width, height, padding, minScale, anchorX, anchorY],
  );

  const options = {
    containerRef,
    loading: false,
    getParent,
    layout: fit,
    minHeightFraction: 0.6,
    deps: [fit, getParent],
  };

  useContainerAutoHeight(options);

  return { containerRef, controls, fit };
}
