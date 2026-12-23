import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const licensesDir = join(root, 'licenses');
const packsDir = join(root, 'src', 'shared', 'icons', 'packs');

const materialDir = dirname(require.resolve('material-icon-theme/package.json'));
const manifest = JSON.parse(readFileSync(join(materialDir, 'dist', 'material-icons.json'), 'utf8'));

function lowerKeys(record) {
  return Object.fromEntries(Object.entries(record ?? {}).map(([key, value]) => [key.toLowerCase(), value]));
}

const materialMapping = {
  file: manifest.file,
  folder: manifest.folder,
  fileNames: lowerKeys(manifest.fileNames),
  fileExtensions: lowerKeys(manifest.fileExtensions),
  folderNames: lowerKeys(manifest.folderNames),
};

const gameExtras = {
  fileExtensions: {
    nbt: ['minecraft'],
    schem: ['minecraft'],
    schematic: ['minecraft'],
    litematic: ['minecraft'],
    sk: ['minecraft'],
    'mv.db': ['database'],
  },
  fileNames: {
    'eula.txt': ['license', 'document'],
    'level.dat': ['minecraft'],
    'level.dat_old': ['minecraft'],
    'pack.mcmeta': ['minecraft'],
  },
  folderNames: {
    world: ['folder-global', 'folder-environment'],
    world_nether: ['folder-global', 'folder-environment'],
    world_the_end: ['folder-global', 'folder-environment'],
    saves: ['folder-global', 'folder-environment'],
    region: ['folder-global', 'folder-environment'],
    'dim-1': ['folder-global'],
    dim1: ['folder-global'],
    playerdata: ['folder-users', 'folder-user'],
    stats: ['folder-users', 'folder-user'],
    advancements: ['folder-users', 'folder-user'],
    datapacks: ['folder-packages', 'folder-plugin'],
    resourcepacks: ['folder-resource', 'folder-images'],
    shaderpacks: ['folder-shader', 'folder-images'],
    'crash-reports': ['folder-error', 'folder-debug'],
    versions: ['folder-archive', 'folder-lib'],
    kubejs: ['folder-javascript', 'folder-scripts'],
    defaultconfigs: ['folder-config'],
    journeymap: ['folder-global'],
    bluemap: ['folder-global'],
    dynmap: ['folder-global'],
    cache: ['folder-temp'],
  },
};

for (const [section, entries] of Object.entries(gameExtras)) {
  for (const [key, candidates] of Object.entries(entries)) {
    const found = candidates.find((candidate) => manifest.iconDefinitions[candidate]);
    if (found) {
      materialMapping[section][key] = found;
    }
  }
}

function iconifyLoader(pkg) {
  const set = require(`${pkg}/icons.json`);
  const resolve = (name, depth = 0) => {
    if (set.icons[name]) {
      return { ...set.icons[name], name };
    }

    const alias = set.aliases?.[name];
    if (!alias || depth >= 5) {
      return null;
    }

    const parent = resolve(alias.parent, depth + 1);
    return parent ? { ...parent, ...alias, body: parent.body, name } : null;
  };

  return {
    has: (name) => !!resolve(name),
    svg: (name) => {
      const icon = resolve(name);
      const width = icon.width ?? set.width ?? 16;
      const height = icon.height ?? set.height ?? 16;
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${icon.left ?? 0} ${icon.top ?? 0} ${width} ${height}">${icon.body}</svg>`;
    },
  };
}

function translateMapping(mapping, translate) {
  const pick = (record, folder) =>
    Object.fromEntries(
      Object.entries(record)
        .map(([key, value]) => [key, translate(value, folder)])
        .filter(([, value]) => value),
    );

  return {
    file: translate(mapping.file, false),
    folder: translate(mapping.folder, true),
    fileNames: pick(mapping.fileNames, false),
    fileExtensions: pick(mapping.fileExtensions, false),
    folderNames: pick(mapping.folderNames, true),
  };
}

function fallbackMapping(aliases, available) {
  return translateMapping(materialMapping, (name, folder) => {
    const candidates = [aliases[name], name, name.replace(/_/g, '-')];
    if (folder) {
      candidates.push(name.replace(/s$/, ''), `${name}s`);
    } else {
      candidates.push(name.split(/[-_]/)[0]);
    }

    return candidates.find((candidate) => candidate && available(candidate)) ?? null;
  });
}

function usedIcons(mapping) {
  return new Set(
    [
      mapping.file,
      mapping.folder,
      ...Object.values(mapping.fileNames),
      ...Object.values(mapping.fileExtensions),
      ...Object.values(mapping.folderNames),
    ].filter(Boolean),
  );
}

function minify(svg) {
  return svg
    .replace(/<\?xml[^>]*>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/>\s+</g, '><')
    .replace(/\s+/g, ' ')
    .trim();
}

const materialLicense = readFileSync(join(materialDir, 'LICENSE'), 'utf8');
const mitText = materialLicense.replace(/^The MIT License \(MIT\)\r?\nCopyright[^\n]*\n/, '');
const credits = {
  material: {
    attribution:
      'Material Icon Theme by Material Extensions (https://github.com/material-extensions/vscode-material-icon-theme), MIT',
    license: materialLicense,
  },
};
for (const [id, pkg] of [
  ['vscode', '@iconify-json/vscode-icons'],
  ['catppuccin', '@iconify-json/catppuccin'],
]) {
  const info = require(`${pkg}/info.json`);
  credits[id] = {
    attribution: `${info.name} by ${info.author.name} (${info.author.url}), ${info.license.title}`,
    license: `The MIT License (MIT)\nCopyright (c) ${info.author.name}\n${mitText}`,
  };
}

function writePack(id, mapping, svgFor) {
  const names = usedIcons(mapping);
  const icons = Object.fromEntries([...names].sort().map((name) => [name, minify(svgFor(name))]));
  mkdirSync(packsDir, { recursive: true });
  writeFileSync(join(packsDir, `${id}.json`), JSON.stringify({ ...credits[id], ...mapping, icons }));
  console.log(
    `${id}: ${names.size} icons, ${Object.keys(mapping.fileNames).length} names, ${Object.keys(mapping.fileExtensions).length} extensions, ${Object.keys(mapping.folderNames).length} folders`,
  );
}

const materialIcons = (name) => {
  const definition = manifest.iconDefinitions[name];
  return readFileSync(join(materialDir, 'dist', definition.iconPath), 'utf8');
};

writePack(
  'material',
  translateMapping(materialMapping, (name) => (manifest.iconDefinitions[name] ? name : null)),
  materialIcons,
);

const vscode = iconifyLoader('@iconify-json/vscode-icons');
const vscodeAliases = {
  file: 'default-file',
  folder: 'default-folder',
  javascript: 'file-type-js-official',
  typescript: 'file-type-typescript-official',
  react: 'file-type-reactjs',
  react_ts: 'file-type-reactts',
  console: 'file-type-shell',
  markdown: 'file-type-markdown',
  settings: 'file-type-config',
  'folder-config': 'folder-type-config',
  database: 'file-type-db',
  'folder-lib': 'folder-type-library',
  'folder-temp': 'folder-type-temp',
};

writePack(
  'vscode',
  translateMapping(materialMapping, (name, folder) => {
    const candidates = [vscodeAliases[name]];
    if (folder) {
      const base = name.replace(/^folder-/, '');
      candidates.push(`folder-type-${base}`, `folder-type-${base.replace(/s$/, '')}`, `folder-type-${base}s`);
    } else {
      candidates.push(
        `file-type-${name}`,
        `file-type-${name.replace(/_/g, '-')}`,
        `file-type-${name.split(/[-_]/)[0]}`,
      );
    }
    return candidates.find((candidate) => candidate && vscode.has(candidate)) ?? null;
  }),
  vscode.svg,
);

const catppuccin = iconifyLoader('@iconify-json/catppuccin');
const catppuccinAliases = {
  file: 'file',
  folder: 'folder',
  console: 'bash',
  settings: 'config',
  react_ts: 'typescript-react',
  react: 'javascript-react',
  'folder-plugin': 'folder-packages',
  jar: 'java-jar',
  minecraft: 'binary',
  hex: 'binary',
  log: 'log',
};

writePack('catppuccin', fallbackMapping(catppuccinAliases, catppuccin.has), catppuccin.svg);

function mergeMappings(primary, fallback) {
  return {
    file: primary.file,
    folder: primary.folder,
    fileNames: { ...fallback.fileNames, ...primary.fileNames },
    fileExtensions: { ...fallback.fileExtensions, ...primary.fileExtensions },
    folderNames: { ...fallback.folderNames, ...primary.folderNames },
  };
}

const symbolsDir = dirname(require.resolve('vscode-symbols/package.json'));
const symbolsManifest = require('vscode-symbols/src/symbol-icon-theme.json');
const symbolsPath = (name) => {
  const definition = symbolsManifest.iconDefinitions[name];
  return definition ? join(symbolsDir, 'src', definition.iconPath.trim()) : null;
};
const symbolsAvailable = (name) => {
  const path = symbolsPath(name);
  return !!path && existsSync(path);
};
const symbolsAliases = {
  file: 'document',
  console: 'shell',
  settings: 'gear',
  'folder-plugin': 'folder-packages',
};
const symbolsOwn = {
  file: symbolsManifest.file,
  folder: symbolsManifest.folder,
  fileNames: lowerKeys(symbolsManifest.fileNames),
  fileExtensions: lowerKeys(symbolsManifest.fileExtensions),
  folderNames: lowerKeys(symbolsManifest.folderNames),
};
for (const section of ['fileNames', 'fileExtensions', 'folderNames']) {
  for (const [key, value] of Object.entries(symbolsOwn[section])) {
    if (!symbolsAvailable(value)) {
      delete symbolsOwn[section][key];
    }
  }
}
credits.symbols = {
  attribution: 'Symbols by Miguel Solorio (https://github.com/miguelsolorio/vscode-symbols), MIT',
  license: readFileSync(join(symbolsDir, 'LICENSE'), 'utf8'),
};

writePack('symbols', mergeMappings(symbolsOwn, fallbackMapping(symbolsAliases, symbolsAvailable)), (name) =>
  readFileSync(symbolsPath(name), 'utf8'),
);

const setiDefinitions = require('seti-icons/lib/definitions.json');
const setiGlyphs = require('seti-icons/lib/icons.json');
const setiPalette = {
  blue: '#519aba',
  grey: '#4d5a5e',
  'grey-light': '#6d8086',
  green: '#8dc149',
  orange: '#e37933',
  pink: '#f55385',
  purple: '#a074c4',
  red: '#cc3e44',
  white: '#d4d7d6',
  yellow: '#cbcb41',
  ignore: '#41535b',
};
const setiKey = ([icon, color]) => `${icon}--${color}`;
const setiOwn = {
  file: setiKey(setiDefinitions.default),
  folder: '',
  fileNames: lowerKeys(
    Object.fromEntries(Object.entries(setiDefinitions.files).map(([key, value]) => [key, setiKey(value)])),
  ),
  fileExtensions: lowerKeys(
    Object.fromEntries(
      Object.entries(setiDefinitions.extensions).map(([key, value]) => [key.replace(/^\./, ''), setiKey(value)]),
    ),
  ),
  folderNames: {},
};
for (const [pattern, value] of Object.values(setiDefinitions.partials)) {
  setiOwn.fileNames[pattern.toLowerCase()] ??= setiKey(value);
}
const setiByIcon = new Map(
  [...Object.values(setiOwn.fileNames), ...Object.values(setiOwn.fileExtensions)].map((key) => [
    key.split('--')[0],
    key,
  ]),
);
const setiAliases = {
  console: 'shell',
  settings: 'config',
  markdown: 'markdown',
  yaml: 'yml',
  javascript: 'javascript',
};
credits.seti = {
  attribution: 'Seti UI by Jesse Weed (https://github.com/jesseweed/seti-ui), MIT',
  license: 'The MIT License (MIT)\nCopyright (c) 2014 Jesse Weed\n' + mitText,
};

writePack(
  'seti',
  mergeMappings(setiOwn, {
    ...translateMapping(materialMapping, (name, folder) => {
      if (folder) {
        return null;
      }

      const icon = [setiAliases[name], name, name.split(/[-_]/)[0]].find(
        (candidate) => candidate && setiByIcon.has(candidate),
      );
      return icon ? setiByIcon.get(icon) : null;
    }),
    folderNames: {},
  }),
  (key) => {
    const [icon, color] = key.split('--');
    return (setiGlyphs[icon] ?? '').replace(
      '<svg ',
      `<svg xmlns="http://www.w3.org/2000/svg" fill="${setiPalette[color] ?? '#d4d7d6'}" `,
    );
  },
);

mkdirSync(licensesDir, { recursive: true });
for (const [id, credit] of Object.entries(credits)) {
  writeFileSync(join(licensesDir, `${id}.txt`), `${credit.attribution}\n\n${credit.license}`);
}
