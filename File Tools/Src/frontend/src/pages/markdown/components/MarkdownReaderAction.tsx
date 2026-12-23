import type { FileEditorStringContentProps } from 'shared/src/registries/pages/server/files';
import {
  faBold,
  faCode,
  faFileCode,
  faFloppyDisk,
  faHeading,
  faItalic,
  faLink,
  faList,
  faListCheck,
  faListOl,
  faListUl,
  faMinus,
  faQuoteLeft,
  faStrikethrough,
  faTable,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import classNames from 'classnames';
import {
  type KeyboardEvent,
  useCallback,
  useDeferredValue,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createSearchParams, Navigate, useNavigate } from 'react-router';
import type { OnMount } from '@/lib/editor/monacoLoader.ts';
import { httpErrorToHuman } from '@/api/axios.ts';
import saveFileContent from '@/api/server/files/saveFileContent.ts';
import ActionIcon from '@/elements/buttons/ActionIcon.tsx';
import Button from '@/elements/buttons/Button.tsx';
import MonacoEditor from '@/elements/editors/MonacoEditor.tsx';
import SegmentedControl from '@/elements/layout/SegmentedControl.tsx';
import Menu from '@/elements/overlays/Menu.tsx';
import Tooltip from '@/elements/overlays/Tooltip.tsx';
import Text from '@/elements/typography/Text.tsx';
import { useServerCan } from '@/plugins/usePermissions.ts';
import { useToast } from '@/providers/ToastProvider.tsx';
import { useFileManager } from '@/stores/fileManager.ts';
import { useServerStore } from '@/stores/server.ts';
import { MARKDOWN_SNIPPET } from '../../../parts/fileTools.ts';
import PartTextMenu from '../../../shared/components/PartTextMenu.tsx';
import { usePageDraft } from '../../../shared/hooks/usePageDraft.ts';
import { useExtTranslations } from '../../../translations.ts';
import { ToolButton, ToolGroup } from '../../documents/components/FormatControls.tsx';
import { editorUrl } from '../../providerEditor/providers.ts';
import {
  basename,
  codeFence,
  dirname,
  insertBlock,
  insertLink,
  linkAction,
  prefixLines,
  setHeading,
  type TextChange,
  textStats,
  toggleTask,
  wrapSelection,
} from '../lib/markdown.ts';
import MarkdownView from './MarkdownView.tsx';

type Mode = 'read' | 'split' | 'edit';
type CodeEditor = Parameters<OnMount>[0];

const MODE_KEY = 'ft-md-mode';
const CONTENTS_KEY = 'ft-md-contents';

const readSetting = (key: string) => {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
};

const writeSetting = (key: string, value: string) => {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    void 0;
  }
};

interface Heading {
  id: string;
  text: string;
  level: number;
}

export default function MarkdownReaderAction(props: FileEditorStringContentProps) {
  const { content: text, setDirty, readOnly, context } = props;
  const { t } = useExtTranslations();
  const { addToast } = useToast();
  const navigate = useNavigate();
  const server = useServerStore((state) => state.server);
  const canSave = useServerCan('files.update');
  const editorFontSize = useFileManager((state) => state.editorFontSize);
  const writable = !readOnly && canSave;
  const path = context?.path ?? '';
  const directory = context?.directory ?? dirname(path);

  const inline = context?.surface === 'inline';
  const modelId = useId();
  const hostRef = useRef<HTMLDivElement>(null);
  const [saving, setSaving] = useState(false);
  const { edit: setText, dirty, pending } = usePageDraft(server.uuid, props, saving);
  const [mode, setModeState] = useState<Mode>(() => {
    const stored = readSetting(MODE_KEY);
    return stored === 'split' || stored === 'edit' ? stored : 'read';
  });
  const [showContents, setShowContents] = useState(() => readSetting(CONTENTS_KEY) !== '0');
  const [headings, setHeadings] = useState<Heading[]>([]);
  const [activeHeading, setActiveHeading] = useState('');
  const shown = useDeferredValue(text);
  const previewRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<CodeEditor | null>(null);
  const modeRef = useRef(mode);
  modeRef.current = mode;

  const setMode = (next: Mode) => {
    setModeState(next);
    writeSetting(MODE_KEY, next);
  };

  const toggleContents = () => {
    setShowContents((current) => {
      writeSetting(CONTENTS_KEY, current ? '0' : '1');
      return !current;
    });
  };

  const save = async () => {
    if (!path || !writable || saving || !dirty) {
      return;
    }
    if (inline) {
      const tab = hostRef.current?.closest('[data-file-manager-editor-content]')?.parentElement;
      const saveIcon = tab?.querySelector(
        ':scope > [data-file-manager-editor-header] button svg[data-icon="floppy-disk"]',
      );
      saveIcon?.closest('button')?.click();
      return;
    }

    setSaving(true);

    try {
      await saveFileContent(server.uuid, path, text);
      setDirty(false);
      addToast(t('documents.savedToast', {}), 'success');
    } catch (error) {
      addToast(httpErrorToHuman(error), 'error');
    } finally {
      setSaving(false);
    }
  };
  const saveRef = useRef(save);
  saveRef.current = save;

  const openPath = useCallback(
    (target: string) => {
      const name = basename(target);
      const folder = name ? dirname(target) : target.replace(/\/$/, '') || '/';
      const base = `/server/${server.uuidShort}/files`;
      const action = linkAction(name);
      if (!action) {
        navigate(`${base}?${createSearchParams({ directory: folder })}`);
      } else {
        navigate(`${base}/${action}?${createSearchParams({ directory: folder, file: name })}`);
      }
    },
    [navigate, server.uuidShort],
  );

  const openInCodeEditor = () => {
    if (!context || dirty || saving) {
      return;
    }

    navigate(editorUrl(server.uuidShort, path, context.params));
  };

  const edit = (change: (value: string, start: number, end: number) => TextChange) => {
    const editor = editorRef.current;
    const model = editor?.getModel();
    const selection = editor?.getSelection();
    if (!editor || !model || !selection || !writable) {
      return;
    }

    const start = model.getOffsetAt(selection.getStartPosition());
    const end = model.getOffsetAt(selection.getEndPosition());
    const result = change(model.getValue(), start, end);
    const from = model.getPositionAt(result.from);
    const to = model.getPositionAt(result.to);
    editor.pushUndoStop();
    editor.executeEdits('ft-markdown', [
      {
        range: {
          startLineNumber: from.lineNumber,
          startColumn: from.column,
          endLineNumber: to.lineNumber,
          endColumn: to.column,
        },
        text: result.insert,
        forceMoveMarkers: true,
      },
    ]);
    editor.pushUndoStop();
    const selectStart = model.getPositionAt(result.selectStart);
    const selectEnd = model.getPositionAt(result.selectEnd);
    editor.setSelection({
      selectionStartLineNumber: selectStart.lineNumber,
      selectionStartColumn: selectStart.column,
      positionLineNumber: selectEnd.lineNumber,
      positionColumn: selectEnd.column,
    });
    editor.focus();
  };
  const editRef = useRef(edit);
  editRef.current = edit;

  const placeholder = t('markdown.placeholders.text', {});
  const shortcuts = {
    bold: () => edit((value, start, end) => wrapSelection(value, start, end, '**', placeholder)),
    italic: () => edit((value, start, end) => wrapSelection(value, start, end, '_', placeholder)),
    strike: () => edit((value, start, end) => wrapSelection(value, start, end, '~~', placeholder)),
    code: () => edit(codeFence),
    link: () => edit((value, start, end) => insertLink(value, start, end, placeholder)),
    heading: (level: number) => edit((value, start, end) => setHeading(value, start, end, level)),
    quote: () => edit((value, start, end) => prefixLines(value, start, end, () => '> ', /^(\s*)>\s?/)),
    bullets: () => edit((value, start, end) => prefixLines(value, start, end, () => '- ', /^(\s*)[-*+]\s+(?!\[)/)),
    numbers: () =>
      edit((value, start, end) => prefixLines(value, start, end, (index) => `${index + 1}. `, /^(\s*)\d+[.)]\s+/)),
    tasks: () =>
      edit((value, start, end) => prefixLines(value, start, end, () => '- [ ] ', /^(\s*)[-*+]\s+\[[ xX]\]\s+/)),

    table: () => {
      const column = t('markdown.placeholders.column', {});
      const block = `| ${column} | ${column} |\n| --- | --- |\n|  |  |`;
      edit((value, start, end) => insertBlock(value, start, end, block, [2, 2 + column.length]));
    },

    rule: () => edit((value, start, end) => insertBlock(value, start, end, '---')),
  };

  const onMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => saveRef.current());
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyB, () =>
      editRef.current((value, start, end) => wrapSelection(value, start, end, '**', placeholder)),
    );
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyI, () =>
      editRef.current((value, start, end) => wrapSelection(value, start, end, '_', placeholder)),
    );
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyK, () =>
      editRef.current((value, start, end) => insertLink(value, start, end, placeholder)),
    );
    editor.onDidScrollChange(() => {
      const preview = previewRef.current;
      if (modeRef.current !== 'split' || !preview) {
        return;
      }

      const top = editor.getVisibleRanges()[0]?.startLineNumber ?? 1;
      const blocks = Array.from(preview.querySelectorAll<HTMLElement>('[data-line]'));
      let before: HTMLElement | null = null;
      let after: HTMLElement | null = null;
      for (const block of blocks) {
        if (Number(block.dataset.line) <= top) {
          before = block;
        } else {
          after = block;
          break;
        }
      }
      if (!before) {
        preview.scrollTop = 0;
        return;
      }

      const startLine = Number(before.dataset.line);
      const endLine = after ? Number(after.dataset.line) : startLine + 1;
      const startTop = before.offsetTop;
      const endTop = after ? after.offsetTop : startTop + before.offsetHeight;
      const ratio = Math.min(1, Math.max(0, (top - startLine) / Math.max(1, endLine - startLine)));
      preview.scrollTop = startTop + (endTop - startTop) * ratio - 8;
    });
  };

  useLayoutEffect(() => {
    const preview = previewRef.current;
    if (!preview) {
      return;
    }

    const list = Array.from(
      preview.querySelectorAll<HTMLElement>('.ft-md-body > h1, .ft-md-body > h2, .ft-md-body > h3, .ft-md-body > h4'),
    ).map((element) => ({ id: element.id, text: element.textContent ?? '', level: Number(element.tagName[1]) }));
    setHeadings((current) => (JSON.stringify(current) === JSON.stringify(list) ? current : list));
  }, [shown, mode]);

  useEffect(() => {
    const preview = previewRef.current;
    if (!preview || mode !== 'read') {
      return;
    }

    const onScroll = () => {
      let current = '';
      for (const heading of headings) {
        const element = preview.querySelector<HTMLElement>(`[id="${CSS.escape(heading.id)}"]`);
        if (element && element.offsetTop - preview.offsetTop <= preview.scrollTop + 24) {
          current = heading.id;
        }
      }

      setActiveHeading(current);
    };
    onScroll();
    preview.addEventListener('scroll', onScroll, { passive: true });

    return () => preview.removeEventListener('scroll', onScroll);
  }, [headings, mode]);

  const stats = useMemo(() => textStats(shown), [shown]);
  const minLevel = headings.length ? Math.min(...headings.map((heading) => heading.level)) : 1;
  const contentsVisible = mode === 'read' && showContents && headings.length >= 2;
  const onToggleTask = writable ? (line: number) => setText(toggleTask(text, line)) : undefined;

  if (pending && !dirty && context) {
    return <Navigate to={editorUrl(server.uuidShort, path, context.params)} replace />;
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!event.defaultPrevented && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      event.stopPropagation();
      save();
    }
  };

  const formatBar = writable && mode !== 'read' && (
    <>
      <ToolGroup>
        <Menu position='bottom-start' shadow='md' returnFocus={false}>
          <Menu.Target>
            <Tooltip label={t('markdown.heading', {})}>
              <ActionIcon variant='subtle' color='gray' size='md'>
                <FontAwesomeIcon icon={faHeading} />
              </ActionIcon>
            </Tooltip>
          </Menu.Target>
          <Menu.Dropdown>
            {[1, 2, 3, 4].map((level) => (
              <Menu.Item key={level} onClick={() => shortcuts.heading(level)}>
                <span className={`ft-md-menu-h${level}`}>{t('markdown.headingLevel', { level })}</span>
              </Menu.Item>
            ))}
            <Menu.Item onClick={() => shortcuts.heading(0)}>{t('markdown.normalText', {})}</Menu.Item>
          </Menu.Dropdown>
        </Menu>
        <ToolButton label={t('markdown.bold', {})} icon={faBold} onClick={shortcuts.bold} />
        <ToolButton label={t('markdown.italic', {})} icon={faItalic} onClick={shortcuts.italic} />
        <ToolButton label={t('documents.format.strike', {})} icon={faStrikethrough} onClick={shortcuts.strike} />
        <ToolButton label={t('markdown.code', {})} icon={faCode} onClick={shortcuts.code} />
        <ToolButton label={t('markdown.link', {})} icon={faLink} onClick={shortcuts.link} />
      </ToolGroup>
      <ToolGroup>
        <ToolButton label={t('markdown.quote', {})} icon={faQuoteLeft} onClick={shortcuts.quote} />
        <ToolButton label={t('markdown.bullets', {})} icon={faListUl} onClick={shortcuts.bullets} />
        <ToolButton label={t('markdown.numbers', {})} icon={faListOl} onClick={shortcuts.numbers} />
        <ToolButton label={t('markdown.tasks', {})} icon={faListCheck} onClick={shortcuts.tasks} />
        <ToolButton label={t('markdown.table', {})} icon={faTable} onClick={shortcuts.table} />
        <PartTextMenu
          part={MARKDOWN_SNIPPET}
          label={t('markdown.insertSnippet', {})}
          onChoose={(snippet) => edit((value, start, end) => insertBlock(value, start, end, snippet))}
        />
        <ToolButton label={t('markdown.rule', {})} icon={faMinus} onClick={shortcuts.rule} />
      </ToolGroup>
    </>
  );

  return (
    <div className='ft-md' onKeyDown={onKeyDown} ref={hostRef}>
      <div className='ft-format-bar'>
        <SegmentedControl
          size='xs'
          value={mode}
          onChange={(value) => setMode(value as Mode)}
          data={[
            { value: 'read', label: t('markdown.read', {}) },
            { value: 'split', label: t('markdown.split', {}) },
            { value: 'edit', label: t('markdown.edit', {}) },
          ]}
        />
        {mode === 'read' && headings.length >= 2 && (
          <span className='ft-md-contents-toggle'>
            <ToolButton
              label={t('markdown.contents', {})}
              icon={faList}
              active={showContents}
              onClick={toggleContents}
            />
          </span>
        )}
        {formatBar}
        <span className='ft-format-spacer' />
        <Tooltip label={t('markdown.codeEditor', {})}>
          <ActionIcon variant='subtle' color='gray' size='md' disabled={dirty || saving} onClick={openInCodeEditor}>
            <FontAwesomeIcon icon={faFileCode} />
          </ActionIcon>
        </Tooltip>
        {writable && !inline && (
          <Button
            size='compact-sm'
            leftSection={<FontAwesomeIcon icon={faFloppyDisk} />}
            disabled={!dirty}
            loading={saving}
            onClick={save}
          >
            {t('documents.save', {})}
          </Button>
        )}
      </div>

      <div className={classNames('ft-md-main', `ft-md-${mode}`)}>
        {mode !== 'read' && (
          <div className='ft-md-source'>
            <MonacoEditor
              height='100%'
              width='100%'
              language='markdown'
              value={text}
              path={`ft-markdown://${server.uuid}/${encodeURIComponent(modelId)}/${encodeURIComponent(path)}`}
              onChange={(value) => {
                if (writable) {
                  setText(value ?? '');
                }
              }}
              onMount={onMount}
              options={{
                readOnly: !writable,
                wordWrap: 'on',
                minimap: { enabled: false },
                fontSize: editorFontSize,
                lineNumbers: 'on',
                scrollBeyondLastLine: false,
                stickyScroll: { enabled: false },
                fixedOverflowWidgets: true,
                unicodeHighlight: { ambiguousCharacters: false },
              }}
            />
          </div>
        )}
        {mode !== 'edit' && (
          <div className='ft-md-reading'>
            {contentsVisible && (
              <nav className='ft-md-contents' aria-label={t('markdown.contents', {})}>
                <Text size='xs' c='dimmed' fw={600} className='ft-md-contents-title'>
                  {t('markdown.contents', {})}
                </Text>
                {headings.map((heading) => (
                  <button
                    key={heading.id}
                    type='button'
                    className={classNames(
                      'ft-md-contents-item',
                      heading.id === activeHeading && 'ft-md-contents-active',
                    )}
                    style={{ paddingLeft: 8 + (heading.level - minLevel) * 12 }}
                    onClick={() =>
                      previewRef.current
                        ?.querySelector(`[id="${CSS.escape(heading.id)}"]`)
                        ?.scrollIntoView({ block: 'start', behavior: 'smooth' })
                    }
                  >
                    {heading.text}
                  </button>
                ))}
              </nav>
            )}
            <div ref={previewRef} className='ft-md-preview'>
              {shown.trim() ? (
                <MarkdownView source={shown} directory={directory} onOpenPath={openPath} onToggleTask={onToggleTask} />
              ) : (
                <div className='ft-doc-message'>
                  <Text c='dimmed'>{t('markdown.empty', {})}</Text>
                  {writable && mode === 'read' && (
                    <Button size='xs' variant='default' onClick={() => setMode('split')}>
                      {t('markdown.startWriting', {})}
                    </Button>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      <div className='ft-md-footer'>
        <span>{t('markdown.stats', { words: stats.words.toLocaleString(), minutes: stats.minutes })}</span>
        {dirty && <span className='ft-sheet-unsaved'>{t('markdown.unsaved', {})}</span>}
      </div>
    </div>
  );
}
