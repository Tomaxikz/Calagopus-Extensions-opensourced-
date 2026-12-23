import classNames from 'classnames';
import { memo, useCallback, useLayoutEffect, useRef, useState } from 'react';
import { BREAK_DOTS, type LyricPosition, type LyricRow, showcaseWords } from '../lib/lyricRows.ts';
import {
  AT_REST,
  type Body,
  bodyAt,
  entering,
  type LineWord,
  moves,
  simulateLine,
  type Track,
  trackFrames,
  trackLength,
} from '../lib/showcaseMotion.ts';

interface Placed {
  text: string;
  bracket: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
  fontSize: string;
}

interface Motion {
  track: Track;
  animation: Animation;
}

interface Leaving extends Placed {
  id: number;
  how: 'burst' | 'leave';
  order: number;
  centerX: number;
  centerY: number;
}

const SETTLE = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
const FLY = 'cubic-bezier(0.15, 0.75, 0.25, 1)';
const LONG_LINE = 42;
const ENTER_EM = 1.8;
const ENTER_SPEED = 0.0105;
const MAX_ENTER_SPEED = 1.4;
const RUN_UP = 40;

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

const stageText = (text: string, bracket: boolean) => {
  const trimmed = text.trim();
  return bracket ? trimmed.replace(/^\(/, '').replace(/\)$/, '') : trimmed;
};

const LeavingWord = memo(function LeavingWord({ word, onDone }: { word: Leaving; onDone: (id: number) => void }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) {
      return;
    }

    let animation: Animation;
    if (word.how === 'burst') {
      const dx = word.x + word.width / 2 - word.centerX;
      const dy = word.y + word.height / 2 - word.centerY;
      const length = Math.hypot(dx, dy) || 1;
      const seed = Math.sin(word.id * 12.9898) * 43758.5453;
      const random = seed - Math.floor(seed);
      const distance = 220 + random * 200;
      const turn = (random - 0.5) * 110;
      animation = element.animate(
        [
          { transform: 'none', opacity: 1 },
          {
            transform: `translate(${(dx / length) * distance}px, ${(dy / length) * distance - 30}px) rotate(${turn}deg) scale(0.45)`,
            opacity: 0,
          },
        ],
        { duration: 720, easing: FLY, fill: 'forwards' },
      );
    } else {
      animation = element.animate(
        [
          { transform: 'none', opacity: 1 },
          { transform: 'translateY(-36px) scale(0.96)', opacity: 0 },
        ],
        { duration: 380, delay: word.order * 22, easing: SETTLE, fill: 'forwards' },
      );
    }

    animation.onfinish = () => onDone(word.id);

    return () => animation.cancel();
  }, [word, onDone]);

  return (
    <span
      ref={ref}
      className={classNames('ft-showcase-word', 'ft-showcase-leaving', word.bracket && 'ft-showcase-bracket')}
      style={{ left: word.x, top: word.y, fontSize: word.fontSize }}
    >
      {word.text}
    </span>
  );
});

export default function LyricsShowcase({ rows, position }: { rows: LyricRow[]; position: LyricPosition }) {
  const stageRef = useRef<HTMLDivElement>(null);
  const placed = useRef(new Map<string, Placed>());
  const motions = useRef(new Map<string, Motion>());
  const last = useRef({ active: -1, sung: 0, width: 0, height: 0 });
  const nextId = useRef(0);
  const [leaving, setLeaving] = useState<Leaving[]>([]);

  const row = rows[position.active];
  const { shown, bracket } = showcaseWords(row, position.sung);
  const long = row?.kind === 'line' && row.words.reduce((sum, word) => sum + word.text.length, 0) > LONG_LINE;

  const done = useCallback((id: number) => setLeaving((current) => current.filter((word) => word.id !== id)), []);

  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) {
      return;
    }

    const origin = { width: stage.offsetWidth, height: stage.offsetHeight };
    const previous = last.current;
    const sameLine = previous.active === position.active;
    const jumped = sameLine
      ? position.sung < previous.sung
      : position.active < previous.active || position.active - previous.active > 3;
    const resized = Math.abs(origin.width - previous.width) > 1 || Math.abs(origin.height - previous.height) > 1;
    const still = jumped || resized || reducedMotion();

    const elements = [...stage.querySelectorAll<HTMLElement>('[data-word]')];
    const present = new Map<string, Placed>();
    for (const element of elements) {
      present.set(element.dataset.word as string, {
        text: element.textContent ?? '',
        bracket: element.dataset.bracket === 'true',
        x: element.offsetLeft,
        y: element.offsetTop,
        width: element.offsetWidth,
        height: element.offsetHeight,
        fontSize: getComputedStyle(element).fontSize,
      });
    }

    const moving = new Map<string, Motion>();
    if (still) {
      for (const element of elements) for (const animation of element.getAnimations()) animation.cancel();
    } else {
      const line: { element: HTMLElement; key: string; index: number; placed: Placed; word: LineWord }[] = [];
      elements.forEach((element, index) => {
        const key = element.dataset.word as string;
        const word = present.get(key) as Placed;
        const before = placed.current.get(key);
        if (!before && word.bracket && bracket) {
          for (const animation of element.getAnimations()) animation.cancel();
          element.animate(
            [
              { transform: 'scale(0.3)', opacity: 0 },
              { transform: 'scale(1.15)', opacity: 1, offset: 0.6 },
              { transform: 'none', opacity: 1 },
            ],
            { duration: 540, easing: SETTLE },
          );
          return;
        }

        let start: Body;
        let hold: LineWord['hold'] = null;
        if (before) {
          const previous = motions.current.get(key);
          const current =
            previous?.animation.playState === 'running'
              ? bodyAt(previous.track, Number(previous.animation.currentTime ?? Number.POSITIVE_INFINITY))
              : AT_REST;
          hold = { x: before.x - word.x, y: before.y - word.y };
          start = { ...current, x: hold.x + current.x, y: hold.y + current.y };
        } else {
          let distance = Number.parseFloat(word.fontSize) * ENTER_EM;
          const left = line.at(-1);
          const leftBefore = left && placed.current.get(left.key);
          if (left && leftBefore && left.index === index - 1 && Math.abs(left.placed.y - word.y) < 2) {
            distance = Math.max(
              distance,
              leftBefore.x - left.placed.x - (word.x - left.placed.x - left.placed.width) + RUN_UP,
            );
          }
          start = {
            ...entering(distance, Math.min(MAX_ENTER_SPEED, distance * ENTER_SPEED)),
            y: left?.word.hold?.y ?? 0,
          };
        }

        const left = line.at(-1);
        if (left && left.index === index - 1 && Math.abs(left.placed.y - word.y) < 2) {
          left.word.gapToNext = word.x - left.placed.x - left.placed.width;
        }
        line.push({
          element,
          key,
          index,
          placed: word,
          word: { start, hold, x: word.x, width: word.width, gapToNext: null },
        });
      });

      const tracks = simulateLine(line.map((item) => item.word));
      line.forEach(({ element, key, word }, i) => {
        const track = tracks[i];
        if (!moves(track)) {
          return;
        }

        for (const animation of element.getAnimations()) animation.cancel();
        const frames = trackFrames(track, word.hold ? undefined : 0);
        moving.set(key, { track, animation: element.animate(frames, trackLength(track)) });
      });
    }

    motions.current = moving;

    if (!still) {
      const gone: Leaving[] = [];
      for (const [key, word] of placed.current) {
        if (present.has(key)) {
          continue;
        }

        gone.push({
          ...word,
          id: ++nextId.current,
          how: sameLine ? 'burst' : 'leave',
          order: gone.length,
          centerX: origin.width / 2,
          centerY: origin.height / 2,
        });
      }
      if (gone.length) {
        setLeaving((current) => [...current, ...gone]);
      }
    } else {
      setLeaving((current) => (current.length ? [] : current));
    }

    placed.current = present;
    last.current = { active: position.active, sung: position.sung, width: origin.width, height: origin.height };
  }, [position.active, position.sung, bracket]);

  return (
    <div ref={stageRef} className='ft-showcase'>
      {row?.kind === 'break' ? (
        <div className='ft-showcase-break'>
          {BREAK_DOTS.map((at, index) => (
            <span key={at} className={classNames('ft-lyrics-dot', index < position.dots && 'ft-lyrics-dot-lit')} />
          ))}
        </div>
      ) : (
        <div className='ft-showcase-line' data-long={long || undefined} data-bracket={bracket || undefined}>
          {row?.kind === 'line' &&
            shown.map((index) => {
              const word = row.words[index];
              const inBracket = bracket && word.backing;
              return (
                <span
                  key={`${position.active}:${index}`}
                  data-word={`${position.active}:${index}`}
                  data-bracket={inBracket}
                  className={classNames(
                    'ft-showcase-word',
                    inBracket && 'ft-showcase-bracket',
                    !inBracket && word.backing && 'ft-showcase-backing',
                  )}
                >
                  {stageText(word.text, inBracket)}
                </span>
              );
            })}
        </div>
      )}
      {leaving.map((word) => (
        <LeavingWord key={word.id} word={word} onDone={done} />
      ))}
    </div>
  );
}
