import type { ConfigFormat, ParsedField } from '../api/schemas.ts';

export interface ConfigNodeProps {
  directory: boolean;
  file: boolean;
  format: ConfigFormat | null;
  path: string;
}

export interface FieldGroup {
  key: string;
  label: string;
  fields: ParsedField[];
}

export interface IniField extends ParsedField {
  start: number;
  end: number;
}
