import { dump, EVENT_ID, getScalarValue, load, parseEvents, SCALAR_STYLE } from 'js-yaml';
import { deepEqual, isRec } from './model.ts';

export function loadYaml(text: string): unknown {
  const doc = text.trim() === '' ? {} : load(text);
  if (!isRec(doc)) {
    throw new Error('A menu must be a YAML mapping. Open this file in the text editor.');
  }

  // The adapters copy aliases before editing them. Check the expanded tree before making those copies.
  if (text.includes('*')) {
    let remaining = Math.max(text.length, 1_000_000);
    const visit = (value: unknown, depth: number) => {
      if (--remaining < 0 || depth > 100) {
        throw new Error('This menu has too many nested or repeated values. Open it in the text editor.');
      }
      if (value && typeof value === 'object') {
        for (const child of Object.values(value)) {
          visit(child, depth + 1);
        }
      }
    };
    visit(doc, 0);
  }

  return doc;
}

export function dumpYaml(doc: unknown): string {
  return dump(doc, { lineWidth: -1, noRefs: true });
}

// Patch scalar tokens in place when the menu structure is unchanged. The parser supplies the source offsets.
function editScalars(text: string, original: unknown, updated: unknown): string | null {
  const events = parseEvents(text, {});
  let index = 1; // Skip the document start.
  let cursor = 0;
  let output = '';

  function visit(before: unknown, after: unknown): boolean {
    const event = events[index++];
    if (event?.type === EVENT_ID.MAPPING && isRec(before) && isRec(after)) {
      if (Object.keys(before).length !== Object.keys(after).length) {
        return false;
      }
      while (events[index]?.type !== EVENT_ID.POP) {
        const key = events[index++];
        if (key?.type !== EVENT_ID.SCALAR) {
          return false;
        }
        const name = getScalarValue(text, key);
        if (!Object.hasOwn(after, name) || !visit(before[name], after[name])) {
          return false;
        }
      }

      index++;
      return true;
    }
    if (event?.type === EVENT_ID.SEQUENCE && Array.isArray(before) && Array.isArray(after)) {
      if (before.length !== after.length) {
        return false;
      }
      for (const [position, item] of before.entries()) {
        if (!visit(item, after[position])) {
          return false;
        }
      }

      return events[index++]?.type === EVENT_ID.POP;
    }
    if (event?.type === EVENT_ID.ALIAS) {
      return deepEqual(before, after);
    }
    if (event?.type !== EVENT_ID.SCALAR || (after !== null && typeof after === 'object')) {
      return false;
    }
    if (Object.is(before, after)) {
      return true;
    }

    const { style, valueStart, valueEnd } = event;
    if (style === SCALAR_STYLE.LITERAL_BLOCK || style === SCALAR_STYLE.FOLDED_BLOCK || valueStart === valueEnd) {
      return false;
    }

    const quoted = style === SCALAR_STYLE.SINGLE_QUOTED || style === SCALAR_STYLE.DOUBLE_QUOTED;
    output += text.slice(cursor, quoted ? valueStart - 1 : valueStart);
    if (typeof after === 'string' && style === SCALAR_STYLE.SINGLE_QUOTED && !/[\n\r]/.test(after)) {
      output += `'${after.replaceAll("'", "''")}'`;
    } else if (typeof after === 'string' && (quoted || /[\n\r,{}[\]]/.test(after))) {
      output += JSON.stringify(after);
    } else {
      output += dumpYaml(after).trimEnd();
    }
    cursor = quoted ? valueEnd + 1 : valueEnd;
    return true;
  }

  return visit(original, updated) ? output + text.slice(cursor) : null;
}

export function editMenuYaml(text: string, original: unknown, updated: unknown): string {
  if (deepEqual(original, updated)) {
    return text;
  }

  const patched = editScalars(text, original, updated);
  if (patched !== null) {
    try {
      if (deepEqual(loadYaml(patched), updated)) {
        return patched;
      }
    } catch {
      // A replacement may need different quoting in a flow collection. Use the full serializer below.
    }
  }

  const dumped = dumpYaml(updated);
  const formatted = text.includes('\r\n') ? dumped.replaceAll('\n', '\r\n') : dumped;
  if (!deepEqual(loadYaml(formatted), updated)) {
    throw new Error('The saved YAML would change other values. Edit this menu in the text editor.');
  }

  return formatted;
}
