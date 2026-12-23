import { memo, useEffect, useMemo, useState } from 'react';
import type { TextFormat } from '../../types/menu.ts';
import { parseText, type TextSpan } from '../text.ts';
import '../gui.css';

const GLYPHS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#$%&?!';

function scramble(length: number): string {
  let out = '';
  for (let index = 0; index < length; index++) {
    out += GLYPHS[Math.floor(Math.random() * GLYPHS.length)];
  }

  return out;
}

function Obfuscated({ text }: { text: string }) {
  const [value, setValue] = useState(() => scramble(text.length));

  useEffect(() => {
    const timer = window.setInterval(() => setValue(scramble(text.length)), 90);

    return () => window.clearInterval(timer);
  }, [text.length]);

  return <>{value}</>;
}

function shade(hex: string): string {
  const match = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!match) {
    return 'rgba(0,0,0,0.6)';
  }

  const value = Number.parseInt(match[1], 16);
  const r = Math.floor(((value >> 16) & 255) * 0.25);
  const g = Math.floor(((value >> 8) & 255) * 0.25);
  const b = Math.floor((value & 255) * 0.25);

  return `rgb(${r},${g},${b})`;
}

export function spanStyle(span: TextSpan, fallbackColor: string | null) {
  const decorations: string[] = [];
  if (span.underlined) {
    decorations.push('underline');
  }
  if (span.strikethrough) {
    decorations.push('line-through');
  }
  const color = span.color ?? fallbackColor ?? undefined;

  return {
    color,
    fontWeight: span.bold ? 700 : undefined,
    fontStyle: span.italic ? ('italic' as const) : undefined,
    textDecoration: decorations.length > 0 ? decorations.join(' ') : undefined,
    textShadow: color ? `0.1em 0.1em 0 ${shade(color)}` : undefined,
  };
}

interface McTextProps {
  value: string;
  format: TextFormat;
  fallbackColor?: string | null;
  className?: string;
}

function McTextComponent({ value, format, fallbackColor = null, className }: McTextProps) {
  const spans = useMemo(() => parseText(value, format), [value, format]);

  return (
    <span className={`cegui-text${className ? ` ${className}` : ''}`}>
      {spans.map((span, index) => (
        <span key={`${index}:${span.text}`} style={spanStyle(span, fallbackColor)}>
          {span.obfuscated ? <Obfuscated text={span.text} /> : span.text}
        </span>
      ))}
    </span>
  );
}

export default memo(McTextComponent);
