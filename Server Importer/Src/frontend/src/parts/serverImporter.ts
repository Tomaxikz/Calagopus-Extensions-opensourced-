import type { ComponentType } from 'react';
import { definePart } from '../sdk/parts.tsx';

export { IMPORT_PANEL, type ImportPanelPart as ImportPanel } from '../sdk/parts.tsx';

export interface JobReportPanelProps {
  readonly serverUuid: string;
  readonly jobUuid: string;
  readonly verified: boolean;
  readonly failedFiles: number;
  readonly skippedFiles: number;
}

export const JOB_REPORT_PANEL = definePart<ComponentType<JobReportPanelProps>>(
  'dev.tomaxikz.serverimporter/job-report-panel/v1',
  'Import verification report panels',
  (value): value is ComponentType<JobReportPanelProps> => typeof value === 'function',
);

export interface UsagePanelProps {
  readonly totalImports: number;
  readonly completedImports: number;
  readonly partialImports: number;
  readonly failedImports: number;
  readonly importedBytes: number;
}

export const USAGE_PANEL = definePart<ComponentType<UsagePanelProps>>(
  'dev.tomaxikz.serverimporter/admin-usage-panel/v1',
  'Admin import usage panels',
  (value): value is ComponentType<UsagePanelProps> => typeof value === 'function',
);
