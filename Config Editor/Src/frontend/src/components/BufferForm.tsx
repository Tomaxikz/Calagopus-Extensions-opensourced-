import type { FileEditorStringContentProps } from 'shared/src/registries/pages/server/files';
import { Text } from '@mantine/core';
import { useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import Notification from '@/elements/feedback/Notification.tsx';
import Spinner from '@/elements/feedback/Spinner.tsx';
import { useServerCan } from '@/plugins/usePermissions.ts';
import { useServerStore } from '@/stores/server.ts';
import type { BufferResponse, ConfigValue, ParsedField } from '../lib/types.ts';
import transformBuffer from '../api/transformBuffer.ts';
import { fieldGroups, updateDraft } from '../lib/configEditor.ts';
import { useExtTranslations } from '../translations.ts';
import ConfigFields from './ConfigFields.tsx';

const APPLY_DELAY = 300;

export default function BufferForm({
  content,
  setContent,
  dirty,
  setDirty,
  readOnly,
  context,
}: FileEditorStringContentProps) {
  const { t } = useExtTranslations();
  const serverUuid = useServerStore((state) => state.server.uuid);
  const canUpdate = useServerCan('files.update');
  const locked = readOnly || !canUpdate;
  const file = context?.path ?? '';

  const baseline = useRef(dirty ? undefined : content);
  useLayoutEffect(() => {
    if (!dirty) {
      baseline.current = content;
    }
  }, [content, dirty]);

  const [view, setView] = useState<{
    source: string;
    locked: boolean;
    parsed?: BufferResponse;
    pending: Record<string, ConfigValue>;
    error?: string;
    superseded?: boolean;
  }>({ source: content, locked: !!locked, pending: {} });

  if (view.source !== content || view.locked !== !!locked) {
    // A reload, draft restore or permission change supersedes local form work.
    setView({
      source: content,
      locked: !!locked,
      pending: {},
      parsed: view.source === content ? view.parsed : undefined,
      superseded: Object.keys(view.pending).length > 0,
    });
  }

  const { parsed, pending, error } = view;
  const hasPending = Object.keys(pending).length > 0;
  const request = useRef<AbortController | null>(null);

  const publish = useEffectEvent((next: string) => {
    setDirty(next !== baseline.current);
    setContent(next);
  });

  useLayoutEffect(() => {
    if (error || (parsed && !hasPending)) {
      return;
    }

    const controller = new AbortController();
    request.current = controller;
    const timer = setTimeout(async () => {
      try {
        const result = await transformBuffer(serverUuid, file, content, pending, controller.signal);
        if (controller.signal.aborted) {
          return;
        }

        setView((current) => ({
          source: result.content,
          locked: !!locked,
          parsed: result,
          pending: {},
          superseded: current.superseded,
        }));
        if (hasPending && !locked && result.content !== content) {
          publish(result.content);
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          setView((current) => ({ ...current, error: httpErrorToHuman(err) }));
        }
      }
    }, APPLY_DELAY);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [content, pending, parsed, error, hasPending, file, serverUuid, locked]);

  const fields = parsed?.config.fields;
  const groups = useMemo(() => fieldGroups(fields ?? [], t('label.root', {})), [fields, t]);

  const setFieldValue = (field: ParsedField, value: ConfigValue) => {
    if (locked || !parsed) {
      return;
    }

    request.current?.abort();
    setView((current) => ({
      ...current,
      superseded: false,
      error: undefined,
      pending: updateDraft(current.pending, field, value),
    }));
  };

  function renderFields() {
    if (!parsed) {
      return error ? null : <Spinner.Centered />;
    }

    if (groups.length === 0) {
      return (
        <Text c='dimmed' size='sm'>
          {t('pages.server.configEditor.noFields', {})}
        </Text>
      );
    }

    return <ConfigFields disabled={locked} groups={groups} setFieldValue={setFieldValue} values={pending} />;
  }

  return (
    <div className='ce-fields h-full w-full min-w-0 overflow-auto p-4'>
      {view.superseded && (
        <Text role='status' size='sm'>
          The file or your permissions changed before your edits were applied. Review the file before editing again.
        </Text>
      )}
      {hasPending && !error && (
        <Text role='status' size='sm'>
          Applying changes…
        </Text>
      )}
      {error && (
        <Notification color='red' className='ce-notice'>
          {error}
          <button type='button' onClick={() => setView((current) => ({ ...current, error: undefined }))}>
            Retry
          </button>
        </Notification>
      )}
      {renderFields()}
    </div>
  );
}
