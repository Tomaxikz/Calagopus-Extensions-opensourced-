import type { FileEditorStringContentProps } from 'shared/src/registries/pages/server/files';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useServerCan } from '@/plugins/usePermissions.ts';
import type { IniField } from '../types/configEditor.ts';
import { iniFields } from '../lib/ini.ts';
import { useExtTranslations } from '../translations.ts';
import ConfigFieldEditor from './ConfigFieldEditor.tsx';

export default function IniForm({ content, setContent, dirty, setDirty, readOnly }: FileEditorStringContentProps) {
  const { t } = useExtTranslations();
  const canUpdate = useServerCan('files.update');
  const locked = readOnly || !canUpdate;

  const baseline = useRef(dirty ? undefined : content);
  useEffect(() => {
    if (!dirty) {
      baseline.current = content;
    }
  }, [content, dirty]);

  // While typing, whitespace and partial quotes are part of the active value.
  // Discard this range whenever the host supplies a different buffer.
  const [edit, setEdit] = useState<{ content: string; field: IniField }>();
  const groups = useMemo(() => {
    const parsedFields = iniFields(content, 2001);

    if (parsedFields.length > 2000) {
      return null;
    }

    const activeField = edit?.content === content ? edit.field : undefined;
    const sections = new Map<string, IniField[]>();
    for (const parsed of parsedFields) {
      const field = activeField?.id === parsed.id ? activeField : parsed;
      const section = field.path.length === 1 ? '' : field.path[0];
      const fields = sections.get(section);

      if (fields) {
        fields.push(field);
      } else {
        sections.set(section, [field]);
      }
    }

    return sections;
  }, [content, edit]);

  const setFieldValue = (field: IniField, value: string) => {
    if (locked) {
      return;
    }

    if (value === field.value) {
      return;
    }

    const next = content.slice(0, field.start) + value + content.slice(field.end);
    setEdit({ content: next, field: { ...field, value, end: field.start + value.length } });
    setDirty(next !== baseline.current);
    setContent(next);
  };

  if (!groups) {
    return <p>This file has too many fields for form editing. Open it in the text editor.</p>;
  }

  return (
    <fieldset disabled={locked} className='ce-fields h-full w-full min-w-0 overflow-auto p-4' aria-label='INI settings'>
      {[...groups].map(([section, fields]) => (
        <section key={section}>
          <h3>{section || t('label.root', {})}</h3>
          <div className='ce-field-grid'>
            {fields.map((field) => (
              <ConfigFieldEditor
                key={field.id}
                field={field}
                setFieldValue={(_, value) => setFieldValue(field, String(value))}
              />
            ))}
          </div>
        </section>
      ))}
      {!groups.size && <p>{t('pages.server.configEditor.noFields', {})}</p>}
    </fieldset>
  );
}
