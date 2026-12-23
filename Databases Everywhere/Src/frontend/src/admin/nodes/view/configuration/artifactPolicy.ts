import type { NodeRecord } from '../../../../types/databases.ts';
import { versionAtLeast } from '../../../../api/capabilities.ts';

function recordValue(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export function nodeSupportsArtifactPolicy(node: NodeRecord): boolean {
  const daemonVersion = node.cached_system?.version;
  if (typeof daemonVersion === 'string' && daemonVersion.trim()) {
    return versionAtLeast(daemonVersion, [0, 5, 2]);
  }
  const artifacts = recordValue(node.configuration.artifacts);
  return 'stream_exports_only' in artifacts || 'max_artifacts_per_instance' in artifacts;
}
