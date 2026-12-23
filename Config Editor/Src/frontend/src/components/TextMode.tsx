import { useCallback, useState } from 'react';
import MonacoEditor from '@/elements/editors/MonacoEditor.tsx';
import Notification from '@/elements/feedback/Notification.tsx';
import Spinner from '@/elements/feedback/Spinner.tsx';
import { registerTomlLanguage } from '@/lib/editor/monaco.ts';
import type { ModeProps } from './FileEditor.tsx';
import readFileText from '../api/readFileText.ts';
import saveEditedText from '../api/saveEditedText.ts';
import { useFileActions } from '../hooks/useFileActions.ts';
import { formatFromPath } from '../lib/configEditor.ts';
import EditorHeader, { FileActions } from './EditorHeader.tsx';

const LANGUAGES = { yaml: 'yaml', json: 'json', toml: 'toml', properties: 'ini', env: 'ini' } as const;

export default function TextMode(props: ModeProps) {
  const { serverUuid, header } = props;
  const file = header.file;
  const format = formatFromPath(file);

  const [baseText, setBaseText] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [version, setVersion] = useState(0);

  const hasLoadedText = baseText !== null;
  const dirty = hasLoadedText && text !== baseText;

  const applyFile = useCallback((content: string) => {
    setBaseText(content);
    setText(content);
    setVersion((value) => value + 1);
  }, []);

  const actions = useFileActions(props, {
    saved: baseText,
    dirty,
    read: readFileText,
    onLoad: applyFile,

    async write(original) {
      await saveEditedText(serverUuid, file, original, text);

      // The user can keep typing while the submitted text is being saved.
      setBaseText(text);
    },
  });
  const { canUpdate, loading, error } = actions;

  return (
    <>
      <EditorHeader {...header} dirty={dirty} actions={<FileActions {...actions} />} />
      {error && (
        <Notification color='red' className='ce-notice'>
          {error}
        </Notification>
      )}
      {loading && !hasLoadedText && <Spinner.Centered />}
      {hasLoadedText && (
        <div className='ce-code'>
          <MonacoEditor
            key={version}
            height='100%'
            width='100%'
            defaultValue={baseText}
            language={format ? LANGUAGES[format] : 'plaintext'}
            options={{
              readOnly: !canUpdate || loading,
              stickyScroll: { enabled: false },
              minimap: { enabled: false },
              scrollBeyondLastLine: false,
              fixedOverflowWidgets: true,
              tabSize: 2,
            }}
            onMount={(editor, monaco) => {
              registerTomlLanguage(monaco);
              editor.onDidChangeModelContent(() => setText(editor.getValue()));
            }}
          />
        </div>
      )}
    </>
  );
}
