import { gte, valid } from 'semver';
import { z } from 'zod';
import {
  databaseProtocols,
  type DatabaseProtocol,
  type DeploymentMode,
  type DeploymentNodeStatus,
} from '../types/databases.ts';

const advertisedDeployments = z
  .array(
    z.object({
      protocol: z.string(),
      enabled: z.boolean(),
      modes: z.array(z.string()).min(1),
      shared_pool_scope: z.unknown().optional(),
      server_private_pools: z.unknown().optional(),
    }),
  )
  .min(1);

const sharedProtocols = new Set<DatabaseProtocol>(['postgres', 'mysql', 'mariadb', 'mongodb', 'clickhouse']);
const modes: DeploymentMode[] = ['dedicated', 'shared'];

function canonicalProtocol(value: string) {
  const name = value.toLowerCase();
  if (name === 'postgresql') {
    return 'postgres';
  }
  if (name === 'mongo') {
    return 'mongodb';
  }
  return databaseProtocols.find((protocol) => protocol === name);
}

// Match the daemon contract check in src/dbev/api.rs, including disabled entries and aliases.
function parseDeployments(value: unknown) {
  const parsed = advertisedDeployments.safeParse(value);
  if (!parsed.success) {
    return null;
  }

  const deployments: Partial<Record<DatabaseProtocol, DeploymentMode[]>> = {};
  const privatePools = new Set<DatabaseProtocol>();
  const seen = new Set<string>();

  for (const entry of parsed.data) {
    const protocol = canonicalProtocol(entry.protocol);
    const key = protocol ?? entry.protocol.toLowerCase();
    if (seen.has(key)) {
      return null;
    }
    seen.add(key);

    if (!protocol || !entry.enabled) {
      continue;
    }

    const supported = modes.filter(
      (mode) => entry.modes.includes(mode) && (mode === 'dedicated' || sharedProtocols.has(protocol)),
    );
    if (supported.length === 0) {
      continue;
    }

    deployments[protocol] = supported;
    if (supported.includes('shared') && entry.shared_pool_scope === 'server' && entry.server_private_pools === true) {
      privatePools.add(protocol);
    }
  }

  return { deployments, privatePools };
}

export function deploymentCapabilities(value: unknown) {
  return parseDeployments(value)?.deployments ?? {};
}

export function supportsPrivateShared(node: DeploymentNodeStatus, protocol: DatabaseProtocol) {
  if (!versionAtLeast(node.api_version, [0, 17, 0])) {
    return false;
  }

  return parseDeployments(node.deployment_capabilities)?.privatePools.has(protocol) === true;
}

export function versionAtLeast(value: unknown, minimum: readonly [number, number, number]): boolean {
  const version = typeof value === 'string' ? valid(value.trim()) : null;
  return version !== null && gte(version, minimum.join('.'));
}
