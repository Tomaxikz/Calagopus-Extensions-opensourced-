import type { FileHelp } from '../../parts.ts';
import { adapters } from '../plugins/index.ts';

function findMenuPlugin(path: string) {
  const relativePath = path.replace(/^\/+/, '');
  return adapters.find(
    (adapter) =>
      adapter.menuDirectories.some((directory) => relativePath.startsWith(directory + '/')) &&
      adapter.extensions.some((extension) => relativePath.toLowerCase().endsWith(extension)),
  );
}

function MenuFileHelp({ path }: { path: string }) {
  const plugin = findMenuPlugin(path);
  if (!plugin) {
    return null;
  }

  return (
    <a href={plugin.website} target='_blank' rel='noreferrer'>
      {plugin.name} project page
    </a>
  );
}

export const menuFileHelp: FileHelp = {
  matches: (path) => Boolean(findMenuPlugin(path)),
  component: MenuFileHelp,
};
