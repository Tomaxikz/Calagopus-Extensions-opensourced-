import {
  faAnglesDown,
  faAnglesUp,
  faArrowDown,
  faArrowUp,
  faCircleExclamation,
  faCircleInfo,
  faCircleXmark,
  faFileCode,
  faMagnifyingGlass,
  faRotateRight,
  faSliders,
  faTowerBroadcast,
  faTriangleExclamation,
  faXmark,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useVirtualizer } from '@tanstack/react-virtual';
import classNames from 'classnames';
import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createSearchParams, useNavigate } from 'react-router';
import ActionIcon from '@/elements/buttons/ActionIcon.tsx';
import Button from '@/elements/buttons/Button.tsx';
import Spinner from '@/elements/feedback/Spinner.tsx';
import Select from '@/elements/input/Select.tsx';
import Switch from '@/elements/input/Switch.tsx';
import Popover from '@/elements/overlays/Popover.tsx';
import Tooltip from '@/elements/overlays/Tooltip.tsx';
import Text from '@/elements/typography/Text.tsx';
import { useToast } from '@/providers/ToastProvider.tsx';
import { useServerStore } from '@/stores/server.ts';
import { LOG_SEARCH } from '../../../parts/fileTools.ts';
import PartTextMenu from '../../../shared/components/PartTextMenu.tsx';
import { formatBytes } from '../../../shared/lib/formats.ts';
import { isEditableTarget } from '../../../shared/lib/keyboard.ts';
import { useExtTranslations } from '../../../translations.ts';
import { ToolButton, ToolGroup } from '../../documents/components/FormatControls.tsx';
import { isCompressed, readAfter, readBefore, readSize, readTail, readWhole } from '../api/remote.ts';
import { detectFormat, FORMATS, formatById, type Level, type LogFormat } from '../lib/formats.ts';
import { diagnose, type Finding, hintOf, type Severity } from '../lib/hints.ts';
import { buildInsights, foldRepeats, type ListRow } from '../lib/insights.ts';
import {
  buildTimeline,
  countLevels,
  decodeLog,
  groupProblems,
  type LogEntry,
  LogParser,
  SEVERITY,
  splitLines,
} from '../lib/parse.ts';
import { LogEntryView, plainText } from './LogEntryView.tsx';

const FILTER_LEVELS: Level[] = ['error', 'warn', 'info', 'debug', 'trace', 'none'];
const POLL_MS = 2000;
const SETTINGS_KEY = 'ft-log-settings';
const LINK_LOAD_LIMIT = 64 * 1024 * 1024;

interface Settings {
  wrap: boolean;
  problems: boolean;
  rootFirst: boolean;
  fold: boolean;
  tab: 'problems' | 'overview';
}

const loadSettings = (): Settings => {
  const fallback: Settings = { wrap: true, problems: true, rootFirst: true, fold: true, tab: 'problems' };

  try {
    return { ...fallback, ...JSON.parse(window.localStorage.getItem(SETTINGS_KEY) ?? '{}') };
  } catch {
    return fallback;
  }
};

const saveSettings = (settings: Settings) => {
  try {
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    void 0;
  }
};

const filterLevel = (level: Level): Level => (level === 'fatal' ? 'error' : level);

function buildMatcher(query: string, regex: boolean, matchCase: boolean): RegExp | null | 'invalid' {
  if (!query) {
    return null;
  }

  try {
    const pattern = regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(pattern, matchCase ? 'g' : 'gi');
  } catch {
    return 'invalid';
  }
}

interface Loaded {
  start: number;
  end: number;
  total: number;
  openLine: boolean;
}

interface Filters {
  source?: string;
  thread?: string;
  range?: [number, number];
}

const SEVERITY_ICONS: Record<Severity, typeof faCircleInfo> = {
  critical: faCircleXmark,
  problem: faCircleExclamation,
  warning: faTriangleExclamation,
  notice: faCircleInfo,
};

const hintValues = (finding: Finding, olderJava: string) => {
  const values = { ...finding.hint.values };
  if (finding.hint.id === 'javaVersion') {
    values.current = values.current ? `Java ${values.current}` : olderJava;
    values.name ||= 'The server';
  }

  return values;
};

export interface LogViewerProps {
  path: string;
  directory: string;
  file: string;
  initial?: Blob;
  initialLine?: number;
}

export default function LogViewer({ path, directory, file, initial, initialLine }: LogViewerProps) {
  'use no memo';
  const { t, tItem } = useExtTranslations();
  const { addToast } = useToast();
  const navigate = useNavigate();
  const server = useServerStore((state) => state.server);
  const compressed = isCompressed(path);

  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [failure, setFailure] = useState('');
  const [version, setVersion] = useState(0);
  const [formatId, setFormatId] = useState('auto');
  const [levels, setLevels] = useState<Set<Level>>(() => new Set(FILTER_LEVELS));
  const [query, setQuery] = useState('');
  const [regex, setRegex] = useState(false);
  const [matchCase, setMatchCase] = useState(false);
  const [filters, setFilters] = useState<Filters>({});
  const [settings, setSettings] = useState(loadSettings);
  const [follow, setFollow] = useState(false);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [flashId, setFlashId] = useState<number | null>(null);
  const [cursors, setCursors] = useState<Record<string, number>>({});
  const [selectedProblem, setSelectedProblem] = useState<string | null>(null);
  const [expandedRepeats, setExpandedRepeats] = useState<Set<number>>(() => new Set());
  const [brush, setBrush] = useState<{ from: number; to: number } | null>(null);
  const [thumb, setThumb] = useState<{ top: string; height: string } | null>(null);
  const deferredQuery = useDeferredValue(query);

  const linesRef = useRef<string[]>([]);
  const parserRef = useRef<LogParser | null>(null);
  const detectedRef = useRef<LogFormat>(formatById('plain'));
  const loadedRef = useRef<Loaded>({ start: 0, end: 0, total: 0, openLine: false });
  const decoderRef = useRef(new TextDecoder('utf-8'));
  const scrollRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const atBottomRef = useRef(true);
  const pendingJumpRef = useRef<number | null>(null);
  const lastTopRef = useRef(0);
  const intentUntilRef = useRef(0);
  const [away, setAway] = useState(false);
  const [unseen, setUnseen] = useState(0);
  const lineJumpDone = useRef(false);
  const formatRef = useRef(formatId);
  formatRef.current = formatId;

  const pin = (value: boolean) => {
    if (atBottomRef.current !== value) {
      atBottomRef.current = value;
    }
    setAway(!value);
    if (value) {
      setUnseen(0);
    }
  };

  const markIntent = (ms: number) => {
    intentUntilRef.current = Math.max(intentUntilRef.current, performance.now() + ms);
  };

  const updateSettings = (patch: Partial<Settings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    saveSettings(next);
  };

  const reparse = useCallback(() => {
    const lines = linesRef.current;
    detectedRef.current = detectFormat(lines);
    const format = formatRef.current === 'auto' ? detectedRef.current : formatById(formatRef.current);
    const parser = new LogParser(format);
    parser.push(lines);
    parserRef.current = parser;
    setVersion((value) => value + 1);
  }, []);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setStatus('loading');

      try {
        let chunk: { bytes: Uint8Array; start: number; total: number };
        if (initial?.size) {
          const bytes = new Uint8Array(await initial.arrayBuffer());
          chunk = { bytes, start: 0, total: bytes.length };
        } else if (compressed) {
          chunk = await readWhole(server.uuid, path, signal);
        } else {
          chunk = await readTail(server.uuid, path, signal);
          if (initialLine && !lineJumpDone.current) {
            while (chunk.start > 0 && chunk.total <= LINK_LOAD_LIMIT) {
              const before = await readBefore(server.uuid, path, chunk.start, signal);
              const joined = new Uint8Array(before.bytes.length + chunk.bytes.length);
              joined.set(before.bytes);
              joined.set(chunk.bytes, before.bytes.length);
              chunk = { bytes: joined, start: before.start, total: chunk.total };
            }
          }
        }

        const text = await decodeLog(chunk.bytes);
        decoderRef.current = new TextDecoder('utf-8');
        linesRef.current = splitLines(text);
        loadedRef.current = {
          start: chunk.start,
          end: chunk.start + chunk.bytes.length,
          total: chunk.total,
          openLine: text.length > 0 && !text.endsWith('\n'),
        };
        reparse();
        pin(true);
        setStatus('ready');
      } catch (error) {
        if (signal?.aborted) {
          return;
        }

        setFailure(error instanceof Error ? error.message : String(error));
        setStatus('error');
      }
    },
    [initial, compressed, server.uuid, path, reparse, initialLine],
  );

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);

    return () => controller.abort();
  }, [load]);

  useEffect(() => {
    if (status === 'ready') {
      reparse();
    }
  }, [formatId]);

  useEffect(() => {
    if (!follow || compressed || status !== 'ready') {
      return;
    }

    let stopped = false;
    let timer: number | undefined;
    const tick = async () => {
      if (document.visibilityState === 'visible') {
        try {
          const loaded = loadedRef.current;
          const chunk = await readAfter(server.uuid, path, loaded.end);
          if (!chunk) {
            const size = await readSize(server.uuid, path);
            if (size < loaded.end) {
              addToast(t('logs.rotated', {}), 'info');
              await load();
            }
          } else if (chunk.start !== loaded.end) {
            await load();
          } else if (chunk.bytes.length) {
            const text = decoderRef.current.decode(chunk.bytes, { stream: true });
            const lines = text.split(/\r?\n/);
            const openLine = !text.endsWith('\n');
            if (!openLine) {
              lines.pop();
            }
            loadedRef.current = { ...loaded, end: chunk.start + chunk.bytes.length, total: chunk.total, openLine };
            if (loaded.openLine) {
              linesRef.current[linesRef.current.length - 1] += lines.shift() ?? '';
              linesRef.current.push(...lines);
              reparse();
            } else {
              linesRef.current.push(...lines);
              parserRef.current?.push(lines);
              setVersion((value) => value + 1);
            }
            if (!atBottomRef.current) {
              setUnseen((count) => count + lines.length);
            }
          }
        } catch {
          void 0;
        }
      }
      if (!stopped) {
        timer = window.setTimeout(tick, POLL_MS);
      }
    };
    timer = window.setTimeout(tick, 200);

    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [follow, compressed, status, server.uuid, path, load, reparse]);

  const entries: LogEntry[] = useMemo(() => parserRef.current?.entries.slice() ?? [], [version]);
  const counts = useMemo(() => countLevels(entries), [entries]);
  const problems = useMemo(() => groupProblems(entries), [entries]);
  const timeline = useMemo(() => buildTimeline(entries), [entries]);
  const insights = useMemo(() => buildInsights(entries), [entries]);
  const matcher = useMemo(() => buildMatcher(deferredQuery, regex, matchCase), [deferredQuery, regex, matchCase]);
  const activeMatcher = matcher === 'invalid' ? null : matcher;

  const mainThread = useMemo(() => {
    const tally = new Map<string, number>();
    for (const entry of entries.slice(0, 3000)) {
      if (entry.thread) {
        tally.set(entry.thread, (tally.get(entry.thread) ?? 0) + 1);
      }
    }

    return [...tally].sort((a, b) => b[1] - a[1])[0]?.[0];
  }, [entries]);

  const searchCache = useRef(new WeakMap<LogEntry, string>());
  useEffect(() => {
    searchCache.current = new WeakMap();
  }, [version]);

  const findings = useMemo(() => diagnose(entries), [entries]);
  const otherProblems = useMemo(
    () =>
      problems.filter((problem) => {
        const first = entries[problem.entries[0]];
        return !first || !hintOf(first);
      }),
    [problems, entries],
  );
  const problemCount = findings.length + otherProblems.length;

  const allLevels = levels.size === FILTER_LEVELS.length;
  const hasFilters = !!(filters.source || filters.thread || filters.range);
  const filtered = !allLevels || !!activeMatcher || hasFilters;
  const visible = useMemo(() => {
    if (!filtered) {
      return entries;
    }

    return entries.filter((entry) => {
      if (!levels.has(filterLevel(entry.level))) {
        return false;
      }
      if (filters.source && entry.source !== filters.source) {
        return false;
      }
      if (filters.thread && entry.thread !== filters.thread) {
        return false;
      }
      if (filters.range && (entry.id < filters.range[0] || entry.id > filters.range[1])) {
        return false;
      }
      if (!activeMatcher) {
        return true;
      }

      let text = searchCache.current.get(entry);
      if (text === undefined) {
        text = plainText(entry);
        searchCache.current.set(entry, text);
      }

      activeMatcher.lastIndex = 0;

      return activeMatcher.test(text);
    });
  }, [entries, levels, activeMatcher, filtered, filters]);

  const rows: ListRow[] = useMemo(
    () =>
      settings.fold
        ? foldRepeats(visible, expandedRepeats)
        : visible.map((entry) => ({ entry, count: 1, last: entry })),
    [visible, settings.fold, expandedRepeats],
  );
  const rowOf = (id: number) => rows.findIndex((row) => row.entry.id <= id && id <= row.last.id);

  const stickToEnd = () => {
    const element = scrollRef.current;
    if (element) {
      element.scrollTop = element.scrollHeight;
    }
  };

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 22,
    overscan: 12,
    getItemKey: (index) => rows[index]?.entry.id ?? index,

    onChange: () => {
      if (atBottomRef.current) {
        stickToEnd();
      }
    },
  });

  const scrollToRow = (index: number, align: 'start' | 'center') => {
    window.setTimeout(() => {
      virtualizer.scrollToIndex(index, { align });
      window.setTimeout(() => virtualizer.scrollToIndex(index, { align }), 120);
    }, 0);
  };

  useLayoutEffect(() => {
    if (status !== 'ready') {
      return;
    }

    const pending = pendingJumpRef.current;
    if (pending !== null) {
      pendingJumpRef.current = null;
      if (pending < 0) {
        const line = -pending;
        const index = rows.findIndex((row) => row.entry.line >= line);
        if (index >= 0) {
          scrollToRow(index, 'start');
        }
        return;
      }

      const index = rowOf(pending);
      if (index >= 0) {
        scrollToRow(index, 'center');
      }
      return;
    }
    if (!atBottomRef.current || !rows.length) {
      return;
    }

    const timer = window.setTimeout(stickToEnd, 0);
    return () => window.clearTimeout(timer);
  }, [rows, status]);

  const jumpTo = (id: number) => {
    const index = rowOf(id);
    if (index < 0) {
      setLevels(new Set(FILTER_LEVELS));
      setQuery('');
      setFilters({});
      pendingJumpRef.current = id;
    } else {
      scrollToRow(index, 'center');
    }

    pin(false);
    setFlashId(id);
    window.setTimeout(() => setFlashId((current) => (current === id ? null : current)), 1600);
  };

  useEffect(() => {
    if (status !== 'ready' || !initialLine || lineJumpDone.current) {
      return;
    }

    lineJumpDone.current = true;
    const target = [...entries].reverse().find((entry) => entry.line <= initialLine);
    if (target) {
      jumpTo(target.id);
    }
  }, [status, entries]);

  const errorRows = useMemo(
    () => rows.flatMap((row, index) => (SEVERITY[row.entry.level] <= SEVERITY.error ? [index] : [])),
    [rows],
  );

  const stepError = (direction: 1 | -1) => {
    if (!errorRows.length) {
      return;
    }

    const items = virtualizer.getVirtualItems();
    const middle = items.length ? items[Math.floor(items.length / 2)].index : 0;
    const target =
      direction > 0
        ? (errorRows.find((index) => index > middle) ?? errorRows[0])
        : ([...errorRows].reverse().find((index) => index < middle) ?? errorRows[errorRows.length - 1]);
    jumpTo(rows[target].entry.id);
  };

  const loadEarlier = async () => {
    const loaded = loadedRef.current;
    if (loaded.start <= 0 || loadingEarlier) {
      return;
    }

    setLoadingEarlier(true);

    try {
      const chunk = await readBefore(server.uuid, path, loaded.start);
      const lines = splitLines(await decodeLog(chunk.bytes));
      linesRef.current = [...lines, ...linesRef.current];
      loadedRef.current = { ...loaded, start: chunk.start };
      const first = virtualizer.getVirtualItems()[0];
      const anchorLine = first ? rows[first.index]?.entry.line : undefined;
      reparse();
      if (anchorLine !== undefined) {
        pendingJumpRef.current = -(anchorLine + lines.length);
      }
    } catch (error) {
      addToast(error instanceof Error ? error.message : String(error), 'error');
    } finally {
      setLoadingEarlier(false);
    }
  };

  const onScroll = () => {
    const element = scrollRef.current;
    if (!element) {
      return;
    }

    const top = element.scrollTop;
    const movedUp = top < lastTopRef.current;
    lastTopRef.current = top;
    const nearEnd = element.scrollHeight - top - element.clientHeight < 48;
    if (movedUp && performance.now() < intentUntilRef.current) {
      if (atBottomRef.current || !away) {
        pin(false);
      }
    } else if (nearEnd && !movedUp && !atBottomRef.current) {
      pin(true);
    }

    setThumb(
      element.scrollHeight > element.clientHeight
        ? {
            top: `${(element.scrollTop / element.scrollHeight) * 100}%`,
            height: `${Math.max(3, (element.clientHeight / element.scrollHeight) * 100)}%`,
          }
        : null,
    );
  };

  const copyEntry = useCallback(async (entry: LogEntry) => {
    const lines = linesRef.current;
    const entriesNow = parserRef.current?.entries ?? [];
    const next = entriesNow[entry.id + 1];
    const text = lines.slice(entry.line - 1, next ? next.line - 1 : undefined).join('\n');
    await navigator.clipboard?.writeText(text);
  }, []);

  const copyLink = useCallback(
    async (entry: LogEntry) => {
      const params = createSearchParams({ directory, file, line: String(entry.line) });
      await navigator.clipboard?.writeText(
        `${window.location.origin}/server/${server.uuidShort}/files/ft-log?${params}`,
      );
    },
    [directory, file, server.uuidShort],
  );

  const clearAllFilters = () => {
    setLevels(new Set(FILTER_LEVELS));
    setQuery('');
    setFilters({});
  };

  const showInContext = useCallback((entry: LogEntry) => {
    setLevels(new Set(FILTER_LEVELS));
    setQuery('');
    setFilters({});
    pendingJumpRef.current = entry.id;
    atBottomRef.current = false;
    setAway(true);
    setFlashId(entry.id);
  }, []);

  const filterSource = useCallback((source: string) => setFilters((current) => ({ ...current, source })), []);
  const filterThread = useCallback((thread: string) => setFilters((current) => ({ ...current, thread })), []);
  const expandRepeat = useCallback(
    (entry: LogEntry) => setExpandedRepeats((current) => new Set(current).add(entry.id)),
    [],
  );

  const toggleLevel = (level: Level) => {
    const next = new Set(levels);
    if (next.has(level)) {
      next.delete(level);
    } else {
      next.add(level);
    }
    setLevels(next.size ? next : new Set(FILTER_LEVELS));
  };

  const searchFor = (text: string) => {
    setRegex(false);
    setQuery(text);
  };

  const openInCodeEditor = () =>
    navigate(`/server/${server.uuidShort}/files/edit?${createSearchParams({ directory, file })}`);

  const rulerRef = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const canvas = rulerRef.current;
    if (!canvas) {
      return;
    }

    const height = canvas.clientHeight;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = 10 * ratio;
    canvas.height = height * ratio;
    const context = canvas.getContext('2d');
    if (!context || !rows.length) {
      return;
    }

    context.clearRect(0, 0, canvas.width, canvas.height);
    const styles = getComputedStyle(canvas);
    const colors: Partial<Record<Level, string>> = {
      warn: styles.getPropertyValue('--ft-log-warn').trim() || '#f59f00',
      error: styles.getPropertyValue('--ft-log-error').trim() || '#fa5252',
      fatal: styles.getPropertyValue('--ft-log-error').trim() || '#fa5252',
    };
    for (const level of ['warn', 'error', 'fatal'] as Level[]) {
      context.fillStyle = colors[level] ?? '#888';
      rows.forEach((row, index) => {
        if (row.entry.level !== level) {
          return;
        }

        const y = Math.floor((index / rows.length) * (height - 2) * ratio);
        context.fillRect(0, y, canvas.width, Math.max(2, ratio * 2));
      });
    }
  }, [rows, status]);

  const keyActions = useRef<Record<string, () => void>>({});
  keyActions.current = {
    '/': () => {
      searchRef.current?.focus();
      searchRef.current?.select();
    },

    n: () => stepError(1),
    N: () => stepError(-1),

    g: () => {
      pin(false);
      virtualizer.scrollToIndex(0);
    },

    G: () => {
      pin(true);
      stickToEnd();
    },

    f: () => {
      if (!compressed) {
        setFollow((current) => !current);
      }
    },
  };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!scrollRef.current?.isConnected) {
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        keyActions.current['/']();
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey || isEditableTarget(event.target)) {
        return;
      }

      const action = keyActions.current[event.key];
      if (action) {
        event.preventDefault();
        action();
      }
    };
    window.addEventListener('keydown', onKey);

    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!brush) {
      return;
    }

    const finish = () => {
      setBrush((current) => {
        if (!current || !timeline) {
          return null;
        }
        if (current.from === current.to) {
          return null;
        }

        const [low, high] = current.from < current.to ? [current.from, current.to] : [current.to, current.from];
        const slice = timeline.buckets.slice(low, high + 1).filter((bucket) => bucket.first >= 0);
        if (slice.length) {
          setFilters((filtersNow) => ({ ...filtersNow, range: [slice[0].first, slice[slice.length - 1].last] }));
        }

        return null;
      });
    };
    window.addEventListener('pointerup', finish);

    return () => window.removeEventListener('pointerup', finish);
  }, [brush !== null, timeline]);

  if (status === 'loading' && !parserRef.current) {
    return <Spinner.Centered />;
  }
  if (status === 'error') {
    return (
      <div className='ft-doc-message'>
        <Text c='red'>{t('logs.loadFailed', {})}</Text>
        <Text size='sm' c='dimmed'>
          {failure}
        </Text>
        <Button size='xs' variant='default' onClick={() => load()}>
          {t('logs.reload', {})}
        </Button>
      </div>
    );
  }

  const loaded = loadedRef.current;
  const partial = loaded.start > 0;
  const detected = detectedRef.current;
  const maxBucket = timeline
    ? Math.max(1, ...timeline.buckets.map((b) => b.counts.error + b.counts.warn + b.counts.other))
    : 1;
  const sideOpen = settings.problems;
  const inBrush = (index: number) => {
    if (!brush) {
      return false;
    }

    return index >= Math.min(brush.from, brush.to) && index <= Math.max(brush.from, brush.to);
  };

  const inRange = (index: number) => {
    const range = filters.range;
    const bucket = timeline?.buckets[index];
    if (!range || !bucket) {
      return false;
    }

    return bucket.first >= 0 && bucket.last >= range[0] && bucket.first <= range[1];
  };

  const rangeLabel = filters.range
    ? `${entries[filters.range[0]]?.time ?? `#${entries[filters.range[0]]?.line}`} – ${entries[filters.range[1]]?.time ?? `#${entries[filters.range[1]]?.line}`}`
    : '';

  return (
    <div className='ft-log'>
      <div className='ft-format-bar'>
        <ToolGroup>
          <div className={classNames('ft-log-search', matcher === 'invalid' && 'ft-log-search-invalid')}>
            <FontAwesomeIcon icon={faMagnifyingGlass} className='ft-log-search-icon' />
            <input
              ref={searchRef}
              value={query}
              placeholder={t('logs.search', {})}
              aria-label={t('logs.search', {})}
              title={matcher === 'invalid' ? t('logs.badRegex', {}) : undefined}
              spellCheck={false}
              onChange={(event) => setQuery(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  setQuery('');
                  event.currentTarget.blur();
                }
              }}
            />
            <Tooltip label={t('logs.matchCase', {})}>
              <button
                type='button'
                className={classNames('ft-log-search-option', matchCase && 'ft-log-search-option-on')}
                onClick={() => setMatchCase(!matchCase)}
              >
                Aa
              </button>
            </Tooltip>
            <Tooltip label={t('logs.regex', {})}>
              <button
                type='button'
                className={classNames('ft-log-search-option', regex && 'ft-log-search-option-on')}
                onClick={() => setRegex(!regex)}
              >
                .*
              </button>
            </Tooltip>
          </div>
          <PartTextMenu part={LOG_SEARCH} label={t('logs.searchPresets', {})} onChoose={searchFor} />
        </ToolGroup>
        <ToolGroup>
          {FILTER_LEVELS.map((level) => {
            const count = level === 'error' ? counts.error + counts.fatal : counts[level];
            if (!count && level !== 'error' && level !== 'warn') {
              return null;
            }

            return (
              <button
                key={level}
                type='button'
                className={classNames('ft-log-chip', `ft-log-chip-${level}`, levels.has(level) && 'ft-log-chip-on')}
                aria-pressed={levels.has(level)}
                onClick={() => toggleLevel(level)}
                onDoubleClick={() => setLevels(new Set([level]))}
              >
                <span className='ft-log-chip-dot' />
                {t(`logs.levels.${level}`, {})}
                <span className='ft-log-chip-count'>{count.toLocaleString()}</span>
              </button>
            );
          })}
        </ToolGroup>
        <ToolGroup>
          <ToolButton
            label={`${t('logs.previousError', {})} (Shift+N)`}
            icon={faArrowUp}
            disabled={!errorRows.length}
            onClick={() => stepError(-1)}
          />
          <ToolButton
            label={`${t('logs.nextError', {})} (N)`}
            icon={faArrowDown}
            disabled={!errorRows.length}
            onClick={() => stepError(1)}
          />
        </ToolGroup>
        <span className='ft-format-spacer' />
        <ToolGroup>
          {!compressed && (
            <ToolButton
              label={`${follow ? t('logs.following', {}) : t('logs.follow', {})} (F)`}
              icon={faTowerBroadcast}
              active={follow}
              onClick={() => {
                setFollow(!follow);
                if (!follow) {
                  pin(true);
                  stickToEnd();
                }
              }}
            />
          )}
          <span className='ft-log-problems-button'>
            <Tooltip label={t('logs.problems', {})}>
              <ActionIcon
                variant={sideOpen ? 'light' : 'subtle'}
                color={sideOpen ? undefined : 'gray'}
                size='md'
                onClick={() => updateSettings({ problems: !sideOpen })}
              >
                <FontAwesomeIcon icon={faTriangleExclamation} />
              </ActionIcon>
            </Tooltip>
            {problemCount > 0 && (
              <span className='ft-log-problems-count'>{problemCount > 99 ? '99+' : problemCount}</span>
            )}
          </span>
          <Popover position='bottom-end' width={280}>
            <Popover.Target>
              <Tooltip label={t('logs.options', {})}>
                <ActionIcon variant='subtle' color='gray' size='md'>
                  <FontAwesomeIcon icon={faSliders} />
                </ActionIcon>
              </Tooltip>
            </Popover.Target>
            <Popover.Dropdown>
              <div className='ft-log-options'>
                <Select
                  size='xs'
                  label={t('logs.format', {})}
                  value={formatId}
                  data={[
                    { value: 'auto', label: t('logs.automatic', { format: detected.name }) },
                    ...FORMATS.map((format) => ({ value: format.id, label: format.name })),
                  ]}
                  onChange={(value) => value && setFormatId(value)}
                  comboboxProps={{ withinPortal: false }}
                />
                <Switch
                  size='xs'
                  label={t('logs.wrap', {})}
                  checked={settings.wrap}
                  onChange={(event) => updateSettings({ wrap: event.currentTarget.checked })}
                />
                <Switch
                  size='xs'
                  label={t('logs.repeats', {})}
                  checked={settings.fold}
                  onChange={(event) => {
                    setExpandedRepeats(new Set());
                    updateSettings({ fold: event.currentTarget.checked });
                  }}
                />
                <Switch
                  size='xs'
                  label={t('logs.trace.rootFirst', {})}
                  checked={settings.rootFirst}
                  onChange={(event) => updateSettings({ rootFirst: event.currentTarget.checked })}
                />
                <div className='ft-log-options-buttons'>
                  <Button
                    size='compact-xs'
                    variant='default'
                    leftSection={<FontAwesomeIcon icon={faRotateRight} />}
                    onClick={() => load()}
                  >
                    {t('logs.reload', {})}
                  </Button>
                  <Button
                    size='compact-xs'
                    variant='default'
                    leftSection={<FontAwesomeIcon icon={faFileCode} />}
                    onClick={openInCodeEditor}
                  >
                    {t('logs.codeEditor', {})}
                  </Button>
                </div>
                <Text size='xs' c='dimmed'>
                  {t('logs.keys', {})}
                </Text>
              </div>
            </Popover.Dropdown>
          </Popover>
        </ToolGroup>
      </div>

      {timeline && (
        <div
          className={classNames('ft-log-timeline', brush && 'ft-log-timeline-brushing')}
          title={t('logs.timeRange', {})}
        >
          {timeline.buckets.map((bucket, index) => {
            const total = bucket.counts.error + bucket.counts.warn + bucket.counts.other;
            const firstEntry = bucket.first >= 0 ? entries[bucket.first] : undefined;
            return (
              <button
                key={index}
                type='button'
                className={classNames(
                  'ft-log-bucket',
                  inBrush(index) && 'ft-log-bucket-brush',
                  !brush && filters.range && !inRange(index) && 'ft-log-bucket-outside',
                )}
                title={
                  total
                    ? t('logs.timeline', {
                        time: firstEntry?.time ?? `#${firstEntry?.line ?? ''}`,
                        errors: tItem('logError', bucket.counts.error),
                        warnings: tItem('logWarning', bucket.counts.warn),
                        other: bucket.counts.other.toLocaleString(),
                      })
                    : undefined
                }
                onPointerDown={(event) => {
                  event.preventDefault();
                  setBrush({ from: index, to: index });
                }}
                onPointerEnter={() => brush && setBrush({ ...brush, to: index })}
                onClick={() => {
                  if (bucket.first >= 0) {
                    jumpTo(bucket.first);
                  }
                }}
              >
                <span className='ft-log-bucket-bar' style={{ height: `${(total / maxBucket) * 100}%` }}>
                  {bucket.counts.error > 0 && (
                    <span className='ft-log-bucket-error' style={{ flexGrow: bucket.counts.error }} />
                  )}
                  {bucket.counts.warn > 0 && (
                    <span className='ft-log-bucket-warn' style={{ flexGrow: bucket.counts.warn }} />
                  )}
                  {bucket.counts.other > 0 && (
                    <span className='ft-log-bucket-other' style={{ flexGrow: bucket.counts.other }} />
                  )}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {hasFilters && (
        <div className='ft-log-filters'>
          {filters.source && (
            <span className='ft-log-filter'>
              {t('logs.filterSource', { name: filters.source })}
              <button
                type='button'
                aria-label={t('logs.clearFilter', {})}
                onClick={() => setFilters({ ...filters, source: undefined })}
              >
                <FontAwesomeIcon icon={faXmark} />
              </button>
            </span>
          )}
          {filters.thread && (
            <span className='ft-log-filter'>
              {t('logs.filterThread', { name: filters.thread })}
              <button
                type='button'
                aria-label={t('logs.clearFilter', {})}
                onClick={() => setFilters({ ...filters, thread: undefined })}
              >
                <FontAwesomeIcon icon={faXmark} />
              </button>
            </span>
          )}
          {filters.range && (
            <span className='ft-log-filter'>
              {rangeLabel}
              <button
                type='button'
                aria-label={t('logs.clearFilter', {})}
                onClick={() => setFilters({ ...filters, range: undefined })}
              >
                <FontAwesomeIcon icon={faXmark} />
              </button>
            </span>
          )}
        </div>
      )}

      <div className='ft-log-main'>
        <div className='ft-log-list'>
          {partial && (
            <div className='ft-log-partial'>
              <span>
                {t('logs.partial', { size: formatBytes(loaded.end - loaded.start), total: formatBytes(loaded.total) })}
              </span>
              <Button size='compact-xs' variant='default' loading={loadingEarlier} onClick={loadEarlier}>
                {t('logs.loadEarlier', {})}
              </Button>
            </div>
          )}
          <div
            ref={scrollRef}
            className={classNames('ft-log-scroll', !settings.wrap && 'ft-log-nowrap')}
            onScroll={onScroll}
            onWheel={(event) => {
              markIntent(500);
              if (event.deltaY < 0) {
                pin(false);
              }
            }}
            onPointerDown={(event) => {
              if (event.target === event.currentTarget) {
                markIntent(60000);
              }
            }}
            onPointerUp={() => {
              intentUntilRef.current = performance.now() + 300;
            }}
            onKeyDown={(event) => {
              if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) {
                markIntent(800);
              }
            }}
            onTouchStart={() => markIntent(60000)}
            onTouchEnd={() => {
              intentUntilRef.current = performance.now() + 1500;
            }}
          >
            {!entries.length ? (
              <div className='ft-doc-message'>
                <Text c='dimmed'>{t('logs.empty', {})}</Text>
              </div>
            ) : !rows.length ? (
              <div className='ft-doc-message'>
                <Text c='dimmed'>{t('logs.noMatches', {})}</Text>
                <Button size='xs' variant='default' onClick={clearAllFilters}>
                  {t('logs.clearFilters', {})}
                </Button>
              </div>
            ) : (
              <div className='ft-log-rows' style={{ height: virtualizer.getTotalSize() }}>
                {virtualizer.getVirtualItems().map((item) => {
                  const row = rows[item.index];
                  const entry = row.entry;
                  return (
                    <div
                      key={item.key}
                      data-index={item.index}
                      ref={virtualizer.measureElement}
                      className='ft-log-row'
                      style={{ transform: `translateY(${item.start}px)` }}
                    >
                      <LogEntryView
                        entry={entry}
                        matcher={activeMatcher}
                        showThread={!!entry.thread && entry.thread !== mainThread}
                        showLineNumbers={!partial}
                        rootFirst={settings.rootFirst}
                        flash={flashId !== null && flashId >= entry.id && flashId <= row.last.id}
                        filtered={filtered}
                        hint={hintOf(entry)}
                        repeat={row.count > 1 ? row : undefined}
                        onCopy={copyEntry}
                        onCopyLink={partial ? undefined : copyLink}
                        onShowInContext={showInContext}
                        onFilterSource={filterSource}
                        onFilterThread={filterThread}
                        onExpandRepeat={expandRepeat}
                      />
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          {away && follow && (
            <button type='button' className='ft-log-to-end' onClick={() => keyActions.current.G()}>
              <FontAwesomeIcon icon={faArrowDown} />
              {unseen > 0 ? t('logs.newBelow', { lines: tItem('logNewLine', unseen) }) : t('logs.backToEnd', {})}
            </button>
          )}
          <div className='ft-log-ruler'>
            <canvas
              ref={rulerRef}
              onClick={(event) => {
                const rect = event.currentTarget.getBoundingClientRect();
                const index = Math.floor(((event.clientY - rect.top) / rect.height) * rows.length);
                if (rows[index]) {
                  pin(false);
                  virtualizer.scrollToIndex(index, { align: 'center' });
                }
              }}
            />
            {thumb && <span className='ft-log-ruler-thumb' style={thumb} />}
          </div>
        </div>

        {sideOpen && (
          <aside className='ft-log-side'>
            <div className='ft-log-side-tabs'>
              {(['problems', 'overview'] as const).map((tab) => (
                <button
                  key={tab}
                  type='button'
                  className={classNames('ft-log-side-tab', settings.tab === tab && 'ft-log-side-tab-on')}
                  onClick={() => updateSettings({ tab })}
                >
                  {tab === 'problems' ? t('logs.problems', {}) : t('logs.overview', {})}
                  {tab === 'problems' && problemCount > 0 && <span className='ft-log-side-count'>{problemCount}</span>}
                </button>
              ))}
              <span className='ft-log-jump'>
                <Tooltip label={`${t('logs.top', {})} (G)`}>
                  <button type='button' className='ft-log-action' onClick={() => keyActions.current.g()}>
                    <FontAwesomeIcon icon={faAnglesUp} />
                  </button>
                </Tooltip>
                <Tooltip label={`${t('logs.bottom', {})} (Shift+G)`}>
                  <button type='button' className='ft-log-action' onClick={() => keyActions.current.G()}>
                    <FontAwesomeIcon icon={faAnglesDown} />
                  </button>
                </Tooltip>
              </span>
            </div>
            <div className='ft-log-side-body'>
              {settings.tab === 'problems' ? (
                problemCount === 0 ? (
                  <Text size='sm' c='dimmed' className='ft-log-problems-empty'>
                    {t('logs.noProblems', {})}
                  </Text>
                ) : (
                  <>
                    {findings.map((finding, index) => {
                      const cursor = cursors[finding.key] ?? -1;
                      const selected = selectedProblem ? selectedProblem === finding.key : index === 0;
                      const values = hintValues(finding, t('logs.hints.olderJava', {}));
                      return (
                        <div
                          key={finding.key}
                          className={classNames('ft-log-problem-wrap', selected && 'ft-log-problem-selected')}
                        >
                          <button
                            type='button'
                            className={classNames('ft-log-problem', `ft-log-finding-${finding.hint.severity}`)}
                            onClick={() => {
                              const next = (cursor + 1) % finding.entries.length;
                              setCursors({ ...cursors, [finding.key]: next });
                              setSelectedProblem(finding.key);
                              jumpTo(finding.entries[next]);
                            }}
                          >
                            <FontAwesomeIcon
                              icon={SEVERITY_ICONS[finding.hint.severity]}
                              className='ft-log-problem-icon'
                            />
                            <span className='ft-log-problem-text'>
                              <span className='ft-log-finding-title'>
                                {t(`logs.hints.${finding.hint.id}.title`, values as never)}
                              </span>
                              {selected && (
                                <span className='ft-log-finding-text'>
                                  {t(`logs.hints.${finding.hint.id}.text`, values as never)}
                                </span>
                              )}
                              {cursor >= 0 && finding.entries.length > 1 && (
                                <span className='ft-log-problem-meta'>
                                  {t('logs.occurrence', { index: cursor + 1, count: finding.entries.length })}
                                </span>
                              )}
                            </span>
                            {finding.entries.length > 1 && (
                              <span className='ft-log-problem-count'>×{finding.entries.length}</span>
                            )}
                          </button>
                        </div>
                      );
                    })}
                    {findings.length > 0 && otherProblems.length > 0 && (
                      <div className='ft-log-side-heading'>{t('logs.otherProblems', {})}</div>
                    )}
                    {otherProblems.slice(0, 300).map((problem) => {
                      const cursor = cursors[problem.key] ?? -1;
                      return (
                        <div
                          key={problem.key}
                          className={classNames(
                            'ft-log-problem-wrap',
                            selectedProblem === problem.key && 'ft-log-problem-selected',
                          )}
                        >
                          <button
                            type='button'
                            className={classNames('ft-log-problem', `ft-log-problem-${filterLevel(problem.level)}`)}
                            onClick={() => {
                              const next = (cursor + 1) % problem.entries.length;
                              setCursors({ ...cursors, [problem.key]: next });
                              setSelectedProblem(problem.key);
                              jumpTo(problem.entries[next]);
                            }}
                          >
                            <FontAwesomeIcon
                              icon={problem.level === 'warn' ? faTriangleExclamation : faCircleExclamation}
                              className='ft-log-problem-icon'
                            />
                            <span className='ft-log-problem-text'>
                              <span className='ft-log-problem-title'>{problem.title}</span>
                              {(problem.culprit || (cursor >= 0 && problem.entries.length > 1)) && (
                                <span className='ft-log-problem-meta'>
                                  {problem.culprit && (
                                    <span className='ft-log-badge ft-log-badge-culprit'>{problem.culprit}</span>
                                  )}
                                  {cursor >= 0 && problem.entries.length > 1 && (
                                    <span>
                                      {t('logs.occurrence', { index: cursor + 1, count: problem.entries.length })}
                                    </span>
                                  )}
                                </span>
                              )}
                            </span>
                            {problem.entries.length > 1 && (
                              <span className='ft-log-problem-count'>×{problem.entries.length}</span>
                            )}
                          </button>
                        </div>
                      );
                    })}
                  </>
                )
              ) : (
                <Overview insights={insights} onJump={jumpTo} onSearch={searchFor} />
              )}
            </div>
          </aside>
        )}
      </div>

      <div className='ft-log-footer'>
        <span>{tItem('logEntry', entries.length)}</span>
        {filtered && <span>{t('logs.shown', { count: visible.length.toLocaleString() })}</span>}
        <span>{formatBytes(loaded.total)}</span>
        <span className='ft-log-footer-format'>{(formatId === 'auto' ? detected : formatById(formatId)).name}</span>
        {follow && (
          <span className='ft-log-live'>
            <span className='ft-log-live-dot' />
            {t('logs.following', {})}
          </span>
        )}
      </div>
    </div>
  );
}

function Overview({
  insights,
  onJump,
  onSearch,
}: {
  insights: ReturnType<typeof buildInsights>;
  onJump: (id: number) => void;
  onSearch: (text: string) => void;
}) {
  const { t } = useExtTranslations();
  const { sessions, players, lag, culprits, commands, sources, first, last } = insights;
  return (
    <div className='ft-log-overview'>
      {first && (
        <Text size='xs' c='dimmed'>
          {t('logs.stats.span', { from: first.time ?? `#${first.line}`, to: last?.time ?? `#${last?.line}` })}
        </Text>
      )}

      {insights.minecraft && sessions.length > 0 && (
        <section>
          <h4>{t('logs.stats.sessions', {})}</h4>
          {sessions.map((session) => {
            return (
              <button
                key={session.start}
                type='button'
                className='ft-log-stat-row'
                onClick={() => onJump(session.start)}
              >
                <span className={classNames('ft-log-session-dot', `ft-log-session-${session.ending}`)} />
                <span className='ft-log-stat-main'>
                  <span>
                    {session.version || session.startup !== undefined
                      ? t('logs.stats.started', { time: session.startedAt })
                      : t('logs.stats.midRun', {})}
                    {session.startup !== undefined && `, ${t('logs.stats.startup', { seconds: session.startup })}`}
                  </span>
                  <span className='ft-log-stat-sub'>
                    {t(`logs.stats.${session.ending}`, {})}
                    {session.version && ` · ${t('logs.stats.version', { version: session.version })}`}
                    {session.errors > 0 && ` · ${t('logs.stats.errorsInRun', { count: session.errors })}`}
                  </span>
                </span>
              </button>
            );
          })}
        </section>
      )}

      {insights.minecraft && (
        <section>
          <h4>{t('logs.stats.lag', {})}</h4>
          {lag.count ? (
            <button type='button' className='ft-log-stat-row' onClick={() => onSearch("Can't keep up")}>
              <span className='ft-log-stat-main'>
                {t('logs.stats.lagSummary', { count: lag.count, seconds: (lag.worstMs / 1000).toFixed(1) })}
              </span>
            </button>
          ) : (
            <Text size='xs' c='dimmed'>
              {t('logs.stats.noLag', {})}
            </Text>
          )}
        </section>
      )}

      {culprits.length > 0 && (
        <section>
          <h4>{t('logs.stats.culprits', {})}</h4>
          {culprits.slice(0, 10).map((culprit) => (
            <button key={culprit.name} type='button' className='ft-log-stat-row' onClick={() => onJump(culprit.first)}>
              <span className='ft-log-badge ft-log-badge-culprit'>{culprit.name}</span>
              <span className='ft-log-stat-count'>×{culprit.count}</span>
            </button>
          ))}
        </section>
      )}

      {players.length > 0 && (
        <section>
          <h4>{t('logs.stats.players', {})}</h4>
          <Text size='xs' c='dimmed'>
            {t('logs.stats.playerSummary', { players: players.length, joins: insights.joins })}
          </Text>
          {players.slice(0, 12).map((player) => (
            <button key={player.name} type='button' className='ft-log-stat-row' onClick={() => onSearch(player.name)}>
              <span className='ft-log-stat-main'>
                <span>{player.name}</span>
                <span className='ft-log-stat-sub'>
                  {t('logs.stats.playerRow', { joins: player.joins, chat: player.chat, commands: player.commands })}
                </span>
              </span>
            </button>
          ))}
        </section>
      )}

      {commands.length > 0 && (
        <section>
          <h4>{t('logs.stats.commands', {})}</h4>
          {commands.map(([command, count]) => (
            <button key={command} type='button' className='ft-log-stat-row' onClick={() => onSearch(command)}>
              <code>{command}</code>
              <span className='ft-log-stat-count'>×{count}</span>
            </button>
          ))}
        </section>
      )}

      {sources.length > 0 && !insights.minecraft && (
        <section>
          <h4>{t('logs.stats.sources', {})}</h4>
          {sources.map(([source, count]) => (
            <button key={source} type='button' className='ft-log-stat-row' onClick={() => onSearch(source)}>
              <span className='ft-log-stat-main'>{source}</span>
              <span className='ft-log-stat-count'>×{count.toLocaleString()}</span>
            </button>
          ))}
        </section>
      )}
    </div>
  );
}
