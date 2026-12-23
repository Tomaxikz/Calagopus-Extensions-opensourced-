import { faFilm, faMusic } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import type { ReactElement } from 'react';
import Sidebar from '@/elements/navigation/Sidebar.tsx';
import Tooltip from '@/elements/overlays/Tooltip.tsx';
import { useExtTranslations } from '../../../translations.ts';
import { playingMedia, useMediaRegistryStore } from '../lib/mediaRegistry.ts';

const filesLink = /^\/server\/([^/]+)\/files$/;

function NowPlayingIndicator({ server }: { server: string }) {
  const { t } = useExtTranslations();
  useMediaRegistryStore((state) => state.version);
  const playing = playingMedia(server);
  if (!playing.length) {
    return null;
  }

  const icon = playing.some((entry) => entry.kind === 'audio') ? faMusic : faFilm;
  const label = (
    <>
      <div>{t('media.playingNow', {})}</div>
      {playing.map((entry) => (
        <div key={entry.key}>{entry.info?.title ?? entry.key}</div>
      ))}
    </>
  );

  return (
    <Tooltip label={label} position='right' withArrow multiline>
      <span className='ft-nav-playing'>
        <FontAwesomeIcon icon={icon} />
      </span>
    </Tooltip>
  );
}

let installed = false;

export function installNowPlayingIndicator() {
  if (installed) {
    return;
  }

  installed = true;
  Sidebar.Link.addPropsInterceptor((props) => {
    const server = props.to.match(filesLink)?.[1];
    if (!server || typeof props.name !== 'string') {
      return props;
    }

    return {
      ...props,
      title: props.title ?? props.name,
      name: (
        <>
          {props.name}
          <NowPlayingIndicator server={server} />
        </>
      ) as ReactElement as unknown as string,
    };
  });
}
