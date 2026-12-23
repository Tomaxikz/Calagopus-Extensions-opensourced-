import { CORE, CORE_REPOSITORY } from './sdk/contract.ts';

export const catalog = [
  {
    id: CORE,
    name: 'Extension Core',
    slug: 'extension-core',
    description: 'Shared admin settings, extension health and release checks.',
    permissions: 'settings.update to change navigation',
    source: `https://github.com/${CORE_REPOSITORY}`,
  },
  {
    id: 'dev.tomaxikz.playermanager',
    name: 'Player Manager',
    slug: 'player-manager',
    description: 'Manage players on supported game servers.',
    permissions: 'extensions.manage and servers.read',
  },
  {
    id: 'dev.tomaxikz.configeditor',
    name: 'Config Editor',
    slug: 'config-editor',
    description: 'Edit supported server configuration files.',
    permissions: 'files.read and files.read-content for the server editor',
  },
  {
    id: 'dev.tomaxikz.sylas',
    name: 'Sylas Theme',
    slug: 'sylas-theme',
    description: 'Customize panel appearance and theme settings.',
    permissions: 'settings.read and settings.update',
  },
  {
    id: 'dev.tomaxikz.serverimporter',
    name: 'Server Importer',
    slug: 'server-importer',
    description: 'Configure server imports and review usage.',
    permissions: 'extensions.manage',
  },
  {
    id: 'dev.tomaxikz.filetools',
    name: 'File Tools',
    slug: 'file-tools',
    description: 'Configure file-manager tools and icons.',
    permissions: 'settings.read and settings.update',
  },
  {
    id: 'dev.tomaxikz.subwaysurfersmeme',
    name: 'Subway Surfers',
    slug: 'subway-surfers',
    description: 'Configure the gameplay overlay.',
    permissions: 'extensions.manage to save',
    source: 'https://github.com/Tomaxikz/SubwaySurfers-calagopus-extension',
  },
  {
    id: 'dev.tomaxikz.aiassistant',
    name: 'AI Assistant',
    slug: 'ai-assistant',
    description: 'Configure the assistant for server users.',
    permissions: 'ai-assistant.manage',
  },
  {
    id: 'dev.tomaxikz.plugininstaller',
    name: 'Plugin Manager',
    slug: 'plugin-manager',
    description: 'Configure the server plugin installer.',
    permissions: 'extensions.manage',
  },
];
