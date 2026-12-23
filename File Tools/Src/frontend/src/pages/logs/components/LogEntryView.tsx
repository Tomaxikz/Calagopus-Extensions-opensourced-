import {
  faCheck,
  faChevronDown,
  faChevronRight,
  faCopy,
  faLightbulb,
  faLink,
  faLocationCrosshairs,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import classNames from 'classnames';
import { memo, type ReactNode, useState } from 'react';
import Tooltip from '@/elements/overlays/Tooltip.tsx';
import type { Hint } from '../lib/hints.ts';
import type { LogEntry } from '../lib/parse.ts';
import { useExtTranslations } from '../../../translations.ts';
import { stripStyles, styleRuns } from '../lib/styles.ts';
import { type FrameRow, readableFrames, type TraceBlock, type TraceFrame, type TraceInfo } from '../lib/traces.ts';

const URL_PATTERN = /\bhttps?:\/\/[^\s"'<>)\]]+/g;

function highlight(text: string, matcher: RegExp | null, keyBase: string): ReactNode[] {
  if (!matcher || !text) {
    return [text];
  }

  const out: ReactNode[] = [];
  let last = 0;
  matcher.lastIndex = 0;
  for (const match of text.matchAll(matcher)) {
    const index = match.index ?? 0;
    if (!match[0]) {
      break;
    }

    if (index > last) {
      out.push(text.slice(last, index));
    }
    out.push(
      <mark key={`${keyBase}-${index}`} className='ft-log-mark'>
        {match[0]}
      </mark>,
    );
    last = index + match[0].length;
  }
  if (last < text.length) {
    out.push(text.slice(last));
  }

  return out;
}

export function RichText({ text, matcher }: { text: string; matcher: RegExp | null }) {
  const runs = styleRuns(text);
  return (
    <>
      {runs.map((run, runIndex) => {
        const pieces: ReactNode[] = [];
        let last = 0;
        URL_PATTERN.lastIndex = 0;
        for (const match of run.text.matchAll(URL_PATTERN)) {
          const index = match.index ?? 0;
          if (index > last) {
            pieces.push(...highlight(run.text.slice(last, index), matcher, `${runIndex}-${last}`));
          }
          pieces.push(
            <a
              key={`${runIndex}-url-${index}`}
              href={match[0]}
              target='_blank'
              rel='noopener noreferrer'
              className='ft-log-link'
            >
              {highlight(match[0], matcher, `${runIndex}-u${index}`)}
            </a>,
          );
          last = index + match[0].length;
        }
        if (last < run.text.length) {
          pieces.push(...highlight(run.text.slice(last), matcher, `${runIndex}-${last}`));
        }
        const styled = run.color || run.background || run.bold || run.italic || run.underline || run.strike || run.dim;
        if (!styled) {
          return <span key={runIndex}>{pieces}</span>;
        }

        return (
          <span
            key={runIndex}
            style={{
              color: run.color,
              background: run.background,
              fontWeight: run.bold ? 700 : undefined,
              fontStyle: run.italic ? 'italic' : undefined,
              textDecoration:
                [run.underline && 'underline', run.strike && 'line-through'].filter(Boolean).join(' ') || undefined,
              opacity: run.dim ? 0.7 : undefined,
            }}
          >
            {pieces}
          </span>
        );
      })}
    </>
  );
}

function FrameMethod({ frame }: { frame: TraceFrame }) {
  const parts = frame.method.split('.');
  if (parts.length < 3 || frame.method.includes('::')) {
    return <span className='ft-log-frame-class'>{frame.method}</span>;
  }

  const method = parts.pop();
  const type = parts.pop();
  return (
    <>
      <span className='ft-log-frame-package'>{parts.join('.')}.</span>
      <span className='ft-log-frame-class'>{type}</span>
      <span className='ft-log-frame-name'>.{method}</span>
    </>
  );
}

function Frame({ frame }: { frame: TraceFrame }) {
  return (
    <div className={classNames('ft-log-frame', `ft-log-frame-${frame.kind}`)} title={frame.raw}>
      <span className='ft-log-frame-at'>at </span>
      <FrameMethod frame={frame} />
      {(frame.file || frame.line) && (
        <span className='ft-log-frame-file'>
          {' '}
          ({frame.file ?? '?'}
          {frame.line ? `:${frame.line}` : ''})
        </span>
      )}
      {frame.origin && frame.origin !== '?:?' && frame.origin !== '?' && (
        <span className='ft-log-frame-origin'>{frame.origin.replace(/:(?:\?|git-[\w.-]+)$/, '')}</span>
      )}
      {frame.mixin && <span className='ft-log-frame-origin'>mixin {frame.mixin}</span>}
    </div>
  );
}

function Fold({ row, onOpen }: { row: Extract<FrameRow, { kind: 'fold' }>; onOpen: () => void }) {
  const { t } = useExtTranslations();
  return (
    <button type='button' className='ft-log-fold' onClick={onOpen}>
      <FontAwesomeIcon icon={faChevronRight} />
      {t('logs.trace.framesIn', { count: row.frames.length, groups: row.groups.join(', ') })}
    </button>
  );
}

function Block({
  block,
  isRoot,
  showAll,
  showRootBadge,
  showHeader,
}: {
  block: TraceBlock;
  isRoot: boolean;
  showAll: boolean;
  showRootBadge: boolean;
  showHeader: boolean;
}) {
  const { t } = useExtTranslations();
  const [opened, setOpened] = useState<Set<number>>(() => new Set());
  const rows: FrameRow[] = showAll
    ? block.frames.map((frame, index) => ({ kind: 'frame', frame, index }))
    : readableFrames(block.frames);

  const relation =
    block.relation === 'caused'
      ? t('logs.trace.caused', {})
      : block.relation === 'suppressed'
        ? t('logs.trace.suppressed', {})
        : block.relation === 'during'
          ? t('logs.trace.during', {})
          : null;

  return (
    <div className={classNames('ft-log-block', isRoot && 'ft-log-block-root')}>
      {showHeader && (block.type || block.message) && (
        <div className='ft-log-block-header'>
          {relation && <span className='ft-log-block-relation'>{relation}</span>}
          {block.type && <span className='ft-log-block-type'>{block.type}</span>}
          {block.message && (
            <span className='ft-log-block-message'>{block.type ? `: ${block.message}` : block.message}</span>
          )}
          {isRoot && showRootBadge && (
            <span className='ft-log-badge ft-log-badge-root'>{t('logs.trace.rootCause', {})}</span>
          )}
        </div>
      )}
      {rows.map((row) =>
        row.kind === 'frame' ? (
          <Frame key={row.index} frame={row.frame} />
        ) : opened.has(row.start) ? (
          row.frames.map((frame, offset) => <Frame key={row.start + offset} frame={frame} />)
        ) : (
          <Fold key={`fold-${row.start}`} row={row} onOpen={() => setOpened(new Set(opened).add(row.start))} />
        ),
      )}
      {block.omitted > 0 && <div className='ft-log-shared'>{t('logs.trace.shared', { count: block.omitted })}</div>}
    </div>
  );
}

export function TraceView({ trace, rootFirst }: { trace: TraceInfo; rootFirst: boolean }) {
  const { t } = useExtTranslations();
  const [showAll, setShowAll] = useState(false);
  const order = trace.blocks.map((_, index) => index);
  if (rootFirst && trace.rootIndex !== 0) {
    order.splice(order.indexOf(trace.rootIndex), 1);
    order.unshift(trace.rootIndex);
  }

  const root = trace.blocks[trace.rootIndex];
  const anchor = root.frames.find((frame) => frame.kind === 'app');
  return (
    <div className='ft-log-trace'>
      <div className='ft-log-trace-summary'>
        <span className='ft-log-trace-type'>{(root.type || trace.language).split('.').pop()}</span>
        {trace.culprit && (
          <span className='ft-log-badge ft-log-badge-culprit'>
            {t('logs.trace.likelyFrom', {
              name: trace.culprit.version ? `${trace.culprit.name} ${trace.culprit.version}` : trace.culprit.name,
            })}
          </span>
        )}
        {anchor && (
          <span className='ft-log-trace-anchor'>
            {anchor.method.split(/\.|::/).slice(-2).join('.')}
            {anchor.line ? ` (${anchor.file ?? ''}:${anchor.line})` : ''}
          </span>
        )}
        <button type='button' className='ft-log-trace-toggle' onClick={() => setShowAll(!showAll)}>
          {showAll ? t('logs.trace.importantFrames', {}) : t('logs.trace.allFrames', {})}
        </button>
      </div>
      {trace.context.length > 1 && (
        <div className='ft-log-detail'>
          {trace.context.slice(1).map((line, index) => (
            <div key={index}>{line}</div>
          ))}
        </div>
      )}
      {order.map((index) => (
        <Block
          key={index}
          block={trace.blocks[index]}
          isRoot={index === trace.rootIndex}
          showAll={showAll}
          showRootBadge={trace.blocks.length > 1}
          showHeader={trace.blocks.length > 1 || trace.context.length > 0}
        />
      ))}
    </div>
  );
}

const DETAIL_PREVIEW = 4;

function Detail({ lines, matcher }: { lines: string[]; matcher: RegExp | null }) {
  const { tItem, t } = useExtTranslations();
  const [all, setAll] = useState(false);
  const shown = all ? lines : lines.slice(0, DETAIL_PREVIEW);
  return (
    <div className='ft-log-detail'>
      {shown.map((line, index) => (
        <div key={index}>
          <RichText text={line} matcher={matcher} />
        </div>
      ))}
      {lines.length > DETAIL_PREVIEW && (
        <button type='button' className='ft-log-more' onClick={() => setAll(!all)}>
          {all
            ? t('logs.fewerLines', {})
            : t('logs.showLines', { count: tItem('logMoreLine', lines.length - DETAIL_PREVIEW) })}
        </button>
      )}
    </div>
  );
}

export function HintCard({ hint }: { hint: Hint }) {
  const { t } = useExtTranslations();
  const values = { ...hint.values };
  if (hint.id === 'javaVersion') {
    values.current = values.current ? `Java ${values.current}` : t('logs.hints.olderJava', {});
    values.name ||= 'The server';
  }

  return (
    <div className='ft-log-hint'>
      <FontAwesomeIcon icon={faLightbulb} className='ft-log-hint-icon' />
      <div>
        <div className='ft-log-hint-title'>{t(`logs.hints.${hint.id}.title`, values as never)}</div>
        <div className='ft-log-hint-text'>{t(`logs.hints.${hint.id}.text`, values as never)}</div>
      </div>
    </div>
  );
}

export interface LogEntryViewProps {
  entry: LogEntry;
  matcher: RegExp | null;
  showThread: boolean;
  showLineNumbers: boolean;
  rootFirst: boolean;
  flash: boolean;
  filtered: boolean;
  hint: Hint | null;
  repeat?: { count: number; last: LogEntry };
  onCopy: (entry: LogEntry) => Promise<void>;
  onCopyLink?: (entry: LogEntry) => Promise<void>;
  onShowInContext: (entry: LogEntry) => void;
  onFilterSource: (source: string) => void;
  onFilterThread: (thread: string) => void;
  onExpandRepeat: (entry: LogEntry) => void;
}

export const LogEntryView = memo(function LogEntryView({
  entry,
  matcher,
  showThread,
  showLineNumbers,
  rootFirst,
  flash,
  filtered,
  hint,
  repeat,
  onCopy,
  onCopyLink,
  onShowInContext,
  onFilterSource,
  onFilterThread,
  onExpandRepeat,
}: LogEntryViewProps) {
  const { t } = useExtTranslations();
  const [collapsed, setCollapsed] = useState(false);
  const [copied, setCopied] = useState<'text' | 'link' | null>(null);
  const [showHint, setShowHint] = useState(false);
  const flashCopied = (kind: 'text' | 'link') => {
    setCopied(kind);
    setTimeout(() => setCopied(null), 1500);
  };
  const hasMore = entry.detail.length > 0 || !!entry.fields;
  const level = entry.level === 'fatal' ? 'error' : entry.level;
  return (
    <div
      className={classNames(
        'ft-log-entry',
        `ft-log-entry-${entry.level}`,
        entry.source === 'section' && 'ft-log-entry-section',
        flash && 'ft-log-entry-flash',
      )}
    >
      <div className='ft-log-head'>
        <button
          type='button'
          className={classNames('ft-log-toggle', !hasMore && 'ft-log-toggle-empty')}
          tabIndex={hasMore ? 0 : -1}
          aria-hidden={!hasMore}
          onClick={() => hasMore && setCollapsed(!collapsed)}
        >
          {hasMore && <FontAwesomeIcon icon={collapsed ? faChevronRight : faChevronDown} />}
        </button>
        {showLineNumbers && <span className='ft-log-line'>{entry.line}</span>}
        {entry.time && (
          <span className='ft-log-time' title={entry.thread}>
            {entry.time}
          </span>
        )}
        {entry.level !== 'none' && (
          <span className={classNames('ft-log-level', `ft-log-level-${level}`)}>
            {entry.level === 'fatal' ? 'FATAL' : entry.level.toUpperCase()}
          </span>
        )}
        {showThread && entry.thread && (
          <button
            type='button'
            className='ft-log-thread'
            title={t('logs.filterThread', { name: entry.thread })}
            onClick={() => onFilterThread(entry.thread ?? '')}
          >
            {entry.thread}
          </button>
        )}
        {entry.source && entry.source !== 'section' && (
          <button
            type='button'
            className='ft-log-source'
            title={t('logs.filterSource', { name: entry.source })}
            onClick={() => onFilterSource(entry.source ?? '')}
          >
            {entry.source}
          </button>
        )}
        <span className='ft-log-message'>
          <RichText text={entry.message} matcher={matcher} />
          {repeat && repeat.count > 1 && (
            <button
              type='button'
              className='ft-log-repeat'
              title={t('logs.repeated', { count: repeat.count, time: repeat.last.time ?? `#${repeat.last.line}` })}
              onClick={() => onExpandRepeat(entry)}
            >
              ×{repeat.count.toLocaleString()}
            </button>
          )}
          {hint && (
            <button
              type='button'
              className={classNames('ft-log-why', showHint && 'ft-log-why-on')}
              onClick={() => setShowHint(!showHint)}
            >
              <FontAwesomeIcon icon={faLightbulb} />
              {t('logs.why', {})}
            </button>
          )}
        </span>
        <span className='ft-log-actions'>
          {onCopyLink && (
            <Tooltip label={copied === 'link' ? t('logs.linkCopied', {}) : t('logs.copyLink', {})}>
              <button
                type='button'
                className='ft-log-action'
                onClick={() => onCopyLink(entry).then(() => flashCopied('link'))}
              >
                <FontAwesomeIcon icon={copied === 'link' ? faCheck : faLink} />
              </button>
            </Tooltip>
          )}
          {filtered && (
            <Tooltip label={t('logs.showInContext', {})}>
              <button type='button' className='ft-log-action' onClick={() => onShowInContext(entry)}>
                <FontAwesomeIcon icon={faLocationCrosshairs} />
              </button>
            </Tooltip>
          )}
          <Tooltip label={copied === 'text' ? t('logs.copied', {}) : t('logs.copy', {})}>
            <button
              type='button'
              className='ft-log-action'
              onClick={() => onCopy(entry).then(() => flashCopied('text'))}
            >
              <FontAwesomeIcon icon={copied === 'text' ? faCheck : faCopy} />
            </button>
          </Tooltip>
        </span>
      </div>
      {hint && showHint && (
        <div className='ft-log-body'>
          <HintCard hint={hint} />
        </div>
      )}
      {hasMore && !collapsed && (
        <div className='ft-log-body'>
          {entry.fields && (
            <div className='ft-log-fields'>
              {Object.entries(entry.fields).map(([key, value]) => (
                <span key={key} className='ft-log-field'>
                  <span className='ft-log-field-key'>{key}</span>={value}
                </span>
              ))}
            </div>
          )}
          {entry.trace ? (
            <TraceView trace={entry.trace} rootFirst={rootFirst} />
          ) : (
            entry.detail.length > 0 && <Detail lines={entry.detail} matcher={matcher} />
          )}
        </div>
      )}
    </div>
  );
});

export const plainText = (entry: LogEntry) =>
  [entry.source, entry.thread, stripStyles(entry.message), ...entry.detail.map(stripStyles)].filter(Boolean).join('\n');
