export function normalizePath(path: string): string {
  const parts: string[] = [];
  for (const part of path.trim().replaceAll('\\', '/').split('/')) {
    if (part === '' || part === '.') {
      continue;
    }

    if (part === '..') {
      parts.pop();
    } else {
      parts.push(part);
    }
  }

  return `/${parts.join('/')}`;
}

export function parentPath(path: string): string {
  const normalized = normalizePath(path);
  const index = normalized.lastIndexOf('/');

  return index <= 0 ? '/' : normalized.slice(0, index);
}

export function commonAncestor(paths: string[]): string {
  if (paths.length === 0) {
    return '/';
  }

  const parents = paths.map((path) => parentPath(path).split('/').filter(Boolean));
  const first = parents[0];
  const shared: string[] = [];
  for (const [index, segment] of first.entries()) {
    if (!parents.every((parent) => parent[index] === segment)) {
      break;
    }

    shared.push(segment);
  }

  return `/${shared.join('/')}`;
}

export function isInside(parent: string, child: string): boolean {
  if (parent === child) {
    return false;
  }

  return parent === '/' || child.startsWith(`${parent}/`);
}

function* ancestors(path: string) {
  let parent = parentPath(path);
  while (parent !== '/') {
    yield parent;
    parent = parentPath(parent);
  }
}

export function ancestorFolders(paths: string[]): Set<string> {
  const folders = new Set<string>();
  for (const path of paths) {
    for (const parent of ancestors(path)) {
      if (folders.has(parent)) {
        break;
      }

      folders.add(parent);
    }
  }

  return folders;
}

export function pruneNested(paths: string[]): string[] {
  const chosen = new Set(paths.map(normalizePath));
  chosen.delete('/');

  return [...chosen].filter((path) => {
    for (const parent of ancestors(path)) {
      if (chosen.has(parent)) {
        return false;
      }
    }

    return true;
  });
}
