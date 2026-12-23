export interface Part<T> {
  readonly key: string;
  readonly title: string;
  readonly accepts: (value: unknown) => value is T;
}

export interface Provided<T> {
  readonly id: string;
  readonly label: string;
  readonly value: T;
}

export interface PartSummary {
  key: string;
  title: string;
  providers: { id: string; label: string }[];
  users: string[];
}
