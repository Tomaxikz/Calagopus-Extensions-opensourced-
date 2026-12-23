import type { FileEditorBlobContentProps } from 'shared/src/registries/pages/server/files';
import { useServerStore } from '@/stores/server.ts';
import { streamUrl } from '../../../shared/api/stream.ts';
import { usePinEditorTab } from '../../../shared/media/hooks/usePinEditorTab.ts';
import { isEditorTabOpen } from '../../../shared/media/lib/workspaceTabs.ts';
import { useSidecarSubtitles } from '../hooks/useSidecarSubtitles.ts';
import VideoPlayer from './VideoPlayer.tsx';

export default function VideoEditorAction({ setDirty, context }: FileEditorBlobContentProps) {
  usePinEditorTab(context, setDirty);
  const serverUuid = useServerStore((state) => state.server.uuid);
  const serverUuidShort = useServerStore((state) => state.server.uuidShort);
  const directory = context?.directory ?? '/';
  const file = context?.file ?? '';
  const path = context?.path ?? '';
  const url = streamUrl(serverUuid, path);
  const subtitles = useSidecarSubtitles(serverUuid, directory, file);

  return (
    <div className='ft-video-inline'>
      <VideoPlayer
        src={url}
        subtitles={subtitles}
        active={!context?.workspace || context.workspace.active}
        info={{ title: file, serverUuidShort, directory, file, action: 'ft-video' }}
        keepAlive={context?.surface === 'inline' ? () => isEditorTabOpen(serverUuid, path, 'ft-video') : undefined}
      />
    </div>
  );
}
