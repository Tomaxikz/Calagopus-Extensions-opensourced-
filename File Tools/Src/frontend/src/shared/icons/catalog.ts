import type { IconDefinition } from '@fortawesome/fontawesome-svg-core';
import {
  faAmazon,
  faAndroid,
  faAngular,
  faApple,
  faAws,
  faCss3Alt,
  faDebian,
  faDiscord,
  faDocker,
  faFigma,
  faFlutter,
  faGit,
  faGitAlt,
  faGithub,
  faGitlab,
  faGolang,
  faGoogle,
  faHtml5,
  faJava,
  faJenkins,
  faJs,
  faLaravel,
  faLess,
  faLinux,
  faMarkdown,
  faMicrosoft,
  faNodeJs,
  faNpm,
  faPhp,
  faPython,
  faReact,
  faRProject,
  faRust,
  faSass,
  faSteam,
  faSwift,
  faTypescript,
  faUbuntu,
  faUnity,
  faVuejs,
  faWindows,
  faWordpress,
  faYarn,
} from '@fortawesome/free-brands-svg-icons';
import {
  faAnchor,
  faAtom,
  faBan,
  faBell,
  faBolt,
  faBook,
  faBookOpen,
  faBox,
  faBoxArchive,
  faBoxOpen,
  faBrain,
  faBug,
  faBullseye,
  faCalendar,
  faCamera,
  faCertificate,
  faChartLine,
  faCircleInfo,
  faCircleNodes,
  faClock,
  faClockRotateLeft,
  faCloud,
  faCode,
  faCodeBranch,
  faCodeCompare,
  faCoins,
  faCommentDots,
  faCompactDisc,
  faCompass,
  faCrown,
  faCube,
  faCubes,
  faDatabase,
  faDiagramProject,
  faDisplay,
  faDragon,
  faDroplet,
  faEarthAmericas,
  faEnvelope,
  faEye,
  faFeather,
  faFile,
  faFileAudio,
  faFileCode,
  faFileContract,
  faFileCsv,
  faFileExcel,
  faFileImage,
  faFileLines,
  faFilePdf,
  faFilePowerpoint,
  faFileSignature,
  faFileVideo,
  faFileWord,
  faFileZipper,
  faFilm,
  faFire,
  faFlag,
  faFlask,
  faFolder,
  faFolderOpen,
  faFolderTree,
  faFont,
  faGamepad,
  faGear,
  faGears,
  faGem,
  faGhost,
  faGlobe,
  faHammer,
  faHardDrive,
  faHatWizard,
  faHeart,
  faHouse,
  faImage,
  faImages,
  faKey,
  faLanguage,
  faLayerGroup,
  faLeaf,
  faLink,
  faList,
  faLock,
  faMap,
  faMask,
  faMicrochip,
  faMobileScreen,
  faMoon,
  faMountain,
  faMusic,
  faNetworkWired,
  faNoteSticky,
  faPaintbrush,
  faPalette,
  faPaw,
  faPlug,
  faPuzzlePiece,
  faRobot,
  faRocket,
  faScaleBalanced,
  faScroll,
  faSeedling,
  faServer,
  faShield,
  faShieldHalved,
  faSitemap,
  faSkull,
  faSliders,
  faSnowflake,
  faStar,
  faSun,
  faTable,
  faTag,
  faTerminal,
  faTree,
  faTriangleExclamation,
  faTrophy,
  faUser,
  faUsers,
  faVolumeHigh,
  faWandMagicSparkles,
  faWrench,
} from '@fortawesome/free-solid-svg-icons';

export interface IconKind {
  id: string;
  label: string;
  color: string;
  group: 'code' | 'config' | 'data' | 'document' | 'media' | 'archive' | 'system' | 'game' | 'folder';
  classic: IconDefinition;
  brand: IconDefinition;
  minimal: IconDefinition;
}

export interface IconChoice {
  key: string;
  label: string;
  icon: IconDefinition;
}

type Group = IconKind['group'];
type Def = Omit<IconKind, 'id'>;

const groupMinimal: Record<Group, IconDefinition> = {
  code: faFileCode,
  config: faSliders,
  data: faDatabase,
  document: faFileLines,
  media: faFileImage,
  archive: faFileZipper,
  system: faFile,
  game: faCube,
  folder: faFolder,
};

const kind = (
  label: string,
  color: string,
  group: Group,
  classic: IconDefinition,
  brand: IconDefinition = classic,
  minimal: IconDefinition = groupMinimal[group],
): Def => ({ label, color, group, classic, brand, minimal });

const folder = (label: string, color: string, classic: IconDefinition, brand: IconDefinition = classic): Def => ({
  label,
  color,
  group: 'folder',
  classic,
  brand,
  minimal: faFolder,
});

const withIds = (defs: Record<string, Def>): Record<string, IconKind> =>
  Object.fromEntries(Object.entries(defs).map(([id, def]) => [id, { id, ...def }]));

export const fileKinds: Record<string, IconKind> = withIds({
  java: kind('Java', '#f89820', 'code', faFileCode, faJava),
  class: kind('Java class', '#b07219', 'code', faCube, faJava),
  jar: kind('Java archive', '#e76f00', 'archive', faBoxOpen, faJava, faFileZipper),
  kotlin: kind('Kotlin', '#7f52ff', 'code', faFileCode),
  groovy: kind('Groovy', '#4298b8', 'code', faFileCode),
  gradle: kind('Gradle', '#02303a', 'code', faFileCode),
  scala: kind('Scala', '#dc322f', 'code', faFileCode),
  python: kind('Python', '#3776ab', 'code', faFileCode, faPython),
  javascript: kind('JavaScript', '#f7df1e', 'code', faFileCode, faJs),
  typescript: kind('TypeScript', '#3178c6', 'code', faFileCode, faTypescript),
  jsx: kind('React', '#61dafb', 'code', faFileCode, faReact),
  vue: kind('Vue', '#42b883', 'code', faFileCode, faVuejs),
  json: kind('JSON', '#cbcb41', 'data', faFileCode, faFileCode, faDatabase),
  yaml: kind('YAML', '#cb171e', 'config', faSliders),
  toml: kind('TOML', '#9c4221', 'config', faSliders),
  properties: kind('Properties', '#6d8086', 'config', faSliders),
  config: kind('Config', '#6d8086', 'config', faGear),
  xml: kind('XML', '#e37933', 'data', faFileCode),
  html: kind('HTML', '#e34f26', 'code', faFileCode, faHtml5),
  css: kind('CSS', '#1572b6', 'code', faFileCode, faCss3Alt),
  sass: kind('Sass', '#cc6699', 'code', faPaintbrush, faSass),
  less: kind('Less', '#1d365d', 'code', faPaintbrush, faLess),
  markdown: kind('Markdown', '#519aba', 'document', faFileLines, faMarkdown),
  text: kind('Text', '#9aa5b1', 'document', faFileLines),
  log: kind('Log', '#8a94a6', 'document', faScroll, faScroll, faFileLines),
  shell: kind('Shell script', '#4eaa25', 'code', faTerminal),
  batch: kind('Batch script', '#c1f12e', 'code', faTerminal, faWindows),
  powershell: kind('PowerShell', '#5391fe', 'code', faTerminal, faMicrosoft),
  rust: kind('Rust', '#dea584', 'code', faFileCode, faRust),
  go: kind('Go', '#00add8', 'code', faFileCode, faGolang),
  c: kind('C', '#a8b9cc', 'code', faFileCode),
  cpp: kind('C++', '#f34b7d', 'code', faFileCode),
  csharp: kind('C#', '#68217a', 'code', faFileCode),
  dotnet: kind('.NET project', '#512bd4', 'code', faFileCode, faMicrosoft),
  php: kind('PHP', '#777bb4', 'code', faFileCode, faPhp),
  ruby: kind('Ruby', '#cc342d', 'code', faGem),
  lua: kind('Lua', '#000080', 'code', faMoon),
  perl: kind('Perl', '#39457e', 'code', faFileCode),
  swift: kind('Swift', '#f05138', 'code', faFileCode, faSwift),
  dart: kind('Dart', '#00b4ab', 'code', faFileCode, faFlutter),
  r: kind('R', '#276dc3', 'code', faChartLine, faRProject),
  sql: kind('SQL', '#e38c00', 'data', faDatabase),
  database: kind('Database', '#336791', 'data', faDatabase),
  diff: kind('Patch', '#41b883', 'code', faCodeCompare),
  proto: kind('Protocol Buffers', '#4285f4', 'code', faFileCode, faGoogle),
  graphql: kind('GraphQL', '#e10098', 'code', faDiagramProject),
  terraform: kind('Terraform', '#7b42bc', 'config', faLayerGroup),
  notebook: kind('Notebook', '#f37626', 'code', faBookOpen),
  vb: kind('Visual Basic', '#945db7', 'code', faFileCode),
  asm: kind('Assembly', '#6e4c13', 'code', faMicrochip),
  wasm: kind('WebAssembly', '#654ff0', 'code', faMicrochip),
  zig: kind('Zig', '#ec915c', 'code', faBolt),
  nim: kind('Nim', '#ffe953', 'code', faCrown),
  elixir: kind('Elixir', '#6e4a7e', 'code', faDroplet),
  erlang: kind('Erlang', '#a90533', 'code', faFileCode),
  haskell: kind('Haskell', '#5e5086', 'code', faLanguage),
  clojure: kind('Clojure', '#5881d8', 'code', faFileCode),
  ocaml: kind('OCaml', '#ee6a1a', 'code', faFileCode),
  fsharp: kind('F#', '#378bba', 'code', faFileCode),
  make: kind('Makefile', '#6d8086', 'code', faHammer),
  image: kind('Image', '#26a69a', 'media', faFileImage, faImage, faFileImage),
  svg: kind('SVG', '#ffb13b', 'media', faFileImage, faPalette, faFileImage),
  audio: kind('Audio', '#ab47bc', 'media', faMusic, faVolumeHigh, faFileAudio),
  video: kind('Video', '#ef5350', 'media', faFilm, faFileVideo, faFileVideo),
  archive: kind('Archive', '#e0a030', 'archive', faBoxArchive, faBoxArchive, faFileZipper),
  pdf: kind('PDF', '#e53935', 'document', faFilePdf),
  word: kind('Word document', '#2b579a', 'document', faFileWord),
  sheet: kind('Spreadsheet', '#217346', 'document', faFileExcel),
  csv: kind('CSV', '#4caf50', 'data', faFileCsv, faTable),
  slides: kind('Presentation', '#d24726', 'document', faFilePowerpoint),
  font: kind('Font', '#78909c', 'system', faFont),
  executable: kind('Executable', '#90a4ae', 'system', faMicrochip),
  env: kind('Environment', '#ecd53f', 'config', faKey, faKey, faSliders),
  lock: kind('Lock file', '#8d9aa5', 'system', faLock),
  git: kind('Git', '#f05032', 'system', faCodeBranch, faGitAlt),
  gitlab: kind('GitLab CI', '#fc6d26', 'config', faCodeBranch, faGitlab),
  docker: kind('Docker', '#2496ed', 'config', faBox, faDocker),
  license: kind('License', '#d4a72c', 'document', faFileContract),
  readme: kind('Readme', '#519aba', 'document', faBookOpen, faMarkdown, faFileLines),
  node: kind('package.json', '#8cc84b', 'config', faFileCode, faNodeJs),
  npm: kind('npm config', '#cb3837', 'config', faGear, faNpm),
  certificate: kind('Certificate', '#c9a227', 'system', faCertificate, faKey),
  nbt: kind('NBT', '#8d6e63', 'game', faCube),
  mca: kind('Region file', '#7cb342', 'game', faCubes, faCubes),
  dat: kind('Data file', '#8d99a6', 'game', faHardDrive),
  mcfunction: kind('Function', '#43a047', 'game', faTerminal),
  mcmeta: kind('Pack meta', '#6d8086', 'game', faFileCode),
  skript: kind('Skript', '#4caf50', 'game', faScroll),
  eula: kind('EULA', '#d4a72c', 'document', faScaleBalanced, faFileSignature, faFileLines),
  players: kind('Players', '#42a5f5', 'game', faUsers),
  crash: kind('Crash report', '#e53935', 'document', faBug, faBug, faFileLines),
  torrent: kind('Torrent', '#43a047', 'system', faNetworkWired),
  disk: kind('Disk image', '#78909c', 'system', faCompactDisc, faCompactDisc),
  android: kind('Android package', '#3ddc84', 'system', faMobileScreen, faAndroid),
  ipa: kind('iOS app', '#a2aaad', 'system', faMobileScreen, faApple),
  package: kind('Package', '#a80030', 'system', faBoxOpen, faDebian),
  backup: kind('Backup', '#ff9800', 'archive', faClockRotateLeft, faClockRotateLeft, faFileZipper),
  temp: kind('Temporary', '#90a4ae', 'system', faClock),
});

export const folderKinds: Record<string, IconKind> = withIds({
  plugins: folder('Plugins', '#f9a825', faPuzzlePiece),
  mods: folder('Mods', '#ef6c00', faCubes),
  config: folder('Config', '#78909c', faGear),
  world: folder('World', '#43a047', faEarthAmericas, faGlobe),
  region: folder('Region', '#7cb342', faMap),
  players: folder('Players', '#42a5f5', faUsers),
  logs: folder('Logs', '#8a94a6', faScroll),
  'crash-reports': folder('Crash reports', '#e53935', faBug),
  cache: folder('Cache', '#90a4ae', faClock),
  backups: folder('Backups', '#ff9800', faBoxArchive),
  libraries: folder('Libraries', '#8d6e63', faBook),
  versions: folder('Versions', '#5c6bc0', faTag),
  datapacks: folder('Datapacks', '#26a69a', faLayerGroup),
  resourcepacks: folder('Resource packs', '#ec407a', faPalette),
  shaderpacks: folder('Shader packs', '#ab47bc', faWandMagicSparkles),
  saves: folder('Saves', '#43a047', faHardDrive),
  scripts: folder('Scripts', '#4eaa25', faTerminal),
  source: folder('Source', '#42a5f5', faCode),
  build: folder('Build output', '#8d99a6', faHammer),
  'node-modules': folder('node_modules', '#8cc84b', faBoxOpen, faNodeJs),
  git: folder('Git', '#f05032', faCodeBranch, faGitAlt),
  github: folder('GitHub', '#8d99a6', faCodeBranch, faGithub),
  ide: folder('Editor settings', '#2196f3', faWrench),
  web: folder('Web', '#26a69a', faGlobe),
  images: folder('Images', '#26a69a', faImages),
  audio: folder('Audio', '#ab47bc', faMusic),
  video: folder('Video', '#ef5350', faFilm),
  docs: folder('Documentation', '#519aba', faBookOpen),
  tests: folder('Tests', '#66bb6a', faFlask),
  bin: folder('Binaries', '#90a4ae', faMicrochip),
  data: folder('Data', '#5c6bc0', faDatabase),
  database: folder('Database', '#336791', faDatabase),
  certs: folder('Certificates', '#c9a227', faCertificate),
  home: folder('Home', '#42a5f5', faHouse),
  defaultconfigs: folder('Default configs', '#78909c', faGears),
  kubejs: folder('KubeJS', '#f7df1e', faFileCode, faJs),
  journeymap: folder('JourneyMap', '#43a047', faCompass),
  map: folder('Map', '#43a047', faMap),
  generic: folder('Folder', '#90a4ae', faFolder),
});

const extensionTable: Record<string, string[]> = {
  java: ['java'],
  class: ['class'],
  jar: ['jar', 'war', 'ear'],
  kotlin: ['kt', 'kts'],
  groovy: ['groovy'],
  gradle: ['gradle'],
  scala: ['scala', 'sc'],
  python: ['py', 'pyw', 'pyi'],
  javascript: ['js', 'mjs', 'cjs'],
  typescript: ['ts', 'mts', 'cts'],
  jsx: ['jsx', 'tsx'],
  vue: ['vue'],
  json: ['json', 'jsonc', 'json5', 'jsonl'],
  yaml: ['yml', 'yaml'],
  toml: ['toml'],
  properties: ['properties'],
  config: ['ini', 'cfg', 'conf', 'config', 'editorconfig', 'prettierrc', 'eslintrc'],
  xml: ['xml', 'xsd', 'xsl', 'plist'],
  html: ['html', 'htm', 'xhtml'],
  css: ['css'],
  sass: ['scss', 'sass'],
  less: ['less'],
  markdown: ['md', 'markdown', 'mdx'],
  text: ['txt', 'text', 'rst'],
  log: ['log'],
  shell: ['sh', 'bash', 'zsh', 'fish'],
  batch: ['bat', 'cmd'],
  powershell: ['ps1', 'psm1', 'psd1'],
  rust: ['rs'],
  go: ['go'],
  c: ['c', 'h'],
  cpp: ['cpp', 'cc', 'cxx', 'hpp', 'hh', 'hxx'],
  csharp: ['cs'],
  dotnet: ['sln', 'csproj', 'vbproj', 'fsproj'],
  php: ['php'],
  ruby: ['rb', 'gemspec'],
  lua: ['lua'],
  perl: ['pl', 'pm'],
  swift: ['swift'],
  dart: ['dart'],
  r: ['r', 'rmd'],
  sql: ['sql'],
  database: ['db', 'db3', 'sqlite', 'sqlite3', 'mdb', 'accdb'],
  diff: ['patch', 'diff'],
  proto: ['proto'],
  graphql: ['graphql', 'gql'],
  terraform: ['tf', 'tfvars'],
  notebook: ['ipynb'],
  vb: ['vb'],
  asm: ['asm', 's'],
  wasm: ['wasm', 'wat'],
  zig: ['zig'],
  nim: ['nim'],
  elixir: ['ex', 'exs'],
  erlang: ['erl', 'hrl'],
  haskell: ['hs'],
  clojure: ['clj', 'cljs', 'cljc'],
  ocaml: ['ml', 'mli'],
  fsharp: ['fs', 'fsx'],
  make: ['mk', 'cmake'],
  image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'ico', 'tif', 'tiff', 'avif', 'heic'],
  svg: ['svg'],
  audio: ['mp3', 'wav', 'ogg', 'flac', 'aac', 'm4a', 'opus', 'aiff', 'aif', 'weba'],
  video: ['mp4', 'mkv', 'webm', 'mov', 'avi', 'm4v', 'wmv', 'flv'],
  archive: ['zip', 'tar', 'gz', 'tgz', 'bz2', 'xz', '7z', 'rar', 'zst', 'lz4', 'tbz2', 'txz'],
  pdf: ['pdf'],
  word: ['doc', 'docx', 'odt', 'rtf'],
  sheet: ['xls', 'xlsx', 'ods'],
  csv: ['csv', 'tsv'],
  slides: ['ppt', 'pptx', 'odp'],
  font: ['ttf', 'otf', 'woff', 'woff2', 'eot'],
  executable: ['exe', 'dll', 'so', 'dylib', 'bin', 'msi', 'com', 'o', 'a'],
  env: ['env'],
  lock: ['lock', 'pid', 'lck'],
  git: ['gitignore', 'gitattributes', 'gitmodules', 'gitkeep'],
  docker: ['dockerfile', 'dockerignore'],
  npm: ['npmrc'],
  certificate: ['pem', 'crt', 'cer', 'key', 'p12', 'pfx', 'jks', 'keystore', 'csr'],
  nbt: ['nbt', 'schem', 'schematic', 'litematic'],
  mca: ['mca', 'mcr'],
  dat: ['dat', 'dat_old'],
  mcfunction: ['mcfunction'],
  skript: ['sk'],
  torrent: ['torrent'],
  disk: ['iso', 'img'],
  android: ['apk', 'aab'],
  ipa: ['ipa'],
  package: ['deb', 'rpm'],
  backup: ['bak', 'old', 'backup', 'orig'],
  temp: ['tmp', 'swp', 'temp'],
};

const extensionMap = new Map<string, string>();
for (const [id, extensions] of Object.entries(extensionTable)) {
  for (const extension of extensions) {
    extensionMap.set(extension, id);
  }
}

const exactNames: Record<string, string> = {
  dockerfile: 'docker',
  '.dockerignore': 'docker',
  'docker-compose.yml': 'docker',
  'docker-compose.yaml': 'docker',
  'compose.yml': 'docker',
  'compose.yaml': 'docker',
  makefile: 'make',
  'cmakelists.txt': 'make',
  license: 'license',
  copying: 'license',
  readme: 'readme',
  'package.json': 'node',
  'package-lock.json': 'lock',
  'pnpm-lock.yaml': 'lock',
  'yarn.lock': 'lock',
  'cargo.lock': 'lock',
  'eula.txt': 'eula',
  'server.properties': 'properties',
  'pack.mcmeta': 'mcmeta',
  'level.dat': 'dat',
  'level.dat_old': 'dat',
  '.gitignore': 'git',
  '.gitattributes': 'git',
  '.gitmodules': 'git',
  '.gitlab-ci.yml': 'gitlab',
  '.npmrc': 'npm',
  '.editorconfig': 'config',
  '.prettierrc': 'config',
  '.eslintrc': 'config',
  'biome.json': 'config',
  'biome.jsonc': 'config',
  '.env': 'env',
};

const compoundExtensions: Array<[string, string]> = [
  ['.mv.db', 'database'],
  ['.h2.db', 'database'],
  ['.log.gz', 'archive'],
  ['.tar.gz', 'archive'],
  ['.tar.bz2', 'archive'],
  ['.tar.xz', 'archive'],
  ['.tar.zst', 'archive'],
  ['.d.ts', 'typescript'],
];

const mimeExact: Record<string, string> = {
  'image/svg+xml': 'svg',
  'application/json': 'json',
  'application/zip': 'archive',
  'application/gzip': 'archive',
  'application/x-gzip': 'archive',
  'application/x-tar': 'archive',
  'application/x-7z-compressed': 'archive',
  'application/x-rar-compressed': 'archive',
  'application/vnd.rar': 'archive',
  'application/zstd': 'archive',
  'application/pdf': 'pdf',
  'application/java-archive': 'jar',
  'application/xml': 'xml',
  'text/xml': 'xml',
  'text/html': 'html',
  'text/css': 'css',
  'text/markdown': 'markdown',
  'text/csv': 'csv',
  'text/yaml': 'yaml',
  'application/x-yaml': 'yaml',
  'application/toml': 'toml',
  'application/javascript': 'javascript',
  'text/javascript': 'javascript',
  'application/typescript': 'typescript',
  'text/x-sh': 'shell',
  'application/x-sh': 'shell',
  'text/x-shellscript': 'shell',
  'text/x-java-source': 'java',
  'text/x-java': 'java',
  'text/x-python': 'python',
  'text/x-c': 'c',
  'text/x-csrc': 'c',
  'text/x-c++': 'cpp',
  'text/x-c++src': 'cpp',
  'text/x-rust': 'rust',
  'text/x-go': 'go',
  'text/x-php': 'php',
  'application/x-httpd-php': 'php',
  'text/x-ruby': 'ruby',
  'text/x-lua': 'lua',
  'text/x-perl': 'perl',
  'text/x-kotlin': 'kotlin',
  'text/x-scala': 'scala',
  'text/x-csharp': 'csharp',
  'text/x-swift': 'swift',
  'text/x-sql': 'sql',
  'application/sql': 'sql',
  'application/msword': 'word',
  'application/vnd.ms-excel': 'sheet',
  'application/vnd.ms-powerpoint': 'slides',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'word',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'slides',
  'application/x-sqlite3': 'database',
  'application/vnd.sqlite3': 'database',
  'application/x-msdownload': 'executable',
  'application/vnd.android.package-archive': 'android',
  'text/plain': 'text',
};

const lastExtension = (lower: string): string | null => {
  const dot = lower.lastIndexOf('.');
  if (dot <= 0 || dot === lower.length - 1) {
    return null;
  }

  return lower.slice(dot + 1);
};

export function detectFileKind(name: string, mime?: string): string | null {
  const lower = name.trim().toLowerCase();
  if (lower) {
    const exact = exactNames[lower];
    if (exact) {
      return exact;
    }
    if (/^readme(\..+)?$/.test(lower)) {
      return 'readme';
    }
    if (/^(license|licence|copying)(\..+)?$/.test(lower)) {
      return 'license';
    }
    if (/^crash-.*\.txt$/.test(lower)) {
      return 'crash';
    }
    if (/^hs_err_pid.*\.log$/.test(lower)) {
      return 'crash';
    }
    if (/^\.env(\..+)?$/.test(lower) || lower.endsWith('.env')) {
      return 'env';
    }
    if (/^(docker-compose|compose)(\..+)?\.ya?ml$/.test(lower) || /^dockerfile(\..+)?$/.test(lower)) {
      return 'docker';
    }
    if (lower.endsWith('.dockerfile')) {
      return 'docker';
    }
    if (/^\.?(prettierrc|eslintrc|babelrc|stylelintrc)(\..+)?$/.test(lower)) {
      return 'config';
    }
    if (lower.endsWith('.lock')) {
      return 'lock';
    }

    for (const [suffix, id] of compoundExtensions) {
      if (lower.endsWith(suffix)) {
        return id;
      }
    }

    const extension = lastExtension(lower);
    if (extension) {
      const id = extensionMap.get(extension);
      if (id) {
        return id;
      }
    } else if (lower.startsWith('.')) {
      const id = extensionMap.get(lower.slice(1));
      if (id) {
        return id;
      }
    }
  }

  if (mime) {
    const type = mime.split(';')[0]!.trim().toLowerCase();
    const exact = mimeExact[type];
    if (exact) {
      return exact;
    }
    if (type.startsWith('image/')) {
      return 'image';
    }
    if (type.startsWith('audio/')) {
      return 'audio';
    }
    if (type.startsWith('video/')) {
      return 'video';
    }
    if (type.startsWith('font/')) {
      return 'font';
    }
    if (type.startsWith('text/')) {
      return 'text';
    }
  }

  return null;
}

const folderNames: Record<string, string> = {
  plugins: 'plugins',
  mods: 'mods',
  config: 'config',
  configs: 'config',
  settings: 'config',
  world: 'world',
  'dim-1': 'world',
  dim1: 'world',
  region: 'region',
  entities: 'region',
  poi: 'region',
  playerdata: 'players',
  players: 'players',
  stats: 'players',
  advancements: 'players',
  logs: 'logs',
  'crash-reports': 'crash-reports',
  cache: 'cache',
  '.cache': 'cache',
  tmp: 'cache',
  temp: 'cache',
  backups: 'backups',
  backup: 'backups',
  libraries: 'libraries',
  lib: 'libraries',
  libs: 'libraries',
  versions: 'versions',
  datapacks: 'datapacks',
  resourcepacks: 'resourcepacks',
  shaderpacks: 'shaderpacks',
  saves: 'saves',
  scripts: 'scripts',
  src: 'source',
  source: 'source',
  dist: 'build',
  build: 'build',
  out: 'build',
  target: 'build',
  node_modules: 'node-modules',
  '.git': 'git',
  '.github': 'github',
  '.vscode': 'ide',
  '.idea': 'ide',
  public: 'web',
  www: 'web',
  htdocs: 'web',
  static: 'web',
  assets: 'web',
  images: 'images',
  img: 'images',
  textures: 'images',
  sounds: 'audio',
  music: 'audio',
  audio: 'audio',
  videos: 'video',
  docs: 'docs',
  documentation: 'docs',
  test: 'tests',
  tests: 'tests',
  __tests__: 'tests',
  bin: 'bin',
  data: 'data',
  db: 'database',
  database: 'database',
  cert: 'certs',
  certs: 'certs',
  ssl: 'certs',
  home: 'home',
  user: 'home',
  defaultconfigs: 'defaultconfigs',
  kubejs: 'kubejs',
  journeymap: 'journeymap',
  bluemap: 'map',
  dynmap: 'map',
};

export function detectFolderKind(name: string): string | null {
  const lower = name.trim().toLowerCase();
  if (!lower) {
    return null;
  }

  const exact = folderNames[lower];
  if (exact) {
    return exact;
  }
  if (lower.endsWith('_nether') || lower.endsWith('_the_end')) {
    return 'world';
  }

  return null;
}

const iconLabelOverrides: Record<string, string> = {
  js: 'JavaScript',
  'node-js': 'Node.js',
  html5: 'HTML5',
  'css3-alt': 'CSS3',
  'git-alt': 'Git',
  'r-project': 'R',
  'square-js': 'JavaScript square',
  aws: 'AWS',
  npm: 'npm',
  php: 'PHP',
  golang: 'Go',
  vuejs: 'Vue',
  'file-zipper': 'File zipper',
};

const iconLabel = (iconName: string): string =>
  iconLabelOverrides[iconName] ?? iconName.charAt(0).toUpperCase() + iconName.slice(1).replace(/-/g, ' ');

const curatedIcons: IconDefinition[] = [
  faFile,
  faFileCode,
  faFileLines,
  faFileImage,
  faFileAudio,
  faFileVideo,
  faFileZipper,
  faFilePdf,
  faFolder,
  faFolderOpen,
  faFolderTree,
  faCube,
  faCubes,
  faGear,
  faGears,
  faSliders,
  faTerminal,
  faCode,
  faDatabase,
  faBug,
  faMusic,
  faFilm,
  faImage,
  faImages,
  faLock,
  faKey,
  faShield,
  faShieldHalved,
  faStar,
  faHeart,
  faBolt,
  faFire,
  faGlobe,
  faEarthAmericas,
  faPuzzlePiece,
  faScroll,
  faBook,
  faBookOpen,
  faBoxArchive,
  faBox,
  faUsers,
  faUser,
  faServer,
  faCloud,
  faLeaf,
  faGamepad,
  faDragon,
  faSkull,
  faCrown,
  faGem,
  faFlask,
  faRobot,
  faPaintbrush,
  faPalette,
  faMap,
  faCompass,
  faTree,
  faSeedling,
  faClock,
  faCalendar,
  faBell,
  faEnvelope,
  faLink,
  faTag,
  faFlag,
  faCircleInfo,
  faTriangleExclamation,
  faAnchor,
  faAtom,
  faBan,
  faBrain,
  faBullseye,
  faCamera,
  faChartLine,
  faCircleNodes,
  faCoins,
  faCommentDots,
  faDiagramProject,
  faDisplay,
  faDroplet,
  faEye,
  faFeather,
  faGhost,
  faHammer,
  faHatWizard,
  faHouse,
  faLayerGroup,
  faList,
  faMask,
  faMicrochip,
  faMoon,
  faMountain,
  faNetworkWired,
  faNoteSticky,
  faPaw,
  faPlug,
  faRocket,
  faSitemap,
  faSnowflake,
  faSun,
  faTable,
  faTrophy,
  faVolumeHigh,
  faWandMagicSparkles,
  faWrench,
  faJava,
  faPython,
  faJs,
  faRust,
  faGolang,
  faPhp,
  faDocker,
  faGitAlt,
  faGithub,
  faGitlab,
  faMarkdown,
  faHtml5,
  faCss3Alt,
  faSass,
  faNodeJs,
  faNpm,
  faYarn,
  faLinux,
  faWindows,
  faApple,
  faAndroid,
  faUnity,
  faSwift,
  faLaravel,
  faReact,
  faVuejs,
  faAngular,
  faDiscord,
  faSteam,
  faUbuntu,
  faDebian,
  faAws,
  faAmazon,
  faGoogle,
  faMicrosoft,
  faFigma,
  faGit,
  faJenkins,
  faWordpress,
];

const kindIcons: IconDefinition[] = [...Object.values(fileKinds), ...Object.values(folderKinds)].flatMap((entry) => [
  entry.classic,
  entry.brand,
  entry.minimal,
]);

function buildIconChoices(): IconChoice[] {
  const choices: IconChoice[] = [];
  const seenIcons = new Set<IconDefinition>();
  const seenKeys = new Set<string>();

  for (const icon of [...curatedIcons, ...kindIcons]) {
    if (seenIcons.has(icon)) {
      continue;
    }

    seenIcons.add(icon);

    let key = icon.iconName as string;
    if (seenKeys.has(key)) {
      key = `${key}-${icon.prefix}`;
      if (seenKeys.has(key)) {
        continue;
      }
    }

    seenKeys.add(key);
    choices.push({ key, label: iconLabel(icon.iconName), icon });
  }

  return choices;
}

export const iconChoices: IconChoice[] = buildIconChoices();

const iconChoiceMap = new Map(iconChoices.map((choice) => [choice.key, choice]));

export function findIconChoice(key: string): IconChoice | undefined {
  return iconChoiceMap.get(key);
}
