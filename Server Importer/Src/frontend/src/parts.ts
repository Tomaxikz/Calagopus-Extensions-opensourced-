import type { ExtensionContext } from 'shared';
import { CHAT_SUGGESTION, importVerificationSuggestion } from './parts/aiAssistant.ts';
import { IMPORT_PANEL, JOB_REPORT_PANEL, USAGE_PANEL } from './parts/serverImporter.ts';
import { declarePartUse, providePart } from './sdk/parts.tsx';

export * from './parts/serverImporter.ts';

export function registerImporterParts(ctx: ExtensionContext, packageName: string) {
  declarePartUse(ctx, IMPORT_PANEL, packageName);
  declarePartUse(ctx, JOB_REPORT_PANEL, packageName);
  declarePartUse(ctx, USAGE_PANEL, packageName);

  providePart(ctx, CHAT_SUGGESTION, {
    id: packageName,
    label: importVerificationSuggestion.label,
    value: importVerificationSuggestion,
  });
}
