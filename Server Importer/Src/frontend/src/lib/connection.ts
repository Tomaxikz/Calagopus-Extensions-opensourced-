import type { Profile, Protocol, TestResult } from '../api/importer.ts';
import type { Connection, ConnState } from '../types/importer.ts';

export const DEFAULT_PORTS: Record<Protocol, number> = { sftp: 22, ftp: 21, scp: 22 };

export const emptyConn = (): ConnState => ({
  profile: null,
  hasPassword: false,
  hasSshKey: false,
  hasPassphrase: false,
  protocol: 'sftp',
  authMethod: 'password',
  host: '',
  port: DEFAULT_PORTS.sftp,
  username: '',
  password: '',
  sshKey: '',
  passphrase: '',
  fingerprint: '',
});

export const connFromProfile = (profile: Profile): ConnState => ({
  profile: profile.uuid,
  hasPassword: profile.has_password,
  hasSshKey: profile.has_ssh_key,
  hasPassphrase: profile.has_ssh_key_passphrase,
  protocol: profile.protocol,
  authMethod: profile.protocol === 'ftp' ? 'password' : profile.auth_method,
  host: profile.host,
  port: profile.port,
  username: profile.username,
  password: '',
  sshKey: '',
  passphrase: '',
  fingerprint: profile.host_key_fingerprint ?? '',
});

export function applyConnPatch(conn: ConnState, patch: Partial<ConnState>): ConnState {
  const next: ConnState = { ...conn, ...patch };

  if (conn.profile !== null && (patch.profile === undefined || patch.profile === null)) {
    // Edited connection details can no longer use the profile's stored credentials.
    next.profile = null;
    next.hasPassword = false;
    next.hasSshKey = false;
    next.hasPassphrase = false;
  }

  const protocol = patch.protocol ?? conn.protocol;
  const protocolChanged = protocol !== conn.protocol;
  if (protocolChanged && patch.port === undefined) {
    next.port = DEFAULT_PORTS[protocol];
  }

  if (next.protocol === 'ftp') {
    next.authMethod = 'password';
  }

  return next;
}

interface ParsedHost {
  host: string;
  protocol: Protocol | null;
  port: number | null;
}

function validPort(port: number | null): number | null {
  return port !== null && Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null;
}

export function parseHostInput(input: string): ParsedHost {
  let rest = input.trim();
  let protocol: Protocol | null = null;

  const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\//.exec(rest);
  if (scheme) {
    const name = scheme[1].toLowerCase();
    if (name === 'sftp' || name === 'ftp' || name === 'scp') {
      protocol = name;
    }
    rest = rest.slice(scheme[0].length);
  }

  const slash = rest.indexOf('/');
  if (slash >= 0) {
    rest = rest.slice(0, slash);
  }
  const at = rest.lastIndexOf('@');
  if (at >= 0) {
    rest = rest.slice(at + 1);
  }

  const bracket = /^\[([^\]]+)\](?::(\d{1,5}))?$/.exec(rest);
  if (bracket) {
    const port = bracket[2] ? Number(bracket[2]) : null;

    return { host: bracket[1], protocol, port: validPort(port) };
  }

  const colon = rest.lastIndexOf(':');
  const hasSingleColon = colon > 0 && rest.indexOf(':') === colon;
  const suffix = rest.slice(colon + 1);
  if (hasSingleColon && /^\d{1,5}$/.test(suffix)) {
    const port = validPort(Number(suffix));
    if (port !== null) {
      return { host: rest.slice(0, colon), protocol, port };
    }
  }

  return { host: rest, protocol, port: null };
}

export function normalizeHost(conn: ConnState): ConnState {
  const parsed = parseHostInput(conn.host);
  if (parsed.host === conn.host && parsed.protocol === null && parsed.port === null) {
    return conn;
  }

  const patch: Partial<ConnState> = { host: parsed.host };
  if (parsed.protocol) {
    patch.protocol = parsed.protocol;
  }

  if (parsed.port !== null) {
    patch.port = parsed.port;
  } else if (parsed.protocol) {
    patch.port = DEFAULT_PORTS[parsed.protocol];
  }

  return applyConnPatch(conn, patch);
}

export function toConnection(conn: ConnState): Connection {
  const value = normalizeHost(conn);
  const usesPassword = value.authMethod === 'password';
  const usesSshKey = value.authMethod === 'ssh_key';
  const fingerprint = value.protocol === 'ftp' ? null : value.fingerprint.trim();

  return {
    profile: value.profile,
    protocol: value.protocol,
    auth_method: value.authMethod,
    host: value.host.trim(),
    port: value.port,
    username: value.username.trim(),
    password: usesPassword ? value.password || null : null,
    ssh_key: usesSshKey ? value.sshKey || null : null,
    ssh_key_passphrase: usesSshKey ? value.passphrase || null : null,
    host_key_fingerprint: fingerprint || null,
  };
}

export function connReady(conn: ConnState): boolean {
  const value = normalizeHost(conn);
  if (value.host.trim() === '' || value.username.trim() === '') {
    return false;
  }

  return value.port >= 1 && value.port <= 65535;
}

export function connectionTestMessage(result: TestResult): string {
  return result.message || (result.ok ? 'Connection successful' : 'Connection failed');
}
