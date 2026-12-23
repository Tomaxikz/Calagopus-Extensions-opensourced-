import type { DatabaseProtocol, QueryOutput } from '../../../../types/databases.ts';
import { isRecord } from '../../../../api/contracts/records.ts';

export type TerminalOutputKind = 'empty' | 'table' | 'text';

export interface ParsedTerminalOutput {
  kind: TerminalOutputKind;
  content: string;
  rowCount: number;
  affectedRows: number | null;
  elapsedMs: number;
  truncated: boolean;
}

export function parseTerminalOutput(protocol: DatabaseProtocol, output: QueryOutput): ParsedTerminalOutput {
  const rows = output.rows;
  let kind: TerminalOutputKind = 'empty';
  let content = '';

  if (rows.length > 0) {
    if (protocol === 'redis' || protocol === 'valkey') {
      const columns = outputColumns(output.columns, rows);
      const value = rows.length === 1 ? rowValue(rows[0], columns[0] ?? 'result', 0) : rows;
      kind = 'text';
      content = formatRedisValue(value);
    } else if (protocol === 'mongodb') {
      kind = 'text';
      content = formatJson(rows.length === 1 ? rows[0] : rows, 2);
    } else {
      kind = 'table';
      content = asciiTable(outputColumns(output.columns, rows), rows);
    }
  }

  return {
    kind,
    content,
    rowCount: rows.length,
    affectedRows: output.affected_rows,
    elapsedMs: output.elapsed_ms,
    truncated: output.truncated,
  };
}

export function terminalPrompt(protocol: DatabaseProtocol, databaseName: string): string {
  const name = compactPromptName(databaseName);
  switch (protocol) {
    case 'postgres':
      return `${name}=#`;
    case 'mysql':
      return `mysql [${name}]>`;
    case 'mariadb':
      return `MariaDB [${name}]>`;
    case 'redis':
      return `redis [${name}]>`;
    case 'valkey':
      return `valkey [${name}]>`;
    case 'mongodb':
      return `${name}>`;
    case 'clickhouse':
      return `${name} :)`;
    case 'qdrant':
      return `qdrant [${name}]>`;
  }
}

export function safeTerminalText(value: string): string {
  // oxlint-disable-next-line no-control-regex -- Strip terminal control characters from database values.
  return value.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '\ufffd');
}

function outputColumns(columns: string[], rows: unknown[]): string[] {
  if (columns.length > 0) {
    return columns;
  }

  const discovered = new Set<string>();
  for (const row of rows) {
    if (!isRecord(row)) {
      continue;
    }
    for (const key of Object.keys(row)) {
      discovered.add(key);
    }
  }
  return discovered.size > 0 ? [...discovered] : ['value'];
}

function asciiTable(columns: string[], rows: unknown[]): string {
  const values = rows.map((row) => columns.map((column, index) => formatCell(rowValue(row, column, index))));
  const headers = columns.map(formatCell);
  const widths = headers.map((column, index) =>
    Math.max(column.length, ...values.map((row) => row[index]?.length ?? 0)),
  );
  const border = `+${widths.map((width) => '-'.repeat(width + 2)).join('+')}+`;
  const header = `| ${headers.map((column, index) => column.padEnd(widths[index])).join(' | ')} |`;
  const body = values.map((row) => `| ${row.map((value, index) => value.padEnd(widths[index])).join(' | ')} |`);
  return [border, header, border, ...body, border].join('\n');
}

function rowValue(row: unknown, column: string, index: number): unknown {
  if (Array.isArray(row)) {
    return row[index];
  }
  if (!isRecord(row)) {
    return index === 0 ? row : undefined;
  }
  if (Object.hasOwn(row, column)) {
    return row[column];
  }

  const caseInsensitiveKey = Object.keys(row).find((key) => key.toLowerCase() === column.toLowerCase());
  return caseInsensitiveKey ? row[caseInsensitiveKey] : undefined;
}

function formatCell(value: unknown): string {
  if (value === null) {
    return 'NULL';
  }
  if (value === undefined) {
    return '';
  }
  if (typeof value === 'string') {
    return value.replace(/\r\n?/g, '\n').replace(/\n/g, '\\n').replace(/\t/g, '\\t');
  }
  if (typeof value === 'object') {
    return formatJson(value);
  }
  return String(value);
}

function formatRedisValue(value: unknown): string {
  if (value === null || value === undefined) {
    return '(nil)';
  }
  if (typeof value === 'string') {
    return value ? value.replace(/\r\n?/g, '\n') : '(empty string)';
  }
  if (typeof value === 'number') {
    return Number.isInteger(value) ? `(integer) ${value}` : String(value);
  }
  if (typeof value === 'boolean') {
    return value ? '(boolean) true' : '(boolean) false';
  }
  if (!Array.isArray(value)) {
    return formatJson(value, 2);
  }
  if (value.length === 0) {
    return '(empty array)';
  }

  return value
    .flatMap((item, index) => {
      const prefix = `${index + 1}) `;
      const lines = formatRedisValue(item).split('\n');
      return [`${prefix}${lines[0] ?? ''}`, ...lines.slice(1).map((line) => `${' '.repeat(prefix.length)}${line}`)];
    })
    .join('\n');
}

function formatJson(value: unknown, indentation?: number): string {
  try {
    return JSON.stringify(value, null, indentation) ?? String(value);
  } catch {
    return String(value);
  }
}

function compactPromptName(value: string): string {
  const compact = value.replace(/[\r\n\t]+/g, ' ').trim() || 'database';
  return compact.length > 40 ? `${compact.slice(0, 37)}…` : compact;
}
