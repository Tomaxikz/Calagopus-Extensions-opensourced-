import type { OverrideEntry } from 'shared';
import OriginalGetFileContent from '@/api/server/files/getFileContent.ts';
import GetFileContent from './overrides/getFileContent.ts';

function defineOverride<T>(original: T, replacement: NoInfer<T>): OverrideEntry {
  return { original, replacement };
}

export default [defineOverride(OriginalGetFileContent, GetFileContent)];
