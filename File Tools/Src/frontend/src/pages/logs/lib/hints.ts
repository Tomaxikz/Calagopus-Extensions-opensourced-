import type { LogEntry } from './parse.ts';
import { stripStyles } from './styles.ts';

export type Severity = 'critical' | 'problem' | 'warning' | 'notice';

export interface Hint {
  id: HintId;
  severity: Severity;
  subject: string;
  values: Record<string, string>;
}

export type HintId =
  | 'cantKeepUp'
  | 'outOfMemory'
  | 'javaVersion'
  | 'portInUse'
  | 'eula'
  | 'missingDependency'
  | 'invalidPlugin'
  | 'duplicatePlugin'
  | 'pluginStartup'
  | 'watchdog'
  | 'mixin'
  | 'missingMods'
  | 'duplicateMods'
  | 'movedTooQuickly'
  | 'authentication'
  | 'versionMismatch'
  | 'databaseLogin'
  | 'connectionRefused'
  | 'pluginBug'
  | 'brokenChunk'
  | 'diskFull'
  | 'tooManyFiles'
  | 'missingModule'
  | 'scanners'
  | 'crash'
  | 'crashFrom'
  | 'killed'
  | 'exitKilled'
  | 'exitCrash'
  | 'exitStopped'
  | 'exitNoCommand'
  | 'exitNotRunnable'
  | 'exitError'
  | 'alreadyRunning'
  | 'licenseKey'
  | 'permissionDenied'
  | 'missingFile'
  | 'timeout'
  | 'hostNotFound'
  | 'certificate'
  | 'database'
  | 'configError'
  | 'invalidToken'
  | 'rateLimited'
  | 'missingResource'
  | 'scriptError'
  | 'hitch'
  | 'unhandled'
  | 'download'
  | 'offlineMode'
  | 'outdated'
  | 'serverErrors'
  | 'codeBug';

const JAVA_RELEASES: Record<number, number> = {
  52: 8,
  53: 9,
  54: 10,
  55: 11,
  56: 12,
  57: 13,
  58: 14,
  59: 15,
  60: 16,
  61: 17,
  62: 18,
  63: 19,
  64: 20,
  65: 21,
  66: 22,
  67: 23,
  68: 24,
  69: 25,
};

const javaRelease = (classVersion: string) => String(JAVA_RELEASES[Number(classVersion)] ?? Number(classVersion) - 44);

interface Rule {
  id: HintId;
  severity: Severity;
  anyLevel?: boolean;
  levels?: LogEntry['level'][];
  by?: string;
  patterns: RegExp[];
  values?: (match: RegExpExecArray, pattern: number, text: string) => Record<string, string> | null;
}

const EXIT_CODE =
  /\b(?:exit(?:ed)?(?:\s+with)?\s+(?:code|status)|exit\s*code|exit\s+status|process\s+exited\s+with|terminated\s+with\s+(?:exit\s+)?(?:code|status))\s*[:=]?\s*(-?\d{1,10}|0x[0-9a-f]{1,8})\b/i;

const EXIT_SIGNAL =
  /\b(?:killed|terminated|stopped) by signal:? (?:SIG)?([A-Z]{3,6}|\d{1,2})\b|\bsignal: (killed|terminated|interrupt|hangup|aborted|segmentation fault|bus error|illegal instruction|floating point exception)\b/i;

const SIGNALS: Record<number, string> = {
  1: 'SIGHUP',
  2: 'SIGINT',
  3: 'SIGQUIT',
  4: 'SIGILL',
  6: 'SIGABRT',
  7: 'SIGBUS',
  8: 'SIGFPE',
  9: 'SIGKILL',
  11: 'SIGSEGV',
  13: 'SIGPIPE',
  15: 'SIGTERM',
};

const SIGNAL_WORDS: Record<string, number> = {
  killed: 9,
  terminated: 15,
  interrupt: 2,
  hangup: 1,
  aborted: 6,
  'segmentation fault': 11,
  'bus error': 7,
  'illegal instruction': 4,
  'floating point exception': 8,
};

const WINDOWS_CRASHES: Record<number, string> = {
  0xc0000005: 'STATUS_ACCESS_VIOLATION',
  0xc000001d: 'STATUS_ILLEGAL_INSTRUCTION',
  0xc0000094: 'STATUS_INTEGER_DIVIDE_BY_ZERO',
  0xc00000fd: 'STATUS_STACK_OVERFLOW',
  0xc0000374: 'STATUS_HEAP_CORRUPTION',
  0xc0000409: 'STATUS_STACK_BUFFER_OVERRUN',
};

const WINDOWS_CTRL_C = 0xc000013a;

export type ExitKind = 'killed' | 'crash' | 'stopped' | 'noCommand' | 'notRunnable' | 'error';

export interface ExitCode {
  code: number;
  kind: ExitKind;
  signal: string;
}

export function readExitCode(text: string): ExitCode | null {
  let code: number;
  const coded = EXIT_CODE.exec(text);
  if (coded) {
    code = Number(coded[1]);
  } else {
    const signalled = EXIT_SIGNAL.exec(text);
    if (!signalled) {
      return null;
    }

    const named = signalled[1] ?? '';
    const number = /^\d+$/.test(named)
      ? Number(named)
      : named
        ? Number(Object.keys(SIGNALS).find((key) => SIGNALS[Number(key)] === `SIG${named.toUpperCase()}`))
        : SIGNAL_WORDS[signalled[2].toLowerCase()];
    if (!number) {
      return null;
    }

    code = 128 + number;
  }
  if (!Number.isFinite(code) || code === 0) {
    return null;
  }

  if (code < 0) {
    code += 0x100000000;
  }
  if (code === WINDOWS_CTRL_C) {
    return { code, kind: 'stopped', signal: 'CTRL_C' };
  }

  const windows = WINDOWS_CRASHES[code];
  if (windows) {
    return { code, kind: 'crash', signal: windows };
  }

  const signal = code > 128 && code < 160 ? (SIGNALS[code - 128] ?? '') : '';
  if (signal === 'SIGKILL') {
    return { code, kind: 'killed', signal };
  }
  if (signal === 'SIGTERM' || signal === 'SIGINT' || signal === 'SIGHUP' || signal === 'SIGQUIT') {
    return { code, kind: 'stopped', signal };
  }
  if (signal && signal !== 'SIGPIPE') {
    return { code, kind: 'crash', signal };
  }
  if (code === 127) {
    return { code, kind: 'noCommand', signal: '' };
  }
  if (code === 126) {
    return { code, kind: 'notRunnable', signal: '' };
  }

  return { code, kind: 'error', signal };
}

const exitRule = (id: HintId, kind: ExitKind, severity: Severity): Rule => ({
  id,
  severity,
  anyLevel: true,
  by: 'code',
  patterns: [EXIT_CODE, EXIT_SIGNAL],
  values: (_match, _pattern, text) => {
    const exit = readExitCode(text);
    if (!exit || exit.kind !== kind) {
      return null;
    }

    const code = exit.code > 0xffff ? `0x${exit.code.toString(16).toUpperCase()}` : String(exit.code);
    return { code, signal: exit.signal || code };
  },
});

const leaf = (name: string) => name.split(/[\\/]/).pop() ?? name;

const RULES: Rule[] = [
  {
    id: 'cantKeepUp',
    severity: 'warning',
    levels: ['warn'],
    patterns: [/Can't keep up! Is the server overloaded\? Running (\d+)ms or (\d+) ticks behind/],
    values: (match) => ({ seconds: (Number(match[1]) / 1000).toFixed(1), ticks: match[2] }),
  },
  {
    id: 'hitch',
    severity: 'warning',
    anyLevel: true,
    patterns: [/hitch warning: (?:frame time|timer interval) of (\d+) milliseconds/i],
    values: (match) => ({ ms: match[1] }),
  },
  {
    id: 'javaVersion',
    severity: 'critical',
    patterns: [
      /UnsupportedClassVersionError: (\S+?)(?: \(.*?\))? has been compiled by a more recent version of the Java Runtime \(class file version ([\d.]+)\), this version of the Java Runtime only recognizes class file versions up to ([\d.]+)/,
      /requires (?:running the server with |)Java (\d+)(?: or (?:newer|above|later))?/i,
    ],
    values: (match, pattern, text) => {
      if (pattern === 0) {
        return {
          name: match[1].split('/').pop() ?? match[1],
          needed: javaRelease(match[2]),
          current: javaRelease(match[3]),
        };
      }

      return /java|server/i.test(text) ? { name: '', needed: match[1], current: '' } : null;
    },
  },
  {
    id: 'outOfMemory',
    severity: 'critical',
    patterns: [
      /java\.lang\.OutOfMemoryError(?:: (.+))?/,
      /(JavaScript heap out of memory)/,
      /\b(MemoryError)\b|std::(bad_alloc)|(Cannot allocate memory)/,
    ],
    values: (match) => ({ kind: match[1] ?? match[2] ?? match[3] ?? 'Java heap space' }),
  },
  {
    id: 'killed',
    severity: 'critical',
    anyLevel: true,
    patterns: [/Out of memory: Killed process|Out of memory: true|oom[-_ ]kill|OOMKilled/i, /^Killed\s*$/],
  },
  exitRule('exitKilled', 'killed', 'critical'),
  exitRule('exitCrash', 'crash', 'critical'),
  exitRule('exitNoCommand', 'noCommand', 'critical'),
  exitRule('exitNotRunnable', 'notRunnable', 'critical'),
  exitRule('exitError', 'error', 'problem'),
  exitRule('exitStopped', 'stopped', 'notice'),
  {
    id: 'portInUse',
    severity: 'critical',
    patterns: [/FAILED TO BIND TO PORT|Address already in use|BindException|EADDRINUSE/],
  },
  {
    id: 'eula',
    severity: 'critical',
    anyLevel: true,
    patterns: [/You need to agree to the EULA/i],
  },
  {
    id: 'alreadyRunning',
    severity: 'critical',
    anyLevel: true,
    patterns: [
      /session\.lock|already locked \(possibly by other Minecraft instance|Failed to (?:acquire|obtain) (?:directory )?lock|another instance (?:is|of .* is) already running/i,
    ],
  },
  {
    id: 'licenseKey',
    severity: 'critical',
    anyLevel: true,
    patterns: [
      /No sv_licenseKey specified|A valid license(?: key)? check is required|license key (?:specified )?is (?:invalid|not valid)|Invalid license key/i,
    ],
  },
  {
    id: 'missingDependency',
    severity: 'problem',
    by: 'plugin',
    patterns: [
      /Could not load '(?:plugins\/)?([^']+?)(?:\.jar)?' .*?\n?.*?Unknown\/missing dependency plugins: \[([^\]]+)\]/s,
      /Unknown\/missing dependency plugins: \[([^\]]+)\]/,
      /(?:Plugin|plugin) '?(\S+?)'? (?:requires|depends on) (?:plugin )?'?([\w-]+)'?(?:,)? (?:which is not installed|but it is not|that is not)/,
    ],
    values: (match, pattern) =>
      pattern === 1 ? { plugin: 'A plugin', dependency: match[1] } : { plugin: match[1], dependency: match[2] },
  },
  {
    id: 'invalidPlugin',
    severity: 'problem',
    patterns: [
      /InvalidDescriptionException|Invalid plugin\.yml|plugin\.yml not found|Jar does not contain plugin\.yml/i,
    ],
  },
  {
    id: 'duplicatePlugin',
    severity: 'problem',
    by: 'plugin',
    patterns: [/Ambiguous plugin name [`'"]?([^`'"\s]+)[`'"]?/],
    values: (match) => ({ plugin: match[1] }),
  },
  {
    id: 'watchdog',
    severity: 'critical',
    patterns: [/The server has stopped responding!|A single server tick took|Watchdog/],
  },
  {
    id: 'crash',
    severity: 'critical',
    anyLevel: true,
    patterns: [
      /This crash report has been saved to|Preparing crash report|---- Minecraft Crash Report ----|Exception in server tick loop|Encountered an unexpected exception/,
      /Segmentation fault|SIGSEGV|core dumped|^panic: |thread '[^']*' panicked at|^fatal error: |FATAL ERROR: /,
    ],
  },
  {
    id: 'mixin',
    severity: 'problem',
    by: 'mod',
    patterns: [/MixinApplyError|Mixin apply (?:for mod (\S+) )?failed|InvalidInjectionException|MixinTransformerError/],
    values: (match) => ({ mod: match[1] ?? '' }),
  },
  {
    id: 'missingMods',
    severity: 'problem',
    by: 'mod',
    patterns: [/Missing or unsupported mandatory dependencies|Mod ([\w-]+) requires ([\w-]+)|requires mod ([\w-]+)/],
    values: (match) => ({ mod: match[1] ?? '', dependency: match[2] ?? match[3] ?? '' }),
  },
  {
    id: 'duplicateMods',
    severity: 'problem',
    patterns: [/Found duplicate mods|DuplicateModsFoundException|Duplicate mods? found/i],
  },
  {
    id: 'movedTooQuickly',
    severity: 'notice',
    levels: ['warn'],
    patterns: [/moved (?:too quickly|wrongly)!/],
  },
  {
    id: 'authentication',
    severity: 'problem',
    patterns: [/Failed to verify username|Invalid session|Authentication servers are down|authserver/i],
  },
  {
    id: 'versionMismatch',
    severity: 'notice',
    patterns: [/Outdated (?:client|server)!|Incompatible client|unsupported protocol version/i],
  },
  {
    id: 'databaseLogin',
    severity: 'problem',
    by: 'user',
    patterns: [/Access denied for user '([^']+)'|password authentication failed for user "([^"]+)"/],
    values: (match) => ({ user: match[1] ?? match[2] }),
  },
  {
    id: 'database',
    severity: 'problem',
    patterns: [
      /Communications link failure|MySQL server has gone away|Too many connections|Unknown database '[^']+'|database "[^"]+" does not exist|Lost connection to MySQL server|Connection is not available, request timed out|Exception during pool initialization|SQLITE_(?:BUSY|LOCKED|CORRUPT|CANTOPEN)|database is locked|database disk image is malformed/i,
    ],
  },
  {
    id: 'brokenChunk',
    severity: 'problem',
    patterns: [
      /Couldn't load chunk|Failed to read chunk|Chunk file at .* is in the wrong location|corrupt(?:ed)? (?:chunk|region)/i,
    ],
  },
  { id: 'diskFull', severity: 'critical', patterns: [/No space left on device|ENOSPC|disk quota exceeded/i] },
  { id: 'tooManyFiles', severity: 'problem', patterns: [/Too many open files|EMFILE/] },
  {
    id: 'configError',
    severity: 'problem',
    by: 'file',
    patterns: [
      /(?:Could not|Cannot|Failed to|Unable to|Error) (?:load|pars(?:e|ing)|read(?:ing)?) (?:the )?(?:config(?:uration)?(?: file)?|settings) ['"]?([\w./\\-]+\.(?:ya?ml|json5?|toml|properties|cfg|conf|ini))?/i,
      /InvalidConfigurationException|YAMLException|ScannerException|ParserException|while (?:parsing|scanning) a (?:block|flow|simple key|quoted scalar|block mapping|block collection)|mapping values are not allowed|found character that cannot start any token/,
      /JsonSyntaxException|MalformedJsonException|JSONDecodeError|Unexpected token .{1,12} in JSON|is not valid JSON|Unexpected end of JSON input|TOMLDecodeError|TomlDecodeError|toml: line \d+/,
    ],
    values: (match, pattern) => ({ file: pattern === 0 && match[1] ? leaf(match[1]) : 'A config file' }),
  },
  {
    id: 'missingResource',
    severity: 'problem',
    by: 'resource',
    patterns: [
      /Couldn't (?:find|start|load) resource ([\w-]+)|Failed to (?:start|load) resource ([\w-]+)|Could not find dependency ([\w-]+) for resource|Resource ([\w-]+) (?:is not|isn't|was not) (?:found|installed|started)|No such export \S+ in resource ([\w-]+)/i,
    ],
    values: (match) => ({ resource: match[1] ?? match[2] ?? match[3] ?? match[4] ?? match[5] }),
  },
  {
    id: 'scriptError',
    severity: 'problem',
    by: 'resource',
    patterns: [
      /SCRIPT ERROR: @([\w-]+)\/([^\s:]+):(\d+): (.+)/,
      /Error (?:loading|running|parsing) script (\S+) in resource ([\w-]+)/,
    ],
    values: (match, pattern) =>
      pattern === 0
        ? { resource: match[1], where: `${match[2]} line ${match[3]}` }
        : { resource: match[2], where: match[1] },
  },
  {
    id: 'missingModule',
    severity: 'problem',
    by: 'module',
    patterns: [
      /ModuleNotFoundError: No module named '([^']+)'|Cannot find module '([^']+)'|ClassNotFoundException: (\S+)/,
    ],
    values: (match) => ({ module: match[1] ?? match[2] ?? match[3] }),
  },
  {
    id: 'missingFile',
    severity: 'problem',
    by: 'file',
    patterns: [
      /ENOENT: no such file or directory, \w+ '([^']+)'|(?:FileNotFoundException|NoSuchFileException): ([^\s(]+)|No such file or directory: '([^']+)'/,
    ],
    values: (match) => ({ file: leaf(match[1] ?? match[2] ?? match[3]) }),
  },
  {
    id: 'permissionDenied',
    severity: 'problem',
    patterns: [/Permission denied|EACCES|EPERM\b|AccessDeniedException|Operation not permitted/],
  },
  {
    id: 'certificate',
    severity: 'problem',
    patterns: [
      /certificate has expired|self[- ]signed certificate|PKIX path building failed|SSLHandshakeException|CERT_HAS_EXPIRED|unable to verify the first certificate|certificate verify failed/i,
    ],
  },
  {
    id: 'hostNotFound',
    severity: 'problem',
    by: 'host',
    patterns: [
      /(?:ENOTFOUND|EAI_AGAIN) ([\w.-]+)|UnknownHostException: ([\w.-]+)|Could not resolve host: ([\w.-]+)/,
      /ENOTFOUND|EAI_AGAIN|UnknownHostException|Name or service not known|Temporary failure in name resolution|Could not resolve host/,
    ],
    values: (match, pattern) => ({ host: pattern === 0 ? (match[1] ?? match[2] ?? match[3]) : 'an address' }),
  },
  {
    id: 'invalidToken',
    severity: 'critical',
    patterns: [
      /An invalid token was provided|TOKEN_INVALID|Improper token has been passed|LoginFailure|invalid (?:bot |auth(?:entication)? |api |access )?token|401:? Unauthorized/i,
    ],
  },
  {
    id: 'rateLimited',
    severity: 'warning',
    patterns: [
      /You are being rate limited|rate[- ]limit(?:ed)? (?:hit|exceeded|reached)|429:? Too Many Requests|Too Many Requests/i,
    ],
  },
  { id: 'connectionRefused', severity: 'problem', patterns: [/Connection refused|ECONNREFUSED|ConnectException/] },
  {
    id: 'timeout',
    severity: 'warning',
    patterns: [/ETIMEDOUT|Read timed out|Connection timed out|connect timed out|SocketTimeoutException|TimeoutError\b/],
  },
  {
    id: 'download',
    severity: 'problem',
    patterns: [
      /Error! App '\d+' state is 0x\w+ after update job|ERROR! Failed to install app|Disk write failure|ERROR! Timed out waiting for AppInfo/i,
    ],
  },
  {
    id: 'serverErrors',
    severity: 'problem',
    levels: ['error', 'fatal'],
    patterns: [/^(?:GET|POST|PUT|PATCH|DELETE|HEAD) \S+ (?:HTTP\/[\d.]+ )?5\d\d\b/],
  },
  {
    id: 'scanners',
    severity: 'notice',
    levels: ['warn'],
    patterns: [/^(?:GET|POST|HEAD) \/(?:wp-login\.php|wp-admin|xmlrpc\.php|\.env|phpmyadmin|\.git)\b/i],
  },
  {
    id: 'offlineMode',
    severity: 'notice',
    anyLevel: true,
    patterns: [/SERVER IS RUNNING IN OFFLINE\/INSECURE MODE/],
  },
  {
    id: 'outdated',
    severity: 'notice',
    anyLevel: true,
    patterns: [
      /This build is (?:\d+ )?(?:version\(s\)|builds?) out of date|You are (?:running|\d+ version\(s\)) (?:an? )?(?:outdated|old|behind)|\*\*\* Error, this build is outdated|is out of date\. Please update/i,
    ],
  },
  {
    id: 'pluginStartup',
    severity: 'problem',
    by: 'plugin',
    patterns: [/Error occurred while (?:enabling|loading) (\S+?)(?: v([\w.+-]+))? \(Is it up to date\?\)/],
    values: (match) => ({ plugin: match[1] }),
  },
  {
    id: 'unhandled',
    severity: 'problem',
    patterns: [/UnhandledPromiseRejection|Unhandled(?: promise)? rejection|uncaughtException|Uncaught exception/i],
  },
];

const gate = (rules: Rule[]) =>
  new RegExp(rules.flatMap((rule) => rule.patterns.map((pattern) => `(?:${pattern.source})`)).join('|'), 'is');

const ANY_GATE = gate(RULES);
const QUIET_GATE = gate(RULES.filter((rule) => rule.anyLevel));

const CODE_BUG =
  /\b(TypeError|ReferenceError|RangeError|IndexError|KeyError|AttributeError|ValueError|ZeroDivisionError|NullPointerException|NullReferenceException|IllegalStateException|IllegalArgumentException|ArrayIndexOutOfBoundsException|IndexOutOfBoundsException|ClassCastException|ConcurrentModificationException|StackOverflowError)\b|attempt to (?:index|call|compare|perform arithmetic on|concatenate) /;

const textOf = (entry: LogEntry) =>
  entry.detail.length
    ? [stripStyles(entry.message), ...entry.detail.slice(0, 40).map(stripStyles)].join('\n')
    : stripStyles(entry.message);

const matchRules = (text: string, entry: LogEntry, loud: boolean): Hint | null => {
  for (const rule of RULES) {
    if (!loud && !rule.anyLevel) {
      continue;
    }
    if (rule.levels && !rule.levels.includes(entry.level)) {
      continue;
    }

    for (let index = 0; index < rule.patterns.length; index++) {
      const match = rule.patterns[index].exec(text);
      if (!match) {
        continue;
      }

      const values = rule.values ? rule.values(match, index, text) : {};
      if (values) {
        return { id: rule.id, severity: rule.severity, subject: (rule.by && values[rule.by]) || '', values };
      }
    }
  }

  return null;
};

export function hintFor(entry: LogEntry): Hint | null {
  const loud = entry.level === 'fatal' || entry.level === 'error' || entry.level === 'warn';
  const text = textOf(entry);
  if ((loud ? ANY_GATE : QUIET_GATE).test(text)) {
    const hint = matchRules(text, entry, loud);
    const blamed = hint?.id === 'crash' ? entry.trace?.culprit : undefined;
    if (hint && blamed) {
      return { ...hint, id: 'crashFrom', subject: blamed.name, values: { plugin: blamed.name } };
    }
    if (hint) {
      return hint;
    }
  }
  if (!loud) {
    return null;
  }

  const culprit = entry.trace?.culprit;
  const root = entry.trace ? entry.trace.blocks[entry.trace.rootIndex] : undefined;
  if (culprit && root && (culprit.reason === 'message' || culprit.reason === 'jar' || culprit.reason === 'mixin')) {
    return {
      id: 'pluginBug',
      severity: 'problem',
      subject: culprit.name,
      values: {
        plugin: culprit.version ? `${culprit.name} ${culprit.version}` : culprit.name,
        type: root.type.split('.').pop() ?? root.type,
      },
    };
  }

  const bug = CODE_BUG.exec(text);
  if (bug) {
    const type = bug[1] ?? 'Lua error';
    return { id: 'codeBug', severity: 'problem', subject: type, values: { type } };
  }

  return null;
}

export interface Finding {
  key: string;
  hint: Hint;
  entries: number[];
}

const SEVERITY_ORDER: Record<Severity, number> = { critical: 0, problem: 1, warning: 2, notice: 3 };

const remembered = new WeakMap<LogEntry, { size: number; hint: Hint | null }>();

export function hintOf(entry: LogEntry): Hint | null {
  const size = entry.message.length + entry.detail.length;
  const known = remembered.get(entry);
  if (known && known.size === size) {
    return known.hint;
  }

  const hint = hintFor(entry);
  remembered.set(entry, { size, hint });

  return hint;
}

export function diagnose(entries: LogEntry[]): Finding[] {
  const findings = new Map<string, Finding>();
  for (const entry of entries) {
    const hint = hintOf(entry);
    if (!hint) {
      continue;
    }

    const key = `${hint.id}|${hint.subject}`;
    const finding = findings.get(key);
    if (finding) {
      finding.entries.push(entry.id);
    } else {
      findings.set(key, { key, hint, entries: [entry.id] });
    }
  }

  const memoryConfirmed = [...findings.values()].some((finding) => finding.hint.id === 'killed');
  return [...findings.values()]
    .filter((finding) => !(memoryConfirmed && finding.hint.id === 'exitKilled'))
    .sort(
      (a, b) =>
        SEVERITY_ORDER[a.hint.severity] - SEVERITY_ORDER[b.hint.severity] ||
        b.entries.length - a.entries.length ||
        a.entries[0] - b.entries[0],
    );
}
