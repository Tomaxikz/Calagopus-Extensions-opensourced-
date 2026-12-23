import type { FileEditorBlobContentProps } from 'shared/src/registries/pages/server/files';
import { useEffect, useMemo, useState } from 'react';
import { useServerStore } from '@/stores/server.ts';
import type { ByteSource } from '../../../shared/lib/audioMetadata.ts';
import { STREAM_PLACEHOLDER_TYPE } from '../../../overrides/getFileContent.ts';
import { openRemoteSource, streamUrl } from '../../../shared/api/stream.ts';
import { usePinEditorTab } from '../../../shared/media/hooks/usePinEditorTab.ts';
import { isEditorTabOpen } from '../../../shared/media/lib/workspaceTabs.ts';
import AudioPlayer from './AudioPlayer.tsx';

export default function AudioEditorAction({ content, setDirty, readOnly, context }: FileEditorBlobContentProps) {
  usePinEditorTab(context, setDirty);
  const serverUuid = useServerStore((state) => state.server.uuid);
  const path = context?.path ?? '';
  const streaming = !!path && (content.type === STREAM_PLACEHOLDER_TYPE || !content.size);
  const url = useMemo(() => (streaming ? streamUrl(serverUuid, path) : null), [streaming, serverUuid, path]);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [remote, setRemote] = useState<ByteSource | null>(null);

  useEffect(() => {
    if (streaming || !content.size) {
      setBlobUrl(null);
      return;
    }

    const next = URL.createObjectURL(content);
    setBlobUrl(next);

    return () => URL.revokeObjectURL(next);
  }, [content, streaming]);

  useEffect(() => {
    setRemote(null);
    if (!url) {
      return;
    }

    const controller = new AbortController();
    openRemoteSource(url, controller.signal)
      .then(setRemote)
      .catch(() => undefined);

    return () => controller.abort();
  }, [url]);

  const localSource = content.size ? content : null;

  return (
    <AudioPlayer
      src={url ?? blobUrl}
      source={streaming ? remote : localSource}
      directory={context?.directory ?? '/'}
      fileName={context?.file ?? ''}
      readOnly={readOnly}
      active={!context?.workspace || context.workspace.active}
      keepAlive={context?.surface === 'inline' ? () => isEditorTabOpen(serverUuid, path, 'ft-audio') : undefined}
    />
  );
}
