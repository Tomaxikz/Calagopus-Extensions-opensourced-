import { faMagnifyingGlass } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { Text } from '@mantine/core';
import { useCallback, useMemo, useState } from 'react';
import Button from '@/elements/buttons/Button.tsx';
import Notification from '@/elements/feedback/Notification.tsx';
import Spinner from '@/elements/feedback/Spinner.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import type { ConfigFileResponse, ConfigValue, ParsedField } from '../lib/types.ts';
import type { ModeProps } from './FileEditor.tsx';
import getConfigFile from '../api/getConfigFile.ts';
import saveConfigFile from '../api/saveConfigFile.ts';
import { useFileActions } from '../hooks/useFileActions.ts';
import { fieldGroups, updateDraft } from '../lib/configEditor.ts';
import { useExtTranslations } from '../translations.ts';
import ConfigFields from './ConfigFields.tsx';
import EditorHeader, { FileActions } from './EditorHeader.tsx';

export default function FormMode(props: ModeProps) {
  const { serverUuid, header } = props;
  const { t } = useExtTranslations();
  const file = header.file;

  const [saved, setSaved] = useState<ConfigFileResponse | null>(null);
  const [values, setValues] = useState<Record<string, ConfigValue>>({});
  const [search, setSearch] = useState('');

  const config = saved?.config;
  const dirty = Object.keys(values).length > 0;

  const applyFile = useCallback((response: ConfigFileResponse) => {
    setSaved(response);
    setValues({});
  }, []);

  const actions = useFileActions(props, {
    saved,
    dirty,
    read: getConfigFile,
    onLoad: applyFile,

    async write(original) {
      const response = await saveConfigFile(serverUuid, file, values, original.contentHash);
      applyFile(response);
    },
  });
  const { canUpdate, loading, saving, error } = actions;

  const allGroups = useMemo(() => fieldGroups(config?.fields ?? [], t('label.root', {})), [config?.fields, t]);
  const groups = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (query === '') {
      return allGroups;
    }

    return allGroups
      .map((group) => ({
        ...group,
        fields: group.fields.filter((field) => {
          const value = values[field.id] ?? field.value;

          return (
            field.path.join('.').toLowerCase().includes(query) ||
            (typeof value !== 'object' && String(value).toLowerCase().includes(query))
          );
        }),
      }))
      .filter((group) => group.fields.length > 0);
  }, [allGroups, search, values]);

  const setFieldValue = (field: ParsedField, value: ConfigValue) => {
    if (!canUpdate || loading || saving) {
      return;
    }

    setValues((current) => updateDraft(current, field, value));
  };

  function renderForm() {
    if (loading) {
      return <Spinner.Centered />;
    }

    if (!config) {
      return (
        <div className='ce-empty'>
          <Text c='dimmed' size='sm'>
            {t('pages.server.configEditor.unsupported', {})}
          </Text>
          {header.modes.includes('text') && (
            <Button variant='light' size='xs' onClick={() => header.onModeChange('text')}>
              {t('button.editAsText', {})}
            </Button>
          )}
        </div>
      );
    }

    if (config.fields.length === 0) {
      return (
        <Text c='dimmed' size='sm'>
          {t('pages.server.configEditor.noFields', {})}
        </Text>
      );
    }

    if (groups.length === 0) {
      return (
        <Text c='dimmed' size='sm'>
          {t('form.noMatches', {})}
        </Text>
      );
    }

    return (
      <ConfigFields disabled={!canUpdate || saving} groups={groups} setFieldValue={setFieldValue} values={values} />
    );
  }

  return (
    <>
      <EditorHeader
        {...header}
        dirty={dirty}
        actions={<FileActions {...actions} />}
        search={
          config && config.fields.length > 0 ? (
            <TextInput
              placeholder={t('form.search', {})}
              aria-label={t('form.search', {})}
              leftSection={<FontAwesomeIcon icon={faMagnifyingGlass} />}
              value={search}
              onChange={(event) => setSearch(event.currentTarget.value)}
            />
          ) : undefined
        }
      />
      {error && (
        <Notification color='red' className='ce-notice'>
          {error}
        </Notification>
      )}
      {renderForm()}
    </>
  );
}
