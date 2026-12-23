import type { PartSummary, Provided } from './sdk/parts.tsx';

interface Entry {
  title: string;
  providers: Map<string, Provided<unknown>>;
  users: Set<string>;
}

export class PartRegistry {
  private readonly entries = new Map<string, Entry>();
  private readonly listeners = new Set<() => void>();
  private version = 0;

  private entry(key: string, title?: string): Entry {
    const label = title?.trim();
    let entry = this.entries.get(key);
    if (!entry) {
      entry = { title: label || key, providers: new Map(), users: new Set() };
      this.entries.set(key, entry);
    } else if (label && entry.title === key) {
      entry.title = label;
    }

    return entry;
  }

  private changed() {
    this.version += 1;
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        // A broken listener must not stop the others.
      }
    }
  }

  provide(key: string, title: string | undefined, provider: Provided<unknown>): boolean {
    if (typeof key !== 'string' || !key.trim()) {
      return false;
    }
    if (typeof provider?.id !== 'string' || !provider.id.trim()) {
      return false;
    }

    const entry = this.entry(key, title);
    const existing = entry.providers.get(provider.id);
    if (existing) {
      return existing.value === provider.value;
    }

    entry.providers.set(provider.id, {
      id: provider.id,
      label: typeof provider.label === 'string' && provider.label.trim() ? provider.label : provider.id,
      value: provider.value,
    });
    this.changed();

    return true;
  }

  list(key: string): Provided<unknown>[] {
    return Array.from(this.entries.get(key)?.providers.values() ?? []);
  }

  use(key: string, title: string | undefined, user: string): boolean {
    if (typeof key !== 'string' || !key.trim()) {
      return false;
    }
    if (typeof user !== 'string' || !user.trim()) {
      return false;
    }

    const entry = this.entry(key, title);
    if (!entry.users.has(user)) {
      entry.users.add(user);
      this.changed();
    }

    return true;
  }

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);

    return () => this.listeners.delete(listener);
  };

  readonly currentVersion = () => this.version;

  describe(): PartSummary[] {
    const parts = Array.from(this.entries, ([key, entry]) => ({
      key,
      title: entry.title,
      providers: Array.from(entry.providers.values(), ({ id, label }) => ({ id, label })),
      users: Array.from(entry.users),
    }));

    return parts.sort((a, b) => a.title.localeCompare(b.title));
  }
}
