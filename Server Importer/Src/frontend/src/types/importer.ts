import type { AuthMethod, Protocol } from '../api/importer.ts';

export interface Connection {
  profile?: string | null;
  protocol: Protocol;
  auth_method: AuthMethod;
  host: string;
  port: number;
  username: string;
  password?: string | null;
  ssh_key?: string | null;
  ssh_key_passphrase?: string | null;
  host_key_fingerprint?: string | null;
}

export interface ProfileBody {
  name: string;
  connection: Connection;
  source_path: string;
  destination_path: string;
}

export type SymlinkMode = 'follow' | 'safe' | 'skip';

export interface ImportBody {
  connection: Connection;
  source_path: string;
  destination_path: string;
  selected_items: string[] | null;
  wipe: boolean;
  start_after: boolean;
  progress_mode: 'live' | 'scan';
  symlink_mode: SymlinkMode;
  verification: 'size' | 'checksum';
}

export interface ConnState {
  profile: string | null;
  hasPassword: boolean;
  hasSshKey: boolean;
  hasPassphrase: boolean;
  protocol: Protocol;
  authMethod: AuthMethod;
  host: string;
  port: number;
  username: string;
  password: string;
  sshKey: string;
  passphrase: string;
  fingerprint: string;
}

export interface SpeedSample {
  time: number;
  bytes: number;
}
