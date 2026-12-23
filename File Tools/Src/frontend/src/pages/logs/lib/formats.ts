import { stripStyles } from './styles.ts';
import { leadingTime } from './times.ts';

export type Level = 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'none';

export interface Head {
  time?: string;
  level?: Level;
  thread?: string;
  source?: string;
  message: string;
  fields?: Record<string, string>;
  extra?: string[];
}

export interface LogFormat {
  id: string;
  name: string;
  parse: (line: string) => Head | null;
  matches?: (line: string) => boolean;
}

const LEVEL_WORDS: Record<string, Level> = {
  fatal: 'fatal',
  fata: 'fatal',
  ftl: 'fatal',
  severe: 'fatal',
  critical: 'fatal',
  crit: 'fatal',
  emerg: 'fatal',
  emergency: 'fatal',
  alert: 'fatal',
  panic: 'fatal',
  pani: 'fatal',
  schwerwiegend: 'fatal',
  f: 'fatal',
  error: 'error',
  err: 'error',
  erro: 'error',
  eror: 'error',
  fail: 'error',
  failed: 'error',
  failure: 'error',
  exc: 'error',
  exception: 'error',
  assert: 'error',
  fehler: 'error',
  erreur: 'error',
  e: 'error',
  '!!': 'error',
  warn: 'warn',
  warning: 'warn',
  wrn: 'warn',
  wrng: 'warn',
  warnung: 'warn',
  avertissement: 'warn',
  advertencia: 'warn',
  w: 'warn',
  '!': 'warn',
  info: 'info',
  inf: 'info',
  information: 'info',
  informational: 'info',
  notice: 'info',
  noti: 'info',
  note: 'info',
  display: 'info',
  success: 'info',
  action: 'info',
  ok: 'info',
  passed: 'info',
  i: 'info',
  log: 'info',
  debug: 'debug',
  debu: 'debug',
  dbg: 'debug',
  dbug: 'debug',
  fine: 'debug',
  config: 'debug',
  develop: 'debug',
  d: 'debug',
  trace: 'trace',
  trac: 'trace',
  trc: 'trace',
  trce: 'trace',
  finer: 'trace',
  finest: 'trace',
  verbose: 'trace',
  veryverbose: 'trace',
  vrb: 'trace',
  verb: 'trace',
  silly: 'trace',
  sill: 'trace',
  v: 'trace',
};

export function toLevel(word: string | undefined, short = false): Level | undefined {
  if (!word) {
    return undefined;
  }

  const key = word.trim().toLowerCase();
  if (key.length === 1 && !short) {
    return undefined;
  }

  return Object.hasOwn(LEVEL_WORDS, key) ? LEVEL_WORDS[key] : undefined;
}

const EVERYDAY_WORDS = new Set([
  'config',
  'log',
  'fine',
  'alert',
  'display',
  'success',
  'exception',
  'action',
  'develop',
  'verb',
  'ok',
  'passed',
  'failed',
  'failure',
  'assert',
]);

function writtenLevel(word: string) {
  const text = word.trim();
  const capitals = text === text.toUpperCase();
  if (!capitals && EVERYDAY_WORDS.has(text.toLowerCase())) {
    return undefined;
  }

  return toLevel(text, capitals);
}

const PINO_LEVELS: [number, Level][] = [
  [60, 'fatal'],
  [50, 'error'],
  [40, 'warn'],
  [30, 'info'],
  [20, 'debug'],
  [10, 'trace'],
];

const levelFromNumber = (value: number) => PINO_LEVELS.find(([threshold]) => value >= threshold)?.[1] ?? 'trace';

const NOTHING = String.raw`\s*(?:0|none|null|<?nil>?|false|no|"")\s*(?:[,;)]|$)`;
const NOTHING_AFTER = new RegExp(`^${NOTHING}`);
const NOT_NOTHING = String.raw`(?!\s*[:=]${NOTHING})`;

const HTTP_STATUS =
  /"[A-Z]+ \S+ HTTP\/[\d.]+" ([45])\d\d\b|^(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) \S+ ([45])\d\d\b/;

const FATAL_ERROR = /\bfatal error\b/i;

const KEYWORD = new RegExp(
  String.raw`(?<!\b(?:NO|0) )\b(FATAL|SEVERE|CRITICAL|CRIT|EMERG|PANIC|FAILED|FAILURE|FAIL|EXCEPTION|ERROR|ERR|WARN(?:ING)?|INFO|DEBUG|TRACE)\b${NOT_NOTHING}`,
);

const PROBLEM_TAG = new RegExp(
  String.raw`(?:^|[\s[(<|:])(fatal|severe|critical|crit|panic|error|err|exception|warn(?:ing)?)(?:\[[\w-]+\])?(?:[\]>]|${NOT_NOTHING}[:=])`,
  'i',
);

const WARNING_WORD = /\b\w+Warning:/;

const EXCEPTION_WORD =
  /\b(?:[\w$]+\.)+[\w$]*(?:Exception|Error)\b|\b[A-Z]\w*(?:Exception|Error)\b(?=:|\)?\s*$)|\bERR_[A-Z_]+\b|\bEXCEPTION_[A-Z_]+\b|\bTraceback \(most recent call last\)|\bpanicked at\b|\b(?:ENOENT|EADDRINUSE|EADDRNOTAVAIL|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EACCES|EPERM|EPIPE|EHOSTUNREACH|ENETUNREACH|ENOSPC|EMFILE|EEXIST|EISDIR|ENOTDIR|ELIFECYCLE)\b/;

const OPENS_WITH_ERROR = new RegExp(
  String.raw`^(?:error|fatal|critical|failed|failure|exception|uncaught|unhandled|segmentation fault|aborted|could not|couldn't|unable to|cannot|can't|bus error|illegal instruction|killed(?=\s*$|\s+process\b))\b${NOT_NOTHING}`,
  'i',
);

const OPENS_WITH_WARNING = new RegExp(
  String.raw`^(?:warn(?:ing)?|invalid|missing|unknown|unsupported|deprecated|ignoring|skipping)\b${NOT_NOTHING}`,
  'i',
);

const CARRIES_ON = /\b(?:ignoring|skipping|continuing|retrying|will retry)\b/i;

const SEVERE =
  /(?<!\b(?:no|not|without|0) )\b(?:no space left on device|read-only file system|address already in use|out of memory|segfault|segmentation fault|core dumped|stack overflow|deadlock|assertion failed|terminate called|double free|undefined reference|cannot open shared object|SIG(?:SEGV|ABRT|BUS|ILL|FPE|KILL)|crashed|syntax error|parse error|exception reported|attempt to (?:index|call|compare|perform|concatenate))\b/i;

const TROUBLE = new RegExp(
  String.raw`\b(?:failed to|could not|couldn't|unable to|cannot|permission denied|access denied|connection refused|connection reset|no such file or directory|timed out|uncaught|unhandled|too many open files|not enough memory|broken pipe|network (?:is )?unreachable|no route to host|name or service not known|temporary failure in name resolution|(?:command|file|module|class|library|package|plugin|resource|directory|dependency) not found|exit(?:ed with)? (?:code|status) [1-9]\d*|status=[1-9]\d?|is not recognized as|deprecated${NOT_NOTHING})\b`,
  'i',
);

export function guessLevel(line: string): Level | undefined {
  const http = HTTP_STATUS.exec(line);
  if (http) {
    return (http[1] ?? http[2]) === '5' ? 'error' : 'warn';
  }

  const text = line.replace(/^<[^>\s]+> .*$/, '').replace(/"[^"]*"/g, '""');
  if (FATAL_ERROR.test(text)) {
    return 'fatal';
  }

  const keyword = KEYWORD.exec(text);
  if (keyword) {
    return toLevel(keyword[1]);
  }

  const tag = PROBLEM_TAG.exec(text);
  if (tag) {
    return toLevel(tag[1]);
  }
  if (WARNING_WORD.test(text)) {
    return 'warn';
  }
  if (EXCEPTION_WORD.test(text)) {
    return 'error';
  }

  const start = text.trimStart();
  if (OPENS_WITH_WARNING.test(start)) {
    return 'warn';
  }
  if (OPENS_WITH_ERROR.test(start) || SEVERE.test(text)) {
    return CARRIES_ON.test(text) ? 'warn' : 'error';
  }
  if (TROUBLE.test(text)) {
    return 'warn';
  }

  return undefined;
}

export const CONTINUATION =
  /^(?:\s+at\s|\s*Caused by:|\s*Suppressed:|\s*\.\.\. \d+ (?:more|common frames omitted)|\s+File ".*", line \d+|\s+\d+: \S|\s+-{3}> |\s*--- End of inner exception|\t|\s*\(Filename: |\s*#\d+ (?:\S+\(\d+\): |\[internal function\]|\{main\})|\s*Stack trace:\s*$|\s*stack backtrace:|\s*stack traceback:|goroutine \d+ \[|[\w./-]+(?:\.\(\*?\w+\))?\.\w+\(.*\)(?: \+0x[\da-f]+)?\s*$|\s+from \S+:\d+:in |\s+thrown in \S+ on line \d+|During handling of the above exception|The above exception was the direct cause)/;

const pluginPrefix = (message: string) => {
  const match = /^\[([A-Za-z0-9_ .+-]{2,32})\]:? (.*)$/.exec(message);
  return match && !/^Not Secure$/i.test(match[1]) ? { source: match[1], message: match[2] } : null;
};

const minecraft: LogFormat = {
  id: 'minecraft',
  name: 'Minecraft (vanilla, Paper, Fabric)',
  parse(line) {
    const match = /^\[(\d{2}:\d{2}:\d{2}(?:\.\d+)?)\] \[([^\]]*?)\/([A-Za-z]+)\](?: \(([^)]+)\))?:? ?(.*)$/.exec(line);
    if (!match) {
      return null;
    }

    const [, time, thread, level, source, message] = match;
    const plugin = source ? null : pluginPrefix(message);
    return {
      time,
      thread,
      level: toLevel(level) ?? 'info',
      source: source ?? plugin?.source,
      message: plugin?.message ?? message,
    };
  },
};

const forge: LogFormat = {
  id: 'forge',
  name: 'Minecraft Forge and NeoForge',
  parse(line) {
    const match =
      /^\[(\d{2}[A-Za-z]{3}\d{4} \d{2}:\d{2}:\d{2}(?:\.\d+)?)\] \[([^\]]+?)\/([A-Za-z]+)\] \[([^\]]+)\]: ?(.*)$/.exec(
        line,
      );
    if (!match) {
      return null;
    }

    const [, time, thread, level, source, message] = match;
    return { time, thread, level: toLevel(level) ?? 'info', source: source.replace(/\/$/, ''), message };
  },
};

const minecraftConsole: LogFormat = {
  id: 'minecraft-console',
  name: 'Paper console and Velocity',
  parse(line) {
    const match = /^\[(\d{2}:\d{2}:\d{2}) ([A-Z]{4,})\]:? (?:\[([^\]]+)\]:? )?(.*)$/.exec(line);
    if (!match || !toLevel(match[2])) {
      return null;
    }

    const [, time, level, source, message] = match;
    return { time, level: toLevel(level), source, message };
  },
};

const bungeecord: LogFormat = {
  id: 'bungeecord',
  name: 'BungeeCord and Waterfall',
  parse(line) {
    const match = /^(\d{2}:\d{2}:\d{2}) \[([A-Z]{4,})\] (?:\[([^\]]+)\] )?(.*)$/.exec(line);
    if (!match || !toLevel(match[2])) {
      return null;
    }

    const [, time, level, source, message] = match;
    return { time, level: toLevel(level), source, message };
  },
};

const crashReport: LogFormat = {
  id: 'crash-report',
  name: 'Minecraft crash report',
  parse(line) {
    if (!line.trim()) {
      return null;
    }

    const section = /^-{2,4} (.+?) -{2,4}$/.exec(line.trim());
    if (section) {
      return { level: 'none', source: 'section', message: section[1] };
    }

    const description = /^Description: (.*)$/.exec(line);
    if (description) {
      return { level: 'error', source: 'Description', message: description[1] };
    }
    if (/^(?:\s|Caused by:|Suppressed:|\.\.\.)/.test(line) || CONTINUATION.test(line)) {
      return null;
    }
    if (/^(?:[\w$]+\.)+[\w$]*(?:Exception|Error|Throwable)\b/.test(line)) {
      return { level: 'error', message: line };
    }

    return { level: 'none', message: line };
  },
};

const TAG = /^(?:\[([^\]]*)\]|<([^>\s]*)>|\(([^)\s]*)\)):?/;
const BARE_LEVEL = /^([A-Za-z]{3,13})(?:\[(?!E\d)([^\]\s]*)\])?([:!]?)(?=(\s{2,}|\t|\s|$))/;
const COLUMN_GAP = /^(?:\s{2,}|\t)/;
const LOGGER_LEVEL = /^([\w-]+)\.([A-Za-z]{3,13}):(?=\s)/;
const SYMBOL_LEVEL = /^(✖|✘|✗|❌|⨯|×|🚨|💥|⛔|⚠|❗|ℹ|✔|✓|✅|🐛)\uFE0F?(?=\s)/u;

const SYMBOLS: Record<string, Level> = {
  '✖': 'error',
  '✘': 'error',
  '✗': 'error',
  '❌': 'error',
  '⨯': 'error',
  '×': 'error',
  '🚨': 'error',
  '💥': 'error',
  '⛔': 'error',
  '⚠': 'warn',
  '❗': 'warn',
  ℹ: 'info',
  '✔': 'info',
  '✓': 'info',
  '✅': 'info',
  '🐛': 'debug',
};

const SINGLE_LEVEL = /^([DIWEF])\s+(?=[\w/.-]+:\s|[A-Z-]{2,}\s+\[)/;
const SEPARATOR = /^(?:\||(?:-{1,3}|:|=>|>|»|›)(?=\s))/;
const SKIPPED_TOKEN = /^(?:\{[\w-]*\}|(?:stdout|stderr)\s+[FP](?=\s))/;
const PROCESS_ID = /^\d+(?:\.\d+)?\s+(?=\[|-{1,3}\s|([A-Z]{3,13})\b)|^\d+#\d+:\s+/;
const NAME_TAG = /^\s*(?:0x[\da-fA-F]+|[A-Za-z][\w .:/@+-]{1,39})$/;
const STREAM_PREFIX = /^\s*(?:\d+\|([\w.-]+)|([\w.-]+[-_]\d+)|(PM2))\s*\|\s/;
const PROCESS_NOTE = /^(?:\((?:([\w./-]+)\/)?\d+ on [^)]+\)|([\w.-]+)\/\d+ on \S+):\s*/;

const LOGGER =
  /^(?![\w$.]*(?:Exception|Error)\b)([\w$]+(?:(?:\.|::|\/)[\w$]+)+(?::\d+)?|[\w$.]+:[\w$<>]+:\d+|[A-Z][\w$]+|[a-z][\w$-]+(?= - ))\s*(?: - |\s+:\s|: |\t)(.*)$/;

const PYTHON_FIELDS = /^-?\s*([\w.]+) - (CRITICAL|ERROR|WARNING|INFO|DEBUG) - (.*)$/;

function readTag(tag: string): { level?: Level; other?: string } {
  const text = tag.trim();
  const whole = writtenLevel(text);
  if (whole) {
    return { level: whole };
  }

  const after = /^(.+?)\s*[/:]\s*([A-Za-z]+)$/.exec(text);
  const afterLevel = after && writtenLevel(after[2]);
  if (after && afterLevel) {
    return { level: afterLevel, other: after[1] };
  }

  const before = /^([A-Za-z]+)(?:\s*[/:]\s*|\s+)(.+)$/.exec(text);
  const beforeLevel = before && writtenLevel(before[1]);
  if (before && beforeLevel) {
    return { level: beforeLevel, other: before[2] };
  }

  return {};
}

function readHead(line: string): Head {
  const head: Head = { message: line };
  let rest = line;
  let read = 0;
  const takeName = (name: string) => {
    if (head.time || name.startsWith('0x')) {
      head.thread ??= name;
    } else {
      head.source ??= name;
    }
  };

  const stream = STREAM_PREFIX.exec(line);
  if (stream) {
    head.source = stream[1] ?? stream[2] ?? stream[3];
    rest = line.slice(stream[0].length);
    read++;
  }

  for (let step = 0; step < 10; step++) {
    const found = leadingTime(rest);
    if (found && (!head.time || /^\s*\[/.test(rest))) {
      head.time ??= found.time;
      rest = found.rest;
      read++;
      if (found.tag) {
        const inner = readTag(found.tag);
        head.level ??= inner.level;
        if (inner.other) {
          head.source ??= inner.other;
        } else if (!inner.level) {
          head.thread ??= found.tag;
        }
      }
      continue;
    }

    rest = rest.trimStart();
    const tag = TAG.exec(rest);
    if (tag) {
      const content = tag[1] ?? tag[2] ?? tag[3] ?? '';
      const inner = readTag(content);
      if (inner.level && !head.level) {
        head.level = inner.level;
        if (inner.other) {
          takeName(inner.other.trim());
        }
      } else if (rest[0] !== '[') {
        if (rest[0] !== '(' || !head.level || !head.time || head.thread || !/^[A-Z]\w+$/.test(content)) {
          break;
        }

        head.thread = content;
      } else if (content.trim()) {
        const taken = head.time ? head.thread : head.source;
        if (taken !== undefined || (!head.time && !NAME_TAG.test(content))) {
          break;
        }

        takeName(content.trim());
      }

      rest = rest.slice(tag[0].length);
      read++;
      continue;
    }

    if (!head.level) {
      const word = BARE_LEVEL.exec(rest);
      if (word) {
        const [whole, name, bracket, mark, gap] = word;
        const afterUptime = read === 1 && !!head.time && /^\s*\d+\.\d+$/.test(head.time);
        const written = name === name.toUpperCase() || !!mark || COLUMN_GAP.test(gap) || afterUptime;
        const level = written ? writtenLevel(name) : undefined;
        const after = rest.slice(whole.length);
        if (level && !(mark === ':' && NOTHING_AFTER.test(after))) {
          head.level = level;
          if (bracket && !/^\d+$/.test(bracket)) {
            head.thread ??= bracket;
          }
          rest = after;
          read++;
          continue;
        }
      }

      const logger = LOGGER_LEVEL.exec(rest);
      const loggerLevel = logger && writtenLevel(logger[2]);
      if (logger && loggerLevel) {
        head.level = loggerLevel;
        head.source ??= logger[1];
        rest = rest.slice(logger[0].length);
        read++;
        continue;
      }

      const symbol = SYMBOL_LEVEL.exec(rest);
      if (symbol) {
        head.level = SYMBOLS[symbol[1]];
        rest = rest
          .slice(symbol[0].length)
          .trimStart()
          .replace(/^[a-z]+\s{2,}/, '');
        read++;
        continue;
      }

      const single = head.time && read === 1 ? SINGLE_LEVEL.exec(rest) : null;
      if (single) {
        head.level = toLevel(single[1], true);
        rest = rest.slice(single[0].length);
        read++;
        continue;
      }
    }
    if (!read) {
      break;
    }

    const separator = SEPARATOR.exec(rest) ?? SKIPPED_TOKEN.exec(rest);
    if (separator) {
      rest = rest.slice(separator[0].length);
      continue;
    }

    const pid = PROCESS_ID.exec(rest);
    if (pid && (!pid[1] || writtenLevel(pid[1]))) {
      rest = rest.slice(pid[0].length);
      continue;
    }
    break;
  }

  if (!read) {
    return head;
  }

  rest = rest.trimStart();
  const note = head.level ? PROCESS_NOTE.exec(rest) : null;
  if (note) {
    head.source ??= note[1] ?? note[2];
    rest = rest.slice(note[0].length);
  }

  const python = PYTHON_FIELDS.exec(rest);
  if (python) {
    head.source ??= python[1];
    head.level ??= toLevel(python[2]);
    rest = python[3];
  } else {
    const logger = LOGGER.exec(rest);
    if (logger && (head.level || head.thread) && !head.source) {
      head.source = logger[1];
      rest = logger[2];
    }
  }

  head.message = rest;

  return head;
}

const STARTS_WITH_LEVEL = /^\s*(?:\[\s*[A-Za-z!]+\s*\]|[A-Z]{3,13}:)/;

const timestamped: LogFormat = {
  id: 'timestamped',
  name: 'Timestamp and level (log4j, logback, Spring)',
  matches: (line) => readHead(line).time !== undefined,
  parse(line) {
    if (CONTINUATION.test(line)) {
      return null;
    }

    const head = readHead(line);
    if (!head.time && !(head.level && STARTS_WITH_LEVEL.test(line))) {
      return null;
    }

    return { ...head, level: head.level ?? guessLevel(head.message) };
  },
};

const FX_FILE = /^\[(\d{2}-\d{2}-\d{4} \d{2}:\d{2}:\d{2})\] \[\s*([A-Za-z]+)\s*\] \[\s*([^\]]*?)\s*\] ?(.*)$/;
const FX_CONSOLE = /^\[(?:\s+(?=[A-Za-z])|(?=script:|c-|citizen-))([^\]\s]+)\] ?(.*)$/;

const fxConsoleLine = (line: string) => {
  const match = FX_CONSOLE.exec(line);
  return match && !writtenLevel(match[1]) ? match : null;
};

const fxserver: LogFormat = {
  id: 'fxserver',
  name: 'FiveM and RedM (FXServer)',
  matches: (line) => FX_FILE.test(line) || !!fxConsoleLine(line),
  parse(line) {
    const file = FX_FILE.exec(line);
    if (file) {
      const [, time, level, channel, message] = file;
      return { time, level: toLevel(level) ?? guessLevel(message), source: channel || undefined, message };
    }

    const console = fxConsoleLine(line);
    if (!console) {
      return plain.parse(line);
    }

    const [, channel, text] = console;
    const tag = /^\[\s*([A-Za-z]+)\s*\]:?\s*(.*)$/.exec(text);
    const tagged = tag ? writtenLevel(tag[1]) : undefined;
    return {
      source: channel,
      level: tagged ?? guessLevel(text),
      message: tag && tagged ? tag[2] : text,
    };
  },
};

const UNREAL_STAMP = /^\[(\d{4}\.\d{2}\.\d{2}-\d{2}\.\d{2}\.\d{2}(?::\d+)?)\]\[\s*\d+\]/;
const UNREAL_LINE = /^(Log\w+): (?:(Fatal|Error|Warning|Display|Log|Verbose|VeryVerbose): )?(.*)$/;

const unreal: LogFormat = {
  id: 'unreal',
  name: 'Unreal Engine (ARK, Palworld, Satisfactory)',
  parse(line) {
    const stamp = UNREAL_STAMP.exec(line);
    const rest = stamp ? line.slice(stamp[0].length) : line;
    const match = UNREAL_LINE.exec(rest);
    if (!match) {
      return stamp ? { time: stamp[1], level: guessLevel(rest) ?? 'info', message: rest } : null;
    }

    const [, category, severity, message] = match;
    return { time: stamp?.[1], source: category, level: toLevel(severity) ?? guessLevel(message) ?? 'info', message };
  },
};

const REDIS_MARKS: Record<string, Level> = { '#': 'warn', '*': 'info', '-': 'debug', '.': 'trace' };

const redis: LogFormat = {
  id: 'redis',
  name: 'Redis',
  parse(line) {
    const match = /^(?:\d+:[XCSM]|\[\d+\]) (\d{2} [A-Z][a-z]{2}(?: \d{4})? \d{2}:\d{2}:\d{2}\.\d+) ([#*.-]) (.*)$/.exec(
      line,
    );
    return match ? { time: match[1], level: REDIS_MARKS[match[2]], message: match[3] } : null;
  },
};

const bepinex: LogFormat = {
  id: 'bepinex',
  name: 'BepInEx mods (Valheim, Lethal Company)',
  parse(line) {
    const match = /^\[(Fatal|Error|Warning|Message|Info|Debug)\s*:\s*([^\]]*?)\s*\] ?(.*)$/.exec(line);
    if (!match) {
      return null;
    }

    const [, level, source, text] = match;
    const unityTime = leadingTime(text);
    return {
      time: unityTime?.time,
      level: level === 'Message' ? 'info' : toLevel(level),
      source: source || undefined,
      message: unityTime ? unityTime.rest.replace(/^[:\s]+/, '') : text,
    };
  },
};

const zomboid: LogFormat = {
  id: 'zomboid',
  name: 'Project Zomboid',
  parse(line) {
    const match =
      /^(?:\[([^\]]+)\]\s*)?(LOG|WARN|ERROR|DEBUG|TRACE|FATAL)\s*:\s*(\w+)\s*,?\s*(?:f:\d+,\s*)?(?:t:)?(\d{10,13})(?:,\s*st:[\d,]+)?>\s*(.*)$/.exec(
        line,
      );
    if (!match) {
      return null;
    }

    const [, written, level, source, epoch, message] = match;
    return { time: written ?? epoch, level: toLevel(level), source, message };
  },
};

const teamspeak: LogFormat = {
  id: 'teamspeak',
  name: 'TeamSpeak 3',
  parse(line) {
    const match =
      /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d+)\|\s*([A-Za-z]+)\s*\|\s*([^|]*?)\s*\|\s*\d*\s*\|\s?(.*)$/.exec(line);
    if (!match) {
      return null;
    }

    const [, time, level, source, message] = match;
    return { time, level: toLevel(level) ?? guessLevel(message), source: source || undefined, message };
  },
};

const WINE_LINE = /^(?:\d+\.\d+:)?([0-9a-f]{4}):(err|warn|fixme|trace):([\w-]+):(.*)$/;
const WINE_LEVELS: Record<string, Level> = { err: 'error', warn: 'warn', fixme: 'debug', trace: 'trace' };

const wine: LogFormat = {
  id: 'wine',
  name: 'Wine and Proton',
  matches: (line) => WINE_LINE.test(line),
  parse(line) {
    const match = WINE_LINE.exec(line);
    if (!match) {
      return plain.parse(line);
    }

    const [, thread, level, source, message] = match;
    return { thread, level: WINE_LEVELS[level], source, message };
  },
};

const chromium: LogFormat = {
  id: 'chromium',
  name: 'Chromium and CEF',
  parse(line) {
    const match = /^\[(?:\d+:){0,2}(\d{2})(\d{2})\/(\d{2})(\d{2})(\d{2})(\.\d+)?:([A-Z]+)\d*:([^\]]+)\] ?(.*)$/.exec(
      line,
    );
    if (!match) {
      return null;
    }

    const [, month, day, hour, minute, second, fraction = '', level, source, message] = match;
    return {
      time: `${month}-${day} ${hour}:${minute}:${second}${fraction}`,
      level: toLevel(level) ?? guessLevel(message),
      source,
      message,
    };
  },
};

const ruby: LogFormat = {
  id: 'ruby',
  name: 'Ruby Logger',
  parse(line) {
    const match = /^[DIWEFA], \[(\S+)\s+#\d+\]\s+([A-Z]+) -- ([^:]*): ?(.*)$/.exec(line);
    if (!match) {
      return null;
    }

    const [, time, level, source, message] = match;
    return { time, level: toLevel(level) ?? 'info', source: source.trim() || undefined, message };
  },
};

const klog: LogFormat = {
  id: 'klog',
  name: 'Kubernetes (klog, glog)',
  parse(line) {
    const match = /^([IWEF])(\d{4} \d{2}:\d{2}:\d{2}\.\d+)\s+\d+\s+([^\]\s]+)\] ?(.*)$/.exec(line);
    if (!match) {
      return null;
    }

    const [, level, time, source, message] = match;
    return { time, level: toLevel(level, true), source, message };
  },
};

const pythonBasic: LogFormat = {
  id: 'python',
  name: 'Python logging',
  parse(line) {
    const match = /^(CRITICAL|ERROR|WARNING|INFO|DEBUG):([^:\s]*):(.*)$/.exec(line);
    if (!match) {
      return null;
    }

    return { level: toLevel(match[1]), source: match[2] || undefined, message: match[3] };
  },
};

const rustLog: LogFormat = {
  id: 'rust',
  name: 'Rust env_logger',
  parse(line) {
    const match = /^\[(\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)\s+([A-Z]+)\s+([^\]\s]+)\] ?(.*)$/.exec(line);
    if (!match || !toLevel(match[2])) {
      return null;
    }

    return { time: match[1], level: toLevel(match[2]), source: match[3], message: match[4] };
  },
};

const JSON_TIME = ['time', 'timestamp', 'ts', '@timestamp', 'date', 'datetime', 't'];

const JSON_LEVEL = [
  'level',
  'lvl',
  'severity',
  'levelname',
  'levelName',
  'loglevel',
  'logLevel',
  'log_level',
  'log.level',
  'l',
];

const JSON_MESSAGE = ['msg', 'message', 'text', 'event', 'm', 'log'];
const JSON_SOURCE = ['logger', 'name', 'logger_name', 'module', 'component', 'caller', 'target', 'source'];
const JSON_THREAD = ['thread', 'thread_name', 'threadName', 'goroutine'];
const JSON_STACK = ['stack', 'stack_trace', 'stacktrace', 'exception', 'exc_info', 'error.stack', 'err'];

const pick = (record: Record<string, unknown>, keys: string[]) => {
  for (const key of keys) {
    if (record[key] !== undefined && record[key] !== null) {
      return { key, value: record[key] };
    }
  }

  return null;
};

const asText = (value: unknown): string => {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }

  return JSON.stringify(value);
};

const formatTime = (value: unknown): string => {
  if (typeof value === 'number') {
    const ms = value > 1e14 ? value / 1e6 : value > 1e11 ? value : value * 1000;
    return new Date(ms).toISOString();
  }
  if (value && typeof value === 'object' && '$date' in value) {
    return formatTime((value as { $date: unknown }).$date);
  }

  return asText(value);
};

const jsonLevel = (value: unknown) => {
  if (typeof value === 'number') {
    return levelFromNumber(value);
  }
  if (typeof value !== 'string') {
    return undefined;
  }
  if (/^\d+$/.test(value)) {
    return levelFromNumber(Number(value));
  }

  return toLevel(value.replace(/\d+$/, ''), true);
};

const jsonLines: LogFormat = {
  id: 'json',
  name: 'JSON lines (pino, bunyan, zap, winston)',
  parse(line) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) {
      return null;
    }

    let record: Record<string, unknown>;

    try {
      record = JSON.parse(trimmed);
    } catch {
      return null;
    }
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      return null;
    }

    const used = new Set<string>();
    const take = (keys: string[]) => {
      const found = pick(record, keys);
      if (found) {
        used.add(found.key);
      }

      return found?.value;
    };
    const level = jsonLevel(take([...JSON_LEVEL, 's']));
    const time = take(JSON_TIME);
    const message = take(JSON_MESSAGE);
    const source = take([...JSON_SOURCE, 'c']);
    const thread = take([...JSON_THREAD, 'ctx']);
    const stack = take(JSON_STACK);
    const messageText = message !== undefined ? asText(message).trimEnd() : '';
    const stackValue = stack && typeof stack === 'object' && 'stack' in stack ? stack.stack : stack;
    const stackText = stackValue !== undefined ? asText(stackValue) : '';
    const fields: Record<string, string> = {};
    for (const [key, value] of Object.entries(record)) {
      if (!used.has(key) && !['v', 'pid', 'hostname'].includes(key)) {
        fields[key] = asText(value);
      }
    }

    return {
      time: time !== undefined ? formatTime(time) : undefined,
      level: level ?? (stackText ? 'error' : guessLevel(messageText)),
      source: source !== undefined ? asText(source) : undefined,
      thread: thread !== undefined ? asText(thread) : undefined,
      message: messageText,
      fields: Object.keys(fields).length ? fields : undefined,
      extra: stackText ? stackText.split(/\r?\n/) : undefined,
    };
  },
};

const LOGFMT_PAIR = /([\w.@-]+)=("(?:[^"\\]|\\.)*"|\S*)/g;

const logfmt: LogFormat = {
  id: 'logfmt',
  name: 'logfmt (key=value)',
  parse(line) {
    if (!/\b(?:level|lvl|severity|msg)=/.test(line)) {
      return null;
    }

    const pairs: Record<string, string> = {};
    let count = 0;
    for (const match of line.matchAll(LOGFMT_PAIR)) {
      const value = match[2].startsWith('"') ? match[2].slice(1, -1).replace(/\\(.)/g, '$1') : match[2];
      pairs[match[1]] = value;
      count++;
    }
    if (count < 2) {
      return null;
    }

    const take = (keys: string[]) => {
      for (const key of keys) {
        if (key in pairs) {
          const value = pairs[key];
          delete pairs[key];

          return value;
        }
      }

      return undefined;
    };
    const level = toLevel(take(JSON_LEVEL), true);
    const time = take(JSON_TIME);
    const message = take(JSON_MESSAGE) ?? '';
    const source = take(JSON_SOURCE);
    return { time, level, source, message, fields: Object.keys(pairs).length ? pairs : undefined };
  },
};

const access: LogFormat = {
  id: 'access',
  name: 'Web server access log (nginx, Apache)',
  parse(line) {
    const match =
      /^(\S+) \S+ (\S+) \[([^\]]+)\] "([A-Z]+) ([^" ]+)(?: [^"]*)?" (\d{3}) (\d+|-)(?: "([^"]*)" "([^"]*)")?/.exec(
        line,
      );
    if (!match) {
      return null;
    }

    const [, client, user, time, method, path, status, size, referer, agent] = match;
    const code = Number(status);
    const fields: Record<string, string> = { size };
    if (user !== '-') {
      fields.user = user;
    }
    if (referer && referer !== '-') {
      fields.referer = referer;
    }
    if (agent) {
      fields.agent = agent;
    }

    return {
      time,
      level: code >= 500 ? 'error' : code >= 400 ? 'warn' : 'info',
      source: client,
      message: `${method} ${path} ${status}`,
      fields,
    };
  },
};

const SYSLOG_SEVERITY: Level[] = ['fatal', 'fatal', 'fatal', 'error', 'warn', 'info', 'info', 'debug'];

const syslog: LogFormat = {
  id: 'syslog',
  name: 'syslog',
  parse(line) {
    const modern = /^<(\d+)>1 (\S+) (\S+) (\S+) (\S+) (\S+) (?:-|\[.*?\]) ?(.*)$/.exec(line);
    if (modern) {
      return {
        time: modern[2],
        level: SYSLOG_SEVERITY[Number(modern[1]) % 8],
        source: modern[4] === '-' ? undefined : modern[4],
        message: modern[7],
      };
    }

    const classic = /^(?:<(\d+)>)?([A-Z][a-z]{2} [ \d]\d \d{2}:\d{2}:\d{2}) (\S+) ([^:[\s]+)(?:\[(\d+)\])?: (.*)$/.exec(
      line,
    );
    if (!classic) {
      return null;
    }

    const message = classic[6];
    return {
      time: classic[2],
      level: classic[1] ? SYSLOG_SEVERITY[Number(classic[1]) % 8] : (guessLevel(message) ?? 'info'),
      source: classic[4],
      message,
    };
  },
};

const sourceEngine: LogFormat = {
  id: 'source',
  name: 'Source engine (srcds)',
  parse(line) {
    const match = /^L (\d{2}\/\d{2}\/\d{4} - \d{2}:\d{2}:\d{2}): (.*)$/.exec(line);
    if (!match) {
      return null;
    }

    return { time: match[1], level: guessLevel(match[2]) ?? 'info', message: match[2] };
  },
};

const unity: LogFormat = {
  id: 'unity',
  name: 'Unity games (Valheim, Rust, 7 Days)',
  parse(line) {
    const match = /^(\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}:\d{2}):? (?!\[)(.*)$/.exec(line);
    if (!match) {
      return null;
    }

    return { time: match[1], level: guessLevel(match[2]) ?? 'info', message: match[2] };
  },
};

export const plain: LogFormat = {
  id: 'plain',
  name: 'Plain text',
  parse(line) {
    if (CONTINUATION.test(line) || (/^\s{2,}\S/.test(line) && !/^\s{2,}\[/.test(line))) {
      return null;
    }

    const head = readHead(line);
    return { ...head, level: head.level ?? guessLevel(head.message) ?? 'none' };
  },
};

export const FORMATS: LogFormat[] = [
  crashReport,
  forge,
  minecraft,
  minecraftConsole,
  bungeecord,
  rustLog,
  fxserver,
  unreal,
  redis,
  bepinex,
  zomboid,
  teamspeak,
  wine,
  chromium,
  ruby,
  klog,
  jsonLines,
  access,
  syslog,
  sourceEngine,
  unity,
  pythonBasic,
  logfmt,
  timestamped,
  plain,
];

export const formatById = (id: string) => FORMATS.find((format) => format.id === id) ?? plain;

export function detectFormat(lines: string[]): LogFormat {
  const sample = lines
    .filter((line) => line.trim())
    .slice(0, 400)
    .map(stripStyles);
  if (!sample.length) {
    return plain;
  }
  if (/^-{4} Minecraft Crash Report -{4}/.test(sample[0].trim())) {
    return crashReport;
  }

  let best = plain;
  let bestScore = 0;
  for (const format of FORMATS) {
    if (format === plain || format === crashReport) {
      continue;
    }

    const reads = format.matches ?? format.parse;
    let hits = 0;
    for (const line of sample) {
      if (reads(line)) {
        hits++;
      }
    }

    const score = hits / sample.length;
    if (score > bestScore + (format === timestamped ? 0.25 : 0.02)) {
      best = format;
      bestScore = score;
    }
  }

  return bestScore >= 0.25 ? best : plain;
}
