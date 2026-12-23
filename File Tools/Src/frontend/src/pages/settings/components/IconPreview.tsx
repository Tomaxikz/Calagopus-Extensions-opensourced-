import { faFile, faFolder } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import classNames from 'classnames';
import type { IconPack, IconSettings } from '../../../shared/api/settings.ts';
import { itemHighlightStyle, resolveColor, resolveIcon } from '../../../shared/icons/resolve.ts';

export const previewSamples = [
  { name: 'plugins', directory: true },
  { name: 'world', directory: true },
  { name: 'logs', directory: true },
  { name: 'server.properties' },
  { name: 'paper-global.yml' },
  { name: 'eula.txt' },
  { name: 'start.sh' },
  { name: 'Main.java' },
  { name: 'bot.py' },
  { name: 'index.ts' },
  { name: 'config.toml' },
  { name: 'package.json' },
  { name: 'Dockerfile' },
  { name: 'README.md' },
  { name: 'latest.log' },
  { name: 'level.dat' },
  { name: 'backup.tar.gz' },
  { name: 'theme.mp3' },
  { name: 'icon.png' },
  { name: 'data.db' },
];

interface PreviewIconProps {
  name: string;
  directory?: boolean;
  pack: IconPack;
  icons: IconSettings;
}

export function PreviewIcon({ name, directory, pack, icons }: PreviewIconProps) {
  const icon = resolveIcon({ name, directory }, { pack, icons });
  return (
    <FontAwesomeIcon
      fixedWidth
      icon={icon ?? (directory ? faFolder : faFile)}
      className={classNames(
        !icon && (directory ? 'text-(--mantine-color-yellow-5)' : 'text-(--mantine-color-dimmed)'),
        icon && pack !== 'colored' && pack !== 'brands' && 'text-(--mantine-color-dimmed)',
        icon && directory && pack !== 'colored' && pack !== 'brands' && 'text-(--mantine-color-yellow-5)!',
      )}
    />
  );
}

export function IconStrip({ pack, icons, count = 10 }: { pack: IconPack; icons: IconSettings; count?: number }) {
  return (
    <div className='ft-icon-strip'>
      {previewSamples.slice(0, count).map((sample) => (
        <PreviewIcon key={sample.name} {...sample} pack={pack} icons={icons} />
      ))}
    </div>
  );
}

export function IconPreviewList({ pack, icons }: { pack: IconPack; icons: IconSettings }) {
  return (
    <div className='ft-icon-preview'>
      {previewSamples.map((sample) => (
        <div
          key={sample.name}
          className='ft-icon-preview-row'
          style={itemHighlightStyle(resolveColor(sample, icons), icons.item_style)}
        >
          <PreviewIcon {...sample} pack={pack} icons={icons} />
          <span>{sample.name}</span>
        </div>
      ))}
    </div>
  );
}
