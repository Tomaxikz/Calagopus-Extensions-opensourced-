type ParsedDaemonApiUrl = {
  scheme: 'http' | 'https';
  hostname: string;
  port: number;
  normalizedUrl: string;
};

const ORIGIN_PARTS = /^(https?):\/\/(\[[^\]]+]|[^:/?#]+)(?::(\d+))?\/?$/i;

function normalizedHostname(endpoint: URL): string {
  return endpoint.hostname
    .replace(/^\[(.*)]$/, '$1')
    .replace(/\.$/, '')
    .toLowerCase();
}

function formatDaemonApiUrl(scheme: string, hostname: string, port: number): string {
  const authority = hostname.includes(':') ? `[${hostname}]` : hostname;
  return `${scheme}://${authority}:${port}`;
}

function isValidPort(port: number): boolean {
  return Number.isInteger(port) && port > 0 && port <= 65_535;
}

export function parseDaemonApiUrl(value: string): ParsedDaemonApiUrl | null {
  const trimmed = value.trim();
  const origin = ORIGIN_PARTS.exec(trimmed);
  if (!origin?.[3] || origin[2].includes('@')) {
    return null;
  }

  const scheme = origin[1].toLowerCase() as ParsedDaemonApiUrl['scheme'];
  const rawHostname = origin[2].replace(/^\[(.*)]$/, '$1');
  const port = Number(origin[3]);
  if (!isValidPort(port)) {
    return null;
  }

  try {
    const endpoint = new URL(trimmed);
    if (!isHttpOriginUrl(endpoint)) {
      return null;
    }
    const hostname = normalizedHostname(endpoint);
    if (!isValidApiHostname(rawHostname, hostname)) {
      return null;
    }
    return { scheme, hostname, port, normalizedUrl: formatDaemonApiUrl(scheme, hostname, port) };
  } catch {
    return null;
  }
}

export function normalizePublicDatabaseHost(value: string): string {
  const trimmed = value.trim();
  const bracketed = /^\[([^\]]+)](?::\d+)?$/.exec(trimmed);
  if (bracketed) {
    return bracketed[1];
  }

  const separator = trimmed.lastIndexOf(':');
  if (separator > 0 && trimmed.indexOf(':') === separator && /^\d+$/.test(trimmed.slice(separator + 1))) {
    return trimmed.slice(0, separator);
  }

  return trimmed;
}

export function normalizeStoredDaemonApiUrl(value: string, fallbackPort: number): string {
  const parsed = parseDaemonApiUrl(value);
  if (parsed) {
    return parsed.normalizedUrl;
  }
  try {
    const trimmed = value.trim();
    const endpoint = new URL(trimmed);
    if (!isHttpOriginUrl(endpoint)) {
      return value;
    }
    // URL.port omits an explicitly supplied default port such as HTTPS 443.
    const port = Number(ORIGIN_PARTS.exec(trimmed)?.[3] ?? (endpoint.port || fallbackPort));
    if (!isValidPort(port)) {
      return value;
    }
    return formatDaemonApiUrl(endpoint.protocol.slice(0, -1), normalizedHostname(endpoint), port);
  } catch {
    return value;
  }
}

export function isLoopbackHost(host: string) {
  const normalized = host
    .trim()
    .toLowerCase()
    .replace(/^\[(.*)]$/, '$1');
  return (
    normalized === 'localhost' || normalized === '::1' || (normalized.startsWith('127.') && isIpv4Address(normalized))
  );
}

function isHttpOriginUrl(origin: URL): boolean {
  return (origin.protocol === 'http:' || origin.protocol === 'https:') && origin.href === `${origin.origin}/`;
}

export function isHttpOrigin(value: string): boolean {
  try {
    return isHttpOriginUrl(new URL(value));
  } catch {
    return false;
  }
}

function isIpv4Address(value: string) {
  const parts = value.split('.');
  return parts.length === 4 && parts.every((part) => /^(?:0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255);
}

function isDnsHostname(value: string) {
  if (
    !value ||
    value.length > 253 ||
    [...value].some((character) => character.charCodeAt(0) > 127) ||
    value.endsWith('.')
  ) {
    return false;
  }
  const labels = value.split('.');
  return labels.every(
    (label) =>
      label.length > 0 &&
      label.length <= 63 &&
      !label.startsWith('-') &&
      !label.endsWith('-') &&
      /^[a-z0-9-]+$/i.test(label),
  );
}

function isValidApiHostname(rawHostname: string, parsedHostname: string) {
  const raw = rawHostname.toLowerCase();
  if (raw.includes(':')) {
    return parsedHostname.includes(':');
  }
  if (/^[\d.]+$/.test(raw)) {
    return isIpv4Address(raw) && parsedHostname === raw;
  }
  return isDnsHostname(raw) && isDnsHostname(parsedHostname);
}

export function isRemoteImportHost(value: string): boolean {
  const host = value.trim();
  if (isIpv4Address(host)) {
    return true;
  }
  const ipv6 = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
  if (ipv6.includes(':')) {
    try {
      return new URL(`http://[${ipv6}]`).hostname.length > 2;
    } catch {
      return false;
    }
  }
  const normalized = host.endsWith('.') ? host.slice(0, -1) : host;
  return (
    isDnsHostname(normalized) &&
    !normalized.split('.').every((label) => /^\d+$/.test(label) || /^0x[\da-f]+$/i.test(label))
  );
}
