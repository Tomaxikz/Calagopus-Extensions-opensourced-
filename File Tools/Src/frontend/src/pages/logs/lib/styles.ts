export interface StyledRun {
  text: string;
  color?: string;
  background?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  dim?: boolean;
}

const ANSI_COLORS = [
  '#4d4d4d',
  '#e5534b',
  '#57ab5a',
  '#c69026',
  '#539bf5',
  '#b083f0',
  '#39c5cf',
  '#adbac7',
  '#768390',
  '#ff938a',
  '#6bc46d',
  '#daaa3f',
  '#6cb6ff',
  '#dcbdfb',
  '#56d4dd',
  '#cdd9e5',
];

const MINECRAFT_COLORS: Record<string, string> = {
  '0': '#4d4d4d',
  '1': '#3b5bdb',
  '2': '#2f9e44',
  '3': '#1098ad',
  '4': '#c92a2a',
  '5': '#9c36b5',
  '6': '#e8890c',
  '7': '#adb5bd',
  '8': '#868e96',
  '9': '#5c7cfa',
  a: '#51cf66',
  b: '#3bc9db',
  c: '#ff6b6b',
  d: '#f783ac',
  e: '#fcc419',
  f: '#dee2e6',
};

const CARET_COLORS: Record<string, string> = {
  '1': '#e5534b',
  '2': '#57ab5a',
  '3': '#c69026',
  '4': '#539bf5',
  '5': '#39c5cf',
  '6': '#b083f0',
  '8': '#c92a2a',
  '9': '#3b5bdb',
};

const CUBE = [0, 95, 135, 175, 215, 255];

function color256(index: number) {
  if (index < 16) {
    return ANSI_COLORS[index];
  }
  if (index < 232) {
    const value = index - 16;
    const r = CUBE[Math.floor(value / 36)];
    const g = CUBE[Math.floor(value / 6) % 6];
    const b = CUBE[value % 6];
    return `rgb(${r}, ${g}, ${b})`;
  }

  const gray = 8 + (index - 232) * 10;
  return `rgb(${gray}, ${gray}, ${gray})`;
}

// oxlint-disable-next-line no-control-regex -- ANSI color codes start with the escape character.
const ESCAPE = /\x1b\[([\d;]*)m|§x(?:§[0-9a-fA-F]){6}|§[0-9a-fk-orA-FK-OR]|\x1b\[[\d;?]*[A-Za-z]|\^\d(?![\d.])/g;

export const hasStyles = (text: string) => text.includes('\x1b[') || text.includes('§') || text.includes('^');

export const stripStyles = (text: string) => (hasStyles(text) ? text.replace(ESCAPE, '') : text);

export function stripWithMap(text: string) {
  if (!hasStyles(text)) {
    return { text, map: null };
  }

  const map: number[] = [];
  let out = '';
  let last = 0;
  for (const match of text.matchAll(ESCAPE)) {
    for (let i = last; i < (match.index ?? 0); i++) {
      map.push(i);
      out += text[i];
    }

    last = (match.index ?? 0) + match[0].length;
  }

  for (let i = last; i < text.length; i++) {
    map.push(i);
    out += text[i];
  }

  map.push(text.length);

  return { text: out, map };
}

function applySgr(state: Omit<StyledRun, 'text'>, codes: number[]) {
  for (let i = 0; i < codes.length; i++) {
    const code = codes[i];
    if (code === 0) {
      for (const key of Object.keys(state)) delete state[key as keyof typeof state];
    } else if (code === 1) {
      state.bold = true;
    } else if (code === 2) {
      state.dim = true;
    } else if (code === 3) {
      state.italic = true;
    } else if (code === 4) {
      state.underline = true;
    } else if (code === 9) {
      state.strike = true;
    } else if (code === 22) {
      state.bold = false;
      state.dim = false;
    } else if (code === 23) {
      state.italic = false;
    } else if (code === 24) {
      state.underline = false;
    } else if (code === 29) {
      state.strike = false;
    } else if (code >= 30 && code <= 37) {
      state.color = ANSI_COLORS[code - 30];
    } else if (code >= 90 && code <= 97) {
      state.color = ANSI_COLORS[code - 90 + 8];
    } else if (code === 39) {
      delete state.color;
    } else if (code >= 40 && code <= 47) {
      state.background = ANSI_COLORS[code - 40];
    } else if (code >= 100 && code <= 107) {
      state.background = ANSI_COLORS[code - 100 + 8];
    } else if (code === 49) {
      delete state.background;
    } else if ((code === 38 || code === 48) && codes[i + 1] === 5) {
      const value = color256(codes[i + 2] ?? 0);
      if (code === 38) {
        state.color = value;
      } else {
        state.background = value;
      }
      i += 2;
    } else if ((code === 38 || code === 48) && codes[i + 1] === 2) {
      const value = `rgb(${codes[i + 2] ?? 0}, ${codes[i + 3] ?? 0}, ${codes[i + 4] ?? 0})`;
      if (code === 38) {
        state.color = value;
      } else {
        state.background = value;
      }
      i += 4;
    }
  }
}

export function styleRuns(text: string): StyledRun[] {
  if (!hasStyles(text)) {
    return [{ text }];
  }

  const runs: StyledRun[] = [];
  const state: Omit<StyledRun, 'text'> = {};
  let last = 0;
  const push = (end: number) => {
    if (end > last) {
      runs.push({ ...state, text: text.slice(last, end) });
    }
  };
  for (const match of text.matchAll(ESCAPE)) {
    const index = match.index ?? 0;
    push(index);
    last = index + match[0].length;
    const token = match[0];
    if (token.startsWith('\x1b[') && token.endsWith('m')) {
      applySgr(
        state,
        (match[1] || '0')
          .split(';')
          .filter((part) => part !== '')
          .map(Number),
      );
    } else if (token.startsWith('^')) {
      for (const key of Object.keys(state)) delete state[key as keyof typeof state];
      if (token[1] in CARET_COLORS) {
        state.color = CARET_COLORS[token[1]];
      }
    } else if (token.startsWith('§x')) {
      state.color = `#${token.replace(/§x|§/g, '')}`;
    } else if (token.startsWith('§')) {
      const code = token[1].toLowerCase();
      if (code in MINECRAFT_COLORS) {
        for (const key of Object.keys(state)) delete state[key as keyof typeof state];
        state.color = MINECRAFT_COLORS[code];
      } else if (code === 'l') {
        state.bold = true;
      } else if (code === 'o') {
        state.italic = true;
      } else if (code === 'n') {
        state.underline = true;
      } else if (code === 'm') {
        state.strike = true;
      } else if (code === 'r') {
        for (const key of Object.keys(state)) delete state[key as keyof typeof state];
      }
    }
  }

  push(text.length);

  return runs.length ? runs : [{ text: '' }];
}
