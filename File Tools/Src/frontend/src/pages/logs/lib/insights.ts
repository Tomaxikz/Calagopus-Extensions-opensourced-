import { type LogEntry, normalizeMessage } from './parse.ts';
import { stripStyles } from './styles.ts';

export interface ServerSession {
  start: number;
  startedAt: string;
  end: number;
  version?: string;
  startup?: number;
  ending: 'stopped' | 'crashed' | 'running' | 'unknown';
  endEntry?: number;
  players: number;
  errors: number;
}

export interface PlayerStats {
  name: string;
  joins: number;
  chat: number;
  commands: number;
  first: number;
}

export interface Insights {
  minecraft: boolean;
  sessions: ServerSession[];
  players: PlayerStats[];
  joins: number;
  commands: [string, number][];
  lag: { count: number; worstMs: number; worstEntry?: number; totalTicks: number };
  culprits: { name: string; count: number; first: number }[];
  sources: [string, number][];
  first?: LogEntry;
  last?: LogEntry;
}

const START =
  /^Starting minecraft server version (\S+)|^Starting Minecraft server on|^Booting up Velocity|^Enabled BungeeCord version|^ModLauncher running/;

const READY = /^Done \(([\d.,]+)s\)! For help/;
const STOP = /^Stopping server$|^Stopping the server|^Closing Server$|^Shutting down\.\.\.$|^Stopping proxy/;

const CRASH =
  /This crash report has been saved to|Encountered an unexpected exception|The server has stopped responding!|Exception in server tick loop|Preparing crash report/;

const JOIN = /^(\.?[\w]{2,16})(?:\[[^\]]*\])? (?:joined the game|logged in with entity id)/;
const CHAT = /^(?:\[Not Secure\] )?<(\.?[\w]{2,16})> /;
const COMMAND = /^(\.?[\w]{2,16}) issued server command: (\/\S+)/;
const LAG = /Can't keep up! Is the server overloaded\? Running (\d+)ms or (\d+) ticks behind/;

export function buildInsights(entries: LogEntry[]): Insights {
  const sessions: ServerSession[] = [];
  const players = new Map<string, PlayerStats>();
  const commands = new Map<string, number>();
  const culprits = new Map<string, { count: number; first: number }>();
  const sources = new Map<string, number>();
  const lag = { count: 0, worstMs: 0, worstEntry: undefined as number | undefined, totalTicks: 0 };
  let joins = 0;
  let minecraftSignals = 0;
  let current: (ServerSession & { names: Set<string> }) | null = null;

  const open = (entry: LogEntry, version?: string) => {
    current = {
      start: entry.id,
      startedAt: entry.time ?? `#${entry.line}`,
      end: entry.id,
      version,
      ending: 'running',
      players: 0,
      errors: 0,
      names: new Set(),
    };
    sessions.push(current);
  };

  for (const entry of entries) {
    const text = stripStyles(entry.message);
    if (entry.source && entry.source !== 'section') {
      sources.set(entry.source, (sources.get(entry.source) ?? 0) + 1);
    }
    const start = START.exec(text);
    if (start) {
      minecraftSignals++;
      const previous = current as (ServerSession & { names: Set<string> }) | null;
      const warmup =
        previous &&
        !previous.version &&
        previous.startup === undefined &&
        !previous.players &&
        entry.id - previous.start < 200;
      if (warmup && previous) {
        previous.version = start[1];
      } else {
        if (previous && previous.ending === 'running') {
          previous.ending = 'unknown';
        }
        open(entry, start[1]);
      }
    } else if (!current) {
      open(entry);
    }

    const session = current as unknown as ServerSession & { names: Set<string> };
    session.end = entry.id;
    if (entry.level === 'error' || entry.level === 'fatal') {
      session.errors++;
    }

    const ready = READY.exec(text);
    if (ready) {
      minecraftSignals++;
      session.startup = Number(ready[1].replace(',', '.'));
    }
    if (STOP.test(text) && session.ending === 'running') {
      session.ending = 'stopped';
      session.endEntry = entry.id;
    }
    if ((CRASH.test(text) || entry.level === 'fatal') && session.ending !== 'stopped') {
      session.ending = 'crashed';
      session.endEntry ??= entry.id;
    }

    const join = JOIN.exec(text);
    if (join) {
      minecraftSignals++;
      joins++;
      const stats = players.get(join[1]) ?? { name: join[1], joins: 0, chat: 0, commands: 0, first: entry.id };
      stats.joins++;
      players.set(join[1], stats);
      session.names.add(join[1]);
      session.players = session.names.size;
    }

    const chat = CHAT.exec(text);
    if (chat) {
      const stats = players.get(chat[1]) ?? { name: chat[1], joins: 0, chat: 0, commands: 0, first: entry.id };
      stats.chat++;
      players.set(chat[1], stats);
    }

    const command = COMMAND.exec(text);
    if (command) {
      const stats = players.get(command[1]) ?? { name: command[1], joins: 0, chat: 0, commands: 0, first: entry.id };
      stats.commands++;
      players.set(command[1], stats);
      commands.set(command[2], (commands.get(command[2]) ?? 0) + 1);
    }

    const lagMatch = LAG.exec(text);
    if (lagMatch) {
      minecraftSignals++;
      const ms = Number(lagMatch[1]);
      lag.count++;
      lag.totalTicks += Number(lagMatch[2]);
      if (ms > lag.worstMs) {
        lag.worstMs = ms;
        lag.worstEntry = entry.id;
      }
    }

    const culprit = entry.trace?.culprit;
    if (culprit) {
      const key = culprit.name;
      const known = culprits.get(key) ?? { count: 0, first: entry.id };
      known.count++;
      culprits.set(key, known);
    }
  }

  return {
    minecraft: minecraftSignals > 0,
    sessions: sessions.map(({ names: _names, ...session }: ServerSession & { names?: Set<string> }) => session),
    players: [...players.values()].sort((a, b) => b.joins - a.joins || b.chat + b.commands - (a.chat + a.commands)),
    joins,
    commands: [...commands].sort((a, b) => b[1] - a[1]).slice(0, 8),
    lag,
    culprits: [...culprits].map(([name, value]) => ({ name, ...value })).sort((a, b) => b.count - a.count),
    sources: [...sources].sort((a, b) => b[1] - a[1]).slice(0, 10),
    first: entries[0],
    last: entries[entries.length - 1],
  };
}

export interface ListRow {
  entry: LogEntry;
  count: number;
  last: LogEntry;
}

const normalized = new WeakMap<LogEntry, string>();

const messageKey = (entry: LogEntry) => {
  let key = normalized.get(entry);
  if (key === undefined) {
    key = normalizeMessage(stripStyles(entry.message));
    normalized.set(entry, key);
  }

  return key;
};

export function foldRepeats(entries: LogEntry[], expanded: Set<number>): ListRow[] {
  const rows: ListRow[] = [];
  let key = '';
  for (const entry of entries) {
    const simple = !entry.detail.length && !entry.fields && entry.source !== 'section';
    const entryKey = simple ? `${entry.level}|${entry.source ?? ''}|${messageKey(entry)}` : '';
    const previous = rows[rows.length - 1];
    if (simple && previous && entryKey === key && !expanded.has(previous.entry.id)) {
      previous.count++;
      previous.last = entry;
      continue;
    }

    rows.push({ entry, count: 1, last: entry });
    key = entryKey;
  }

  return rows;
}
