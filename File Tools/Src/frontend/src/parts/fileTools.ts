import { definePart, type Provided } from '../sdk/parts.tsx';

export { FILE_EDITOR } from '../sdk/parts.tsx';

export function hasPartLabel({ id, label }: Provided<unknown>) {
  return typeof id === 'string' && !!id.trim() && typeof label === 'string' && !!label.trim();
}

export const LOG_SEARCH = definePart<string>(
  'dev.tomaxikz.filetools/log-search/v1',
  'Log viewer search presets',
  (value): value is string =>
    typeof value === 'string' && value.length <= 256 && !!value.trim() && !/[\r\n]/.test(value),
);

export const MARKDOWN_SNIPPET = definePart<string>(
  'dev.tomaxikz.filetools/markdown-snippet/v1',
  'Markdown editor snippets',
  (value): value is string => typeof value === 'string' && value.length <= 32768 && !!value.trim(),
);
