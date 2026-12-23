import type { ExtensionContext } from 'shared';
import { Component, type ComponentType, type ReactNode } from 'react';
import type { Part } from '../types/parts.ts';
import { useParts } from '../hooks/useParts.ts';

// Wrap anything rendered from another extension in this. If it throws, the fallback is shown instead of the
// whole page crashing.
export class PartBoundary extends Component<{ fallback?: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.warn('[Extension Core] a shared part failed to render', error);
  }

  render() {
    return this.state.failed ? (this.props.fallback ?? null) : this.props.children;
  }
}

// Renders every component offered under a part, each inside its own boundary.
export function PartSlot<P extends object>({
  ctx,
  part,
  props,
  fallback,
}: {
  ctx: ExtensionContext;
  part: Part<ComponentType<P>>;
  props: P;
  fallback?: ReactNode;
}) {
  const provided = useParts(ctx, part);
  if (provided.length === 0) {
    return fallback ?? null;
  }

  return provided.map(({ id, value: Shown }) => (
    <PartBoundary key={id}>
      <Shown {...props} />
    </PartBoundary>
  ));
}
