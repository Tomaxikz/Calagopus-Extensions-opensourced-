export type TraceLanguage = 'java' | 'python' | 'javascript' | 'rust' | 'go' | 'dotnet' | 'lua';

export type FrameKind = 'app' | 'library' | 'runtime';

export interface TraceFrame {
  raw: string;
  method: string;
  file?: string;
  line?: number;
  origin?: string;
  mixin?: string;
  kind: FrameKind;
  group: string;
}

export interface TraceBlock {
  type: string;
  message: string;
  relation: 'thrown' | 'caused' | 'suppressed' | 'during';
  frames: TraceFrame[];
  omitted: number;
}

export interface TraceCulprit {
  name: string;
  version?: string;
  reason: 'message' | 'jar' | 'mixin' | 'package' | 'file';
  frame?: TraceFrame;
}

export interface TraceInfo {
  language: TraceLanguage;
  context: string[];
  blocks: TraceBlock[];
  rootIndex: number;
  culprit?: TraceCulprit;
  signature: string;
}

interface GroupRule {
  prefix: string;
  group: string;
  kind: FrameKind;
}

const JAVA_GROUPS: GroupRule[] = [
  ...['java.', 'javax.', 'jdk.', 'sun.', 'com.sun.'].map((prefix) => ({
    prefix,
    group: 'Java',
    kind: 'runtime' as const,
  })),
  ...['kotlin.', 'kotlinx.'].map((prefix) => ({ prefix, group: 'Kotlin', kind: 'runtime' as const })),
  { prefix: 'scala.', group: 'Scala', kind: 'runtime' },
  { prefix: 'groovy.', group: 'Groovy', kind: 'runtime' },
  ...['net.minecraft.', 'com.mojang.'].map((prefix) => ({ prefix, group: 'Minecraft', kind: 'library' as const })),
  ...[
    'org.bukkit.',
    'org.spigotmc.',
    'io.papermc.',
    'com.destroystokyo.paper.',
    'co.aikar.',
    'ca.spottedleaf.',
    'org.purpurmc.',
    'gg.pufferfish.',
    'dev.folia.',
    'net.md_5.',
  ].map((prefix) => ({ prefix, group: 'Paper', kind: 'library' as const })),
  ...['com.velocitypowered.'].map((prefix) => ({ prefix, group: 'Velocity', kind: 'library' as const })),
  ...['net.minecraftforge.', 'net.neoforged.', 'cpw.mods.', 'net.neoforge.'].map((prefix) => ({
    prefix,
    group: 'Forge',
    kind: 'library' as const,
  })),
  { prefix: 'net.fabricmc.', group: 'Fabric', kind: 'library' },
  { prefix: 'org.quiltmc.', group: 'Quilt', kind: 'library' },
  { prefix: 'org.spongepowered.', group: 'Mixin', kind: 'library' },
  { prefix: 'io.netty.', group: 'Netty', kind: 'library' },
  ...[
    'org.apache.',
    'com.google.',
    'org.slf4j.',
    'org.yaml.',
    'org.jline.',
    'com.zaxxer.',
    'org.sqlite.',
    'com.mysql.',
  ].map((prefix) => ({ prefix, group: 'Libraries', kind: 'library' as const })),
  ...['it.unimi.', 'org.joml.', 'org.lwjgl.', 'oshi.', 'org.objectweb.'].map((prefix) => ({
    prefix,
    group: 'Libraries',
    kind: 'library' as const,
  })),
];

const SERVER_JARS =
  /^(?:\?|server|paper|purpur|spigot|craftbukkit|bukkit|folia|pufferfish|velocity|waterfall|bungeecord|minecraft|forge|neoforge|fabric|fabric-loader|quilt|mohist|arclight|java\.base|jdk\.|patched_server|universal|bootstrap|launcher|guava|netty|gson|log4j|datafixerupper|brigadier)[\w.+-]*(?:\.jar)?$/i;

function classifyJava(method: string, jar?: string): { kind: FrameKind; group: string } {
  for (const rule of JAVA_GROUPS) {
    if (method.startsWith(rule.prefix)) {
      return { kind: rule.kind, group: rule.group };
    }
  }

  if (jar && SERVER_JARS.test(jar)) {
    return { kind: 'library', group: jarName(jar).name };
  }

  return { kind: 'app', group: packageOf(method) };
}

function packageOf(method: string) {
  const parts = method.split('.');
  const pkg = parts.slice(0, Math.max(1, parts.length - 2));
  return pkg.slice(0, 3).join('.') || method;
}

export function jarName(jar: string): { name: string; version?: string } {
  const file = jar.split(/[\\/]/).pop()?.replace(/:.*$/, '') ?? jar;
  const match = /^(.*?)[-_ ]v?(\d[\w.+-]*?)(?:-all|-shaded|-SNAPSHOT)?\.jar$/i.exec(file);
  if (match) {
    return { name: match[1], version: match[2] };
  }

  return { name: file.replace(/\.jar$/i, '') };
}

const JAVA_FRAME =
  /^\s*at\s+(?:(?:[\w.$-]+\/)*?(?:[\w.$-]+@[\w.$-]+\/|[\w.$-]+\/\/))?((?:[\w$<>-]+[./])*[\w$<>-]+)\(([^)]*)\)(?:\s*~?\[([^\]]*)\])?(?:\s*\{([^}]*)\})?/;

const JAVA_HEADER =
  /^(?:Exception in thread "([^"]*)"\s+)?(Caused by:\s*|Suppressed:\s*)?((?:[a-zA-Z_$][\w$]*\.)+[A-Za-z_$][\w$]*(?:\$[\w$]+)*)(?::\s?(.*))?$/;

const JAVA_LOCATION = /^([\w$.-]+\.(?:java|kt|scala|groovy|clj)|SourceFile|Unknown Source|Native Method)(?::(\d+))?$/;

function parseJava(lines: string[]): { blocks: TraceBlock[]; context: string[] } | null {
  const blocks: TraceBlock[] = [];
  const context: string[] = [];
  let current: TraceBlock | null = null;
  const looksThrowable = (type: string, prefixed: boolean, next?: string) =>
    prefixed ||
    /(?:Exception|Error|Throwable|Failure|Exit|Interrupt|Violation)(?:\$\w+)?$/.test(type) ||
    (!!next && JAVA_FRAME.test(next));
  lines.forEach((line, index) => {
    const trimmed = line.trim();
    if (!trimmed) {
      return;
    }

    const frame = JAVA_FRAME.exec(line);
    if (frame) {
      const [, qualified, location, jar, mixin] = frame;
      const method = qualified.slice(qualified.lastIndexOf('/') + 1);
      const where = JAVA_LOCATION.exec(location.trim());
      const { kind, group } = classifyJava(method, jar);
      if (!current) {
        current = { type: '', message: '', relation: 'thrown', frames: [], omitted: 0 };
        blocks.push(current);
      }

      current.frames.push({
        raw: trimmed,
        method,
        file: where?.[1] && !/Unknown Source|Native Method/.test(where[1]) ? where[1] : undefined,
        line: where?.[2] ? Number(where[2]) : undefined,
        origin: jar || undefined,
        mixin: mixinOrigin(mixin),
        kind,
        group,
      });
      return;
    }

    const more = /^\.\.\. (\d+) (?:more|common frames omitted)/.exec(trimmed);
    if (more && current) {
      current.omitted = Number(more[1]);
      return;
    }

    const header = JAVA_HEADER.exec(trimmed);
    if (header && looksThrowable(header[3], !!header[2], lines[index + 1])) {
      current = {
        type: header[3],
        message: header[4] ?? '',
        relation: header[2]?.startsWith('Caused')
          ? 'caused'
          : header[2]?.startsWith('Suppressed')
            ? 'suppressed'
            : 'thrown',
        frames: [],
        omitted: 0,
      };
      blocks.push(current);
      return;
    }
    if (current && !current.frames.length) {
      current.message = current.message ? `${current.message}\n${trimmed}` : trimmed;
      return;
    }

    if (!blocks.length) {
      context.push(line);
    }
  });

  return blocks.some((block) => block.frames.length) ? { blocks, context } : null;
}

function mixinOrigin(mixin: string | undefined) {
  if (!mixin) {
    return undefined;
  }

  const config = /pl:mixin:APP:([\w.-]+?)\.mixins?\.json/.exec(mixin) ?? /([\w-]+)\.mixins?\.json/.exec(mixin);
  return config?.[1];
}

const PYTHON_FRAME = /^\s*File "([^"]+)", line (\d+)(?:, in (.+))?$/;

function classifyPath(file: string): { kind: FrameKind; group: string } {
  const path = file.replace(/\\/g, '/');
  if (/site-packages\/|dist-packages\//.test(path)) {
    const pkg = /(?:site|dist)-packages\/([^/]+)/.exec(path)?.[1];
    return { kind: 'library', group: pkg ?? 'Packages' };
  }
  if (/^<frozen |\/lib\/python\d|\/usr\/lib\/|\/Lib\/|^<string>|importlib/.test(path)) {
    return { kind: 'runtime', group: 'Python' };
  }
  if (/node_modules\//.test(path)) {
    const pkg = /node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(path)?.[1];
    return { kind: 'library', group: pkg ?? 'node_modules' };
  }
  if (/^node:|^internal\/|\(node:/.test(path)) {
    return { kind: 'runtime', group: 'Node.js' };
  }

  return { kind: 'app', group: path.split('/').slice(-2, -1)[0] || path };
}

function parsePython(lines: string[]): { blocks: TraceBlock[]; context: string[] } | null {
  const blocks: TraceBlock[] = [];
  const context: string[] = [];
  let current: TraceBlock | null = null;
  let relation: TraceBlock['relation'] = 'thrown';
  let inTrace = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('Traceback (most recent call last):')) {
      current = { type: '', message: '', relation, frames: [], omitted: 0 };
      blocks.push(current);
      inTrace = true;
      continue;
    }
    if (trimmed.startsWith('During handling of the above exception')) {
      relation = 'during';
      continue;
    }
    if (trimmed.startsWith('The above exception was the direct cause')) {
      relation = 'caused';
      continue;
    }

    const frame = PYTHON_FRAME.exec(line);
    if (frame && current) {
      const { kind, group } = classifyPath(frame[1]);
      current.frames.push({
        raw: trimmed,
        method: frame[3] ?? '<module>',
        file: frame[1],
        line: Number(frame[2]),
        kind,
        group,
      });
      continue;
    }
    if (current && inTrace && /^\s/.test(line)) {
      continue;
    }

    const ending =
      /^([A-Za-z_][\w.]*(?:Error|Exception|Warning|Exit|Interrupt|Iteration)|[A-Za-z_][\w.]*):(?:\s(.*))?$|^([A-Za-z_][\w.]*(?:Error|Exception))$/.exec(
        trimmed,
      );
    if (current && inTrace && ending) {
      current.type = ending[1] ?? ending[3];
      current.message = ending[2] ?? '';
      inTrace = false;
      continue;
    }

    if (!blocks.length) {
      context.push(line);
    } else if (current && !inTrace && current.type) {
      current.message = `${current.message}\n${trimmed}`;
    }
  }
  if (!blocks.some((block) => block.frames.length)) {
    return null;
  }

  for (const block of blocks) block.frames.reverse();

  return { blocks, context };
}

const JS_FRAME = /^\s*at\s+(?:(?:async\s+)?(.+?)\s+\((.+?)(?::(\d+):(\d+))?\)|(.+?):(\d+):(\d+))$/;

function parseJavaScript(lines: string[]): { blocks: TraceBlock[]; context: string[] } | null {
  const blocks: TraceBlock[] = [];
  const context: string[] = [];
  let current: TraceBlock | null = null;
  let pending: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    const frame = JS_FRAME.exec(line);
    if (frame) {
      if (!current) {
        const header = pending.length ? pending[pending.length - 1] : '';
        const parsed = /^(?:Uncaught\s+)?([\w$.]*(?:Error|Exception)|\w+):\s?(.*)$/.exec(header);
        context.push(...pending.slice(0, parsed ? -1 : undefined));
        current = {
          type: parsed?.[1] ?? 'Error',
          message: parsed?.[2] ?? header,
          relation: 'thrown',
          frames: [],
          omitted: 0,
        };
        blocks.push(current);
        pending = [];
      }

      const file = frame[2] ?? frame[5];
      const { kind, group } = classifyPath(file);
      current.frames.push({
        raw: trimmed,
        method: frame[1] ?? '<anonymous>',
        file,
        line: Number(frame[3] ?? frame[6]) || undefined,
        kind,
        group,
      });
      continue;
    }

    const cause = /^\s*\[cause\]:\s*(.*)$|^\s*Caused by:\s*(.*)$/.exec(line);
    if (cause && current) {
      const parsed = /^([\w$.]*(?:Error|Exception)|\w+):\s?(.*)$/.exec(cause[1] ?? cause[2] ?? '');
      current = {
        type: parsed?.[1] ?? 'Error',
        message: parsed?.[2] ?? '',
        relation: 'caused',
        frames: [],
        omitted: 0,
      };
      blocks.push(current);
      continue;
    }

    if (!current) {
      pending.push(trimmed);
    }
  }

  context.push(...pending);

  return blocks.some((block) => block.frames.length) ? { blocks, context } : null;
}

function classifyRust(method: string, file?: string): { kind: FrameKind; group: string } {
  if (
    /^(?:std|core|alloc|__rust|rust_begin_unwind|rust_panic|<unknown>|_start|__libc|start_thread|clone)/.test(method)
  ) {
    return { kind: 'runtime', group: 'Rust std' };
  }
  if (file && /\/rustc\/|\.cargo\/registry|\.cargo\/git/.test(file)) {
    const crate = /registry\/src\/[^/]+\/([\w-]+?)-\d/.exec(file)?.[1];
    return { kind: crate ? 'library' : 'runtime', group: crate ?? 'Rust std' };
  }
  if (/^(?:tokio|futures|hyper|axum|tower|serde|actix|async_std)(?:::|_)/.test(method)) {
    return { kind: 'library', group: method.split('::')[0] };
  }

  return { kind: 'app', group: method.split('::')[0] };
}

function parseRust(lines: string[]): { blocks: TraceBlock[]; context: string[] } | null {
  const context: string[] = [];
  let block: TraceBlock | null = null;
  let last: TraceFrame | null = null;
  let messageNext = false;
  for (const line of lines) {
    const trimmed = line.trim();
    const panic = /thread '([^']*)' panicked at (?:'(.*)', )?([^\s:]+:\d+:\d+):?$/.exec(trimmed);
    if (panic) {
      block = { type: 'panic', message: panic[2] ?? '', relation: 'thrown', frames: [], omitted: 0 };
      messageNext = !panic[2];
      continue;
    }
    if (!block) {
      context.push(line);
      continue;
    }
    if (messageNext && trimmed && !/^stack backtrace:|^note:/.test(trimmed)) {
      block.message = block.message ? `${block.message}\n${trimmed}` : trimmed;
      continue;
    }

    messageNext = false;
    const frame = /^\s*\d+:\s+(?:0x[0-9a-f]+ - )?(.+)$/.exec(line);
    if (frame) {
      const method = frame[1].replace(/::h[0-9a-f]{16}$/, '');
      const { kind, group } = classifyRust(method);
      last = { raw: trimmed, method, kind, group };
      block.frames.push(last);
      continue;
    }

    const at = /^\s*at\s+(.+?):(\d+)(?::\d+)?$/.exec(line);
    if (at && last) {
      last.file = at[1];
      last.line = Number(at[2]);
      Object.assign(last, classifyRust(last.method, at[1]));
    }
  }
  if (!block) {
    return null;
  }

  const firstApp = block.frames.findIndex((frame) => frame.kind === 'app');
  if (firstApp > 0) {
    block.frames = block.frames.slice(firstApp - 1);
  }

  return { blocks: [block], context };
}

function parseGo(lines: string[]): { blocks: TraceBlock[]; context: string[] } | null {
  const context: string[] = [];
  let block: TraceBlock | null = null;
  let last: TraceFrame | null = null;
  for (const line of lines) {
    const trimmed = line.trim();
    const panic = /^panic: (.*)$|^fatal error: (.*)$/.exec(trimmed);
    if (panic && !block) {
      block = {
        type: panic[1] !== undefined ? 'panic' : 'fatal error',
        message: panic[1] ?? panic[2],
        relation: 'thrown',
        frames: [],
        omitted: 0,
      };
      continue;
    }
    if (!block) {
      context.push(line);
      continue;
    }
    if (/^goroutine \d+ \[/.test(trimmed)) {
      continue;
    }

    const location = /^\s+(.+\.go):(\d+)(?: \+0x[0-9a-f]+)?$/.exec(line);
    if (location && last) {
      last.file = location[1];
      last.line = Number(location[2]);
      continue;
    }

    const call = /^([\w./-]+(?:\.\(?\*?[\w]+\)?)?\.[\w.]+)\(.*\)$/.exec(trimmed);
    if (!call) {
      continue;
    }

    const method = call[1];
    const packagePath = method.split('/')[0];
    const firstSegment = packagePath.split('.')[0];
    let kind: FrameKind = 'app';
    let group = firstSegment;
    if (method.startsWith('runtime.')) {
      kind = 'runtime';
      group = 'Go runtime';
    } else if (!packagePath.includes('.') && firstSegment !== 'main') {
      kind = 'library';
      group = 'Go std';
    }

    last = { raw: trimmed, method, kind, group };
    block.frames.push(last);
  }

  return block?.frames.length ? { blocks: [block], context } : null;
}

const DOTNET_FRAME =
  /^\s*at\s+([\w.`<>+$|[\],]+?)\s*\(([^)]*)\)(?:\s*\[0x[0-9a-f]+\])?(?:\s+in\s+(.+?)(?::line (\d+)|:(\d+))?)?\s*$/;

function parseDotnet(lines: string[]): { blocks: TraceBlock[]; context: string[] } | null {
  const context: string[] = [];
  const blocks: TraceBlock[] = [];
  let current: TraceBlock | null = null;
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^--- End of (?:inner exception )?stack trace/.test(trimmed)) {
      continue;
    }

    const frame = DOTNET_FRAME.exec(line);
    if (frame && current) {
      const method = frame[1];
      const library = /^(?:System|Microsoft|Mono|UnityEngine|Unity\.|mscorlib|Newtonsoft|Steamworks)\b/.test(method);
      current.frames.push({
        raw: trimmed,
        method,
        file: frame[3] && !frame[3].startsWith('<') ? frame[3] : undefined,
        line: Number(frame[4] ?? frame[5]) || undefined,
        kind: library ? (method.startsWith('System') || method.startsWith('Mono') ? 'runtime' : 'library') : 'app',
        group: library ? method.split('.')[0] : method.split('.').slice(0, 2).join('.'),
      });
      continue;
    }

    const header =
      /^(?:Unhandled [Ee]xception[.:]?\s*)?([\w.`]+(?:Exception|Error))(?::\s?(.*?))?(?:\s+--->\s+(.*))?$/.exec(
        trimmed,
      );
    if (header) {
      current = { type: header[1], message: header[2] ?? '', relation: 'thrown', frames: [], omitted: 0 };
      blocks.push(current);
      let inner = header[3];
      while (inner) {
        const parsed = /^([\w.`]+(?:Exception|Error))(?::\s?(.*?))?(?:\s+--->\s+(.*))?$/.exec(inner);
        if (!parsed) {
          break;
        }

        current = { type: parsed[1], message: parsed[2] ?? '', relation: 'caused', frames: [], omitted: 0 };
        blocks.push(current);
        inner = parsed[3];
      }
      continue;
    }

    const innerLine = /^--->\s+([\w.`]+(?:Exception|Error))(?::\s?(.*))?$/.exec(trimmed);
    if (innerLine) {
      current = { type: innerLine[1], message: innerLine[2] ?? '', relation: 'caused', frames: [], omitted: 0 };
      blocks.push(current);
      continue;
    }

    if (!blocks.length) {
      context.push(line);
    }
  }
  if (!blocks.some((block) => block.frames.length)) {
    return null;
  }

  return { blocks, context };
}

function parseLua(lines: string[]): { blocks: TraceBlock[]; context: string[] } | null {
  const context: string[] = [];
  let block: TraceBlock | null = null;
  for (const line of lines) {
    const trimmed = line.trim();
    const error = /^(?:\[ERROR\]\s*)?(\S+\.lua):(\d+): (.*)$/.exec(trimmed);
    if (error && !block) {
      block = { type: 'Lua error', message: error[3], relation: 'thrown', frames: [], omitted: 0 };
      continue;
    }

    const frame = /^\d+\.\s+(\S+)\s+-\s+(\S+?)(?::(\d+))?$/.exec(trimmed);
    if (frame && block) {
      const library = /^(?:lua\/includes|gamemodes\/base|\[C\])/.test(frame[2]);
      block.frames.push({
        raw: trimmed,
        method: frame[1],
        file: frame[2],
        line: Number(frame[3]) || undefined,
        kind: library ? 'library' : 'app',
        group: library ? "Garry's Mod" : (/^addons\/([^/]+)/.exec(frame[2])?.[1] ?? frame[2].split('/')[0]),
      });
      continue;
    }

    if (!block) {
      context.push(line);
    }
  }

  return block?.frames.length ? { blocks: [block], context } : null;
}

const CONTEXT_CULPRITS: RegExp[] = [
  /Could not pass event \w+ to (\S+?)(?: v([\w.+-]+))?$/,
  /Error occurred while (?:enabling|disabling|loading) (\S+?)(?: v([\w.+-]+))?(?: \(|$)/,
  /(?:Plugin|Task) (\S+?) v?([\d][\w.+-]*)? (?:generated an exception|has failed)/,
  /Exception (?:in|while) .*?(?:plugin|for) (\S+?) v([\w.+-]+)/,
  /Could not load '(?:plugins\/)?([^']+?)\.jar'/,
  /(?:Mod|mod) ['"]?([\w-]+)['"]? (?:\(.*?\) )?(?:has failed|failed to load|encountered an error)/,
  /Failed to (?:create|load) mod instance\. ModID: ([\w-]+)/,
  /from mod ([\w-]+) failed injection check/,
];

function findCulprit(context: string[], blocks: TraceBlock[], root: TraceBlock): TraceCulprit | undefined {
  for (const line of [...context, ...blocks.map((block) => block.message)]) {
    for (const pattern of CONTEXT_CULPRITS) {
      const match = pattern.exec(line.trim());
      if (match) {
        return { name: match[1], version: match[2], reason: 'message' };
      }
    }
  }

  const ordered = [root, ...blocks.filter((block) => block !== root)];
  for (const block of ordered) {
    const frame = block.frames.find((candidate) => candidate.kind === 'app');
    if (!frame) {
      continue;
    }
    if (frame.mixin) {
      return { name: frame.mixin, reason: 'mixin', frame };
    }
    if (frame.origin && /\.jar/i.test(frame.origin)) {
      return { ...jarName(frame.origin), reason: 'jar', frame };
    }
    if (frame.file && !/\.(?:java|kt|scala|groovy)$/.test(frame.file)) {
      if (frame.file.startsWith('addons/')) {
        return { name: frame.group, reason: 'file', frame };
      }

      return { name: frame.file.replace(/\\/g, '/').split('/').slice(-2).join('/'), reason: 'file', frame };
    }

    return { name: frame.group, reason: 'package', frame };
  }

  for (const block of ordered) {
    const mixin = block.frames.find((candidate) => candidate.mixin);
    if (mixin?.mixin) {
      return { name: mixin.mixin, reason: 'mixin', frame: mixin };
    }
  }

  return undefined;
}

const PARSERS: [TraceLanguage, RegExp, (lines: string[]) => { blocks: TraceBlock[]; context: string[] } | null][] = [
  ['python', /Traceback \(most recent call last\):/, parsePython],
  ['rust', /thread '[^']*' panicked at /, parseRust],
  ['go', /^goroutine \d+ \[/m, parseGo],
  ['lua', /\.lua:\d+: |^\s*\d+\.\s+\S+\s+-\s+\S+\.lua/m, parseLua],
  [
    'java',
    /^\s*at\s+\S+\((?:[\w$-]+\.(?:java|kt|scala|groovy)(?::\d+)?|Native Method|Unknown Source|SourceFile(?::\d+)?)\)/m,
    parseJava,
  ],
  [
    'dotnet',
    /^\s*at\s+[\w.`<>+]+\s*\([^)]*\)(?:\s*\[0x[0-9a-f]+\])?\s+in\s|^\s*at\s+[\w.`<>+]+\s?\(\)\s*$|--->/m,
    parseDotnet,
  ],
  ['javascript', /^\s*at\s+(?:.+\s+\()?(?:[^()\s]+):\d+:\d+\)?$/m, parseJavaScript],
];

export function analyzeTrace(lines: string[]): TraceInfo | null {
  if (lines.length < 2) {
    return null;
  }

  const text = lines.join('\n');
  for (const [language, test, parse] of PARSERS) {
    if (!test.test(text)) {
      continue;
    }

    const parsed = parse(lines);
    if (!parsed) {
      continue;
    }

    const { blocks, context } = parsed;
    const rootIndex =
      language === 'python'
        ? Math.max(
            0,
            blocks.findIndex((block) => block.frames.length),
          )
        : blocks.length - 1 - [...blocks].reverse().findIndex((block) => block.relation !== 'suppressed');
    const root = blocks[Math.min(Math.max(rootIndex, 0), blocks.length - 1)];
    const culprit = findCulprit(context, blocks, root);
    const anchor =
      root.frames.find((frame) => frame.kind === 'app') ??
      blocks.flatMap((block) => block.frames).find((frame) => frame.kind === 'app') ??
      root.frames[0];

    return {
      language,
      context,
      blocks,
      rootIndex: blocks.indexOf(root),
      culprit,
      signature: `${root.type || language}@${anchor?.method ?? ''}`,
    };
  }

  return null;
}

export type FrameRow =
  | { kind: 'frame'; frame: TraceFrame; index: number }
  | { kind: 'fold'; frames: TraceFrame[]; groups: string[]; start: number };

export function readableFrames(frames: TraceFrame[]): FrameRow[] {
  const keep = new Set<number>();
  if (frames.length) {
    keep.add(0);
  }
  frames.forEach((frame, index) => {
    if (frame.kind !== 'app') {
      return;
    }

    keep.add(index);
    if (index + 1 < frames.length && frames[index + 1].kind !== 'app') {
      keep.add(index + 1);
    }
  });
  if (!frames.some((frame) => frame.kind === 'app')) {
    for (let i = 0; i < Math.min(3, frames.length); i++) keep.add(i);
  }
  const rows: FrameRow[] = [];
  let fold: TraceFrame[] = [];
  let foldStart = 0;
  const flush = () => {
    if (!fold.length) {
      return;
    }

    if (fold.length === 1) {
      rows.push({ kind: 'frame', frame: fold[0], index: foldStart });
    } else {
      rows.push({
        kind: 'fold',
        frames: fold,
        groups: [...new Set(fold.map((frame) => frame.group))],
        start: foldStart,
      });
    }
    fold = [];
  };
  frames.forEach((frame, index) => {
    if (keep.has(index)) {
      flush();
      rows.push({ kind: 'frame', frame, index });
    } else {
      if (!fold.length) {
        foldStart = index;
      }
      fold.push(frame);
    }
  });
  flush();

  return rows;
}
