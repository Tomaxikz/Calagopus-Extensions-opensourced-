import { SimpleGrid, Stack, Text } from '@mantine/core';
import { type FormEvent, useEffect, useMemo, useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import Button from '@/elements/buttons/Button.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import { Modal, ModalFooter } from '@/elements/modals/Modal.tsx';
import type { DataRecordLabels } from '../../../../../server/databases/tabs/data/terminology.ts';
import type { DatabaseProtocol } from '../../../../../types/databases.ts';
import { formatRecordField, parseRecordField } from '../../../../../server/databases/tabs/data/dataValue.ts';
import { browseRowValue } from '../../../../../server/databases/tabs/data/inferColumns.ts';
import {
  type VisualValueNode,
  VisualValueValidationError,
  visualValueRoot,
  visualValueToJson,
} from '../../../../../server/databases/tabs/data/valueBuilder.ts';
import translations from '../../../../../translations.ts';
import VisualObjectBuilder from './VisualObjectBuilder.tsx';

export default function RecordEditorModal({
  opened,
  onClose,
  protocol,
  structured,
  labels,
  columns,
  value,
  mode,
  loading,
  onSave,
}: {
  opened: boolean;
  onClose: () => void;
  protocol: DatabaseProtocol;
  structured: boolean;
  labels: DataRecordLabels;
  columns: string[];
  value: unknown;
  mode: 'insert' | 'update';
  loading: boolean;
  onSave: (value: unknown, keyName: string) => Promise<void>;
}) {
  const { t } = translations.useTranslations();
  const newKey = mode === 'insert' && (protocol === 'redis' || protocol === 'valkey');
  const [keyName, setKeyName] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [visualValue, setVisualValue] = useState<VisualValueNode>(() => visualValueRoot({}));
  const [error, setError] = useState<string | null>(null);

  const normalizedColumns = useMemo(() => {
    if (columns.length) {
      return columns;
    }
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? Object.keys(value) : [];
  }, [columns, value]);

  const columnsKey = normalizedColumns.join('\u0000');

  useEffect(() => {
    if (!opened) {
      setKeyName('');
      return;
    }
    if (structured) {
      setFields(
        Object.fromEntries(
          normalizedColumns.map((column, index) => [column, formatRecordField(browseRowValue(value, column, index))]),
        ),
      );
    } else {
      const source = mode === 'insert' ? defaultVisualValue(protocol) : value;
      setVisualValue(visualValueRoot(source, lockedIdentityKeys(protocol, mode)));
    }
    setError(null);
  }, [mode, opened, protocol, structured, columnsKey]);

  const fieldsToSave =
    opened && structured
      ? normalizedColumns.flatMap((column, index) => {
          const input = Object.hasOwn(fields, column) ? fields[column] : '';
          if (mode === 'update' && input === formatRecordField(browseRowValue(value, column, index))) {
            return [];
          }
          return [[column, input] as const];
        })
      : [];
  const canSave = (!newKey || Boolean(keyName)) && (!structured || fieldsToSave.length > 0);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!canSave || loading) {
      return;
    }
    try {
      const next = structured
        ? Object.fromEntries(fieldsToSave.map(([key, field]) => [key, parseRecordField(field)]))
        : visualValueToJson(visualValue);
      setError(null);
      await onSave(next, keyName);
    } catch (cause) {
      if (cause instanceof VisualValueValidationError) {
        switch (cause.code) {
          case 'field-name-required':
            setError(t('server.dataEditor.valueBuilder.errors.fieldNameRequired', { path: cause.path }));
            break;
          case 'duplicate-field':
            setError(
              t('server.dataEditor.valueBuilder.errors.duplicateField', {
                field: cause.field ?? '',
                path: cause.path,
              }),
            );
            break;
          case 'invalid-number':
            setError(t('server.dataEditor.valueBuilder.errors.invalidNumber', { path: cause.path }));
            break;
        }
      } else {
        setError(httpErrorToHuman(cause));
      }
    }
  };

  return (
    <Modal opened={opened} onClose={onClose} title={mode === 'insert' ? labels.createTitle : labels.edit} size='xl'>
      <form onSubmit={submit}>
        <Stack>
          {newKey && (
            <TextInput
              label={t('server.dataEditor.keyValueTerms.keyName', {})}
              value={keyName}
              onChange={(event) => setKeyName(event.currentTarget.value)}
              required
            />
          )}
          {structured ? (
            <SimpleGrid cols={{ base: 1, md: 2 }}>
              {normalizedColumns.map((column) => (
                <TextInput
                  key={column}
                  label={column}
                  value={Object.hasOwn(fields, column) ? fields[column] : ''}
                  onChange={(event) => {
                    const nextValue = event.currentTarget.value;
                    setFields((current) => ({ ...current, [column]: nextValue }));
                  }}
                  placeholder='NULL'
                />
              ))}
            </SimpleGrid>
          ) : (
            <VisualObjectBuilder root={visualValue} onChange={setVisualValue} />
          )}
          {error && (
            <Text size='sm' c='red'>
              {error}
            </Text>
          )}
        </Stack>
        <ModalFooter>
          <Button type='submit' loading={loading} disabled={!canSave}>
            {labels.save}
          </Button>
          <Button variant='default' onClick={onClose}>
            {t('common.cancel', {})}
          </Button>
        </ModalFooter>
      </form>
    </Modal>
  );
}

function defaultVisualValue(protocol: DatabaseProtocol): Record<string, unknown> {
  if (protocol === 'qdrant') {
    return { id: '', vector: [], payload: {} };
  }
  if (protocol === 'redis' || protocol === 'valkey') {
    return { type: 'string', value: '' };
  }
  return {};
}

function lockedIdentityKeys(protocol: DatabaseProtocol, mode: 'insert' | 'update'): string[] {
  if (mode !== 'update') {
    return [];
  }
  if (protocol === 'mongodb') {
    return ['_id'];
  }
  if (protocol === 'qdrant') {
    return ['id'];
  }
  return [];
}
