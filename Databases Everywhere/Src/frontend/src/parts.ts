import type { ComponentType } from 'react';
import { definePart } from './sdk/partRegistry.ts';

export interface DatabasePanelProps {
  serverUuid: string;
  databaseUuid: string;
}

export interface PoolPanelProps {
  serverUuid: string;
  runtimeId: string;
}

// Detail panels receive identifiers only. Providers check permissions for any additional data they load.
export const DATABASE_DETAIL_PANEL = definePart<ComponentType<DatabasePanelProps>>(
  'com.tomaxikz.databaseseverywhere/database-detail-panel/v1',
  'Database detail panels',
  (value): value is ComponentType<DatabasePanelProps> => typeof value === 'function',
);

export const POOL_DETAIL_PANEL = definePart<ComponentType<PoolPanelProps>>(
  'com.tomaxikz.databaseseverywhere/pool-detail-panel/v1',
  'Shared pool detail panels',
  (value): value is ComponentType<PoolPanelProps> => typeof value === 'function',
);
