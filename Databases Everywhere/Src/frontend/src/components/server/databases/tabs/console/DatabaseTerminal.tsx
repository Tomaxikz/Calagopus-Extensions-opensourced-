import { useComputedColorScheme } from '@mantine/core';
import { FitAddon } from '@xterm/addon-fit';
import { type ITerminalInitOnlyOptions, type ITerminalOptions, Terminal as XTerm } from '@xterm/xterm';
import { useEffect, useRef } from 'react';
import { getXtermTheme } from '@/lib/editor/xterm.ts';
import type { DatabaseProtocol, QueryOutput } from '../../../../../types/databases.ts';
import { parseTerminalOutput, safeTerminalText } from '../../../../../server/databases/tabs/console/terminalOutput.ts';
import translations from '../../../../../translations.ts';

import '@xterm/xterm/css/xterm.css';
import '@/lib/editor/xterm.css';

export type ConsoleEntry = {
  id: number;
  command: string;
} & ({ state: 'running' } | { state: 'success'; output: QueryOutput } | { state: 'error'; error: string });

interface DatabaseTerminalProps {
  entries: ConsoleEntry[];
  prompt: string;
  protocol: DatabaseProtocol;
  protocolLabel: string;
  databaseName: string;
  onClick?: () => void;
}

const ANSI = {
  reset: '\x1b[0m',
  boldPrimary: '\x1b[1;35m',
  dim: '\x1b[2m',
  error: '\x1b[31m',
  success: '\x1b[32m',
  warning: '\x1b[33m',
} as const;

export default function DatabaseTerminal({
  entries,
  prompt,
  protocol,
  protocolLabel,
  databaseName,
  onClick,
}: DatabaseTerminalProps) {
  const { t } = translations.useTranslations();
  const colorScheme = useComputedColorScheme('dark');
  const containerRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<XTerm | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    const options: ITerminalOptions & ITerminalInitOnlyOptions = {
      fontSize: 14,
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
      allowTransparency: true,
      convertEol: true,
      cursorBlink: false,
      disableStdin: true,
      lineHeight: 1.25,
      screenReaderMode: true,
      scrollback: 5000,
      smoothScrollDuration: 0,
    };
    const terminal = new XTerm(options);
    const fitAddon = new FitAddon();
    terminal.loadAddon(fitAddon);
    terminal.open(container);
    fitAddon.fit();

    terminalRef.current = terminal;

    let frame: number | null = null;
    const observer = new ResizeObserver(() => {
      if (frame !== null) {
        return;
      }
      frame = requestAnimationFrame(() => {
        frame = null;
        fitAddon.fit();
      });
    });
    observer.observe(container);

    return () => {
      observer.disconnect();
      if (frame !== null) {
        cancelAnimationFrame(frame);
      }
      terminal.dispose();
      terminalRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (terminalRef.current) {
      terminalRef.current.options.theme = getXtermTheme(colorScheme === 'dark');
    }
  }, [colorScheme]);

  useEffect(() => {
    const terminal = terminalRef.current;
    if (!terminal) {
      return;
    }

    const lines = [
      `${ANSI.boldPrimary}${safeTerminalText(
        t('server.consoleTerminal.welcome', { protocol: protocolLabel, database: databaseName }),
      )}${ANSI.reset}`,
      `${ANSI.dim}${safeTerminalText(t('server.consoleTerminal.ready', {}))}${ANSI.reset}`,
    ];

    for (const entry of entries) {
      lines.push('', ...formatCommand(prompt, entry.command));

      if (entry.state === 'running') {
        lines.push(`${ANSI.warning}${safeTerminalText(t('server.consoleTerminal.executing', {}))}${ANSI.reset}`);
        continue;
      }

      if (entry.state === 'error') {
        lines.push(
          `${ANSI.error}${safeTerminalText(t('server.consoleTerminal.error', { error: entry.error }))}${ANSI.reset}`,
        );
        continue;
      }

      const parsed = parseTerminalOutput(protocol, entry.output);
      if (parsed.content) {
        lines.push(safeTerminalText(parsed.content));
      }

      const summary =
        parsed.rowCount > 0
          ? t('server.consoleTerminal.rowsInSet', { count: parsed.rowCount, elapsed: parsed.elapsedMs })
          : parsed.affectedRows !== null
            ? t('server.consoleTerminal.queryOk', { count: parsed.affectedRows, elapsed: parsed.elapsedMs })
            : t('server.consoleTerminal.emptySet', { elapsed: parsed.elapsedMs });
      lines.push(`${ANSI.success}${safeTerminalText(summary)}${ANSI.reset}`);
      if (parsed.truncated) {
        lines.push(`${ANSI.warning}${safeTerminalText(t('server.consoleTerminal.truncated', {}))}${ANSI.reset}`);
      }
    }

    // Queue the reset with its output so it cannot race with an earlier write.
    terminal.write(`\x1bc\x1b[?25l${lines.join('\n')}\n`, () => {
      if (terminalRef.current === terminal) {
        terminal.scrollToBottom();
      }
    });
  }, [databaseName, entries, prompt, protocol, protocolLabel, t]);

  return (
    <div className='relative min-h-0 min-w-0 flex-1 overflow-hidden' role='log' aria-live='polite' onClick={onClick}>
      <div ref={containerRef} className='absolute inset-0' />
    </div>
  );
}

function formatCommand(prompt: string, command: string): string[] {
  const lines = safeTerminalText(command).split('\n');
  const continuation = `${' '.repeat(Math.max(0, prompt.length - 3))}... `;
  return [
    `${ANSI.boldPrimary}${safeTerminalText(prompt)}${ANSI.reset} ${lines[0] ?? ''}`,
    ...lines.slice(1).map((line) => `${ANSI.dim}${continuation}${ANSI.reset}${line}`),
  ];
}
