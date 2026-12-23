import type { ExtensionContext } from 'shared';
import { Window } from '@gfazioli/mantine-window';
import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { useLocation } from 'react-router';
import { useAuth } from '@/providers/AuthProvider.tsx';
import { useCurrentWindow } from '@/providers/CurrentWindowProvider.tsx';
import { subwaySurfersSettingsQuery } from '../api/settings.ts';
import {
  CLIP_SOURCE,
  clipPlaylist,
  DEFAULT_VIDEO_ID,
  HIDDEN_ROUTE,
  hidesOverlay,
} from '../parts/subwaySurfers/overlay';
import { PartBoundary, useParts } from '../sdk/parts';
import { useExtTranslations } from '../translations.ts';

const FRAME_WIDTH = 36;
const FRAME_HEIGHT = 76;

function getInitialWindowLayout() {
  const y = 72;
  const width = window.innerWidth <= 760 ? 190 : 270;
  const videoHeight = Math.round((width - FRAME_WIDTH) * (16 / 9));
  const availableHeight = window.innerHeight - y - 16;

  return {
    x: Math.max(8, window.innerWidth - width - 24),
    y,
    width,
    height: Math.min(availableHeight, videoHeight + FRAME_HEIGHT),
  };
}

interface OverlayProps {
  ctx: ExtensionContext;
}

export function SubwaySurfersOverlay({ ctx }: OverlayProps) {
  const { user } = useAuth();
  const { id: windowId } = useCurrentWindow();

  // Panel mounts the page registry in each secondary window too.
  if (windowId !== null || !user) {
    return null;
  }
  if (user.suspended) {
    return null;
  }
  if (user.requireTwoFactor && !user.twoFactorSatisfied) {
    return null;
  }
  if (user.requireEmailVerification && !user.emailVerified) {
    return null;
  }

  return <SessionOverlay key={user.uuid} ctx={ctx} />;
}

function SessionOverlay({ ctx }: OverlayProps) {
  const [closed, setClosed] = useState(false);
  const { data: settings } = useQuery({
    ...subwaySurfersSettingsQuery,
    subscribed: !closed,
  });

  if (closed || !settings?.enabled) {
    return null;
  }

  const overlay = <OverlayWindow ctx={ctx} onClose={() => setClosed(true)} />;

  return (
    <PartBoundary fallback={overlay}>
      <OverlayVisibility ctx={ctx}>{overlay}</OverlayVisibility>
    </PartBoundary>
  );
}

function OverlayVisibility({ ctx, children }: OverlayProps & { children: ReactNode }) {
  const { pathname } = useLocation();
  const routes = useParts(ctx, HIDDEN_ROUTE);

  return hidesOverlay(pathname, routes) ? null : children;
}

function OverlayWindow({ ctx, onClose }: OverlayProps & { onClose: () => void }) {
  const { t: tExt } = useExtTranslations();
  const [layout] = useState(getInitialWindowLayout);

  return (
    <Window
      id='dev_tomaxikz_subwaysurfersmeme_window'
      title={tExt('window.title', {})}
      opened
      onClose={onClose}
      controlsPosition={navigator.platform.toUpperCase().includes('MAC') ? 'left' : 'right'}
      draggable='header'
      shadow='none'
      withinPortal
      withToolsButton={false}
      withScrollArea={false}
      defaultX={layout.x}
      defaultY={layout.y}
      defaultWidth={layout.width}
      defaultHeight={layout.height}
      minWidth={160}
      minHeight={200}
    >
      <PartBoundary fallback={<OverlayVideo playlist={DEFAULT_VIDEO_ID} />}>
        <OverlayPlaylist ctx={ctx} />
      </PartBoundary>
    </Window>
  );
}

function OverlayPlaylist({ ctx }: OverlayProps) {
  const clips = useParts(ctx, CLIP_SOURCE);

  return <OverlayVideo playlist={clipPlaylist(clips)} />;
}

function OverlayVideo({ playlist }: { playlist: string }) {
  const params = new URLSearchParams({
    autoplay: '1',
    controls: '0',
    disablekb: '1',
    fs: '0',
    iv_load_policy: '3',
    loop: '1',
    modestbranding: '1',
    mute: '1',
    playsinline: '1',
    playlist,
    rel: '0',
  });

  return (
    <div className='subway-brainrot-window'>
      <iframe
        allow='autoplay; encrypted-media; picture-in-picture'
        className='subway-brainrot-window__video'
        loading='eager'
        src={`https://www.youtube-nocookie.com/embed/${DEFAULT_VIDEO_ID}?${params.toString()}`}
        title='Subway Surfers gameplay'
      />
    </div>
  );
}
