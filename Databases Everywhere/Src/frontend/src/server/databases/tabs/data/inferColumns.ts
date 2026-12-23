import type { DataColumn, QueryOutput } from '../../../../types/databases.ts';

function valueType(value: unknown): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (Array.isArray(value)) {
    return 'array';
  }
  if (typeof value === 'object') {
    return 'object';
  }
  if (typeof value === 'number') {
    return Number.isInteger(value) ? 'integer' : 'decimal';
  }
  return typeof value;
}

export default function inferColumns(output?: QueryOutput): DataColumn[] {
  if (!output) {
    return [];
  }
  return output.columns.map((name, index) => {
    const values = output.rows.map((row) => browseRowValue(row, name, index));
    const types = [...new Set(values.map(valueType).filter((type): type is string => Boolean(type)))];
    return {
      name,
      data_type: types.join(' | ') || 'dynamic',
      nullable: values.some((value) => value === null || value === undefined),
      primary_key: false,
      default_value: null,
      extra: null,
    };
  });
}

export function browseRowValue(row: unknown, column: string, index: number): unknown {
  if (Array.isArray(row)) {
    return row[index];
  }
  if (row && typeof row === 'object' && Object.hasOwn(row, column)) {
    return (row as Record<string, unknown>)[column];
  }
  return undefined;
}
