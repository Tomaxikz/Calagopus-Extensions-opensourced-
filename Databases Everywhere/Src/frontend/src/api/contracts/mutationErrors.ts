export interface DbevMutationFailure {
  message: string;
  retryable: boolean;
  requiresReconciliation?: boolean;
  status: number | null;
  code: string | null;
  errorId: string | null;
  retryAfterMs?: number;
}

interface ErrorResponse {
  status?: unknown;
  data?: unknown;
  headers?: unknown;
}

function errorResponse(error: unknown): ErrorResponse | null {
  if (!error || typeof error !== 'object') {
    return null;
  }

  const response = (error as { response?: unknown }).response;
  return response && typeof response === 'object' ? (response as ErrorResponse) : null;
}

export function responseStatus(error: unknown): number | null {
  const status = errorResponse(error)?.status;
  return typeof status === 'number' ? status : null;
}

function embeddedErrorDetails(message: string | null): {
  message: string | null;
  code: string | null;
  errorId: string | null;
} {
  if (!message) {
    return { message: null, code: null, errorId: null };
  }
  const errorId = message.match(/\s*\(error id:\s*([^\s)]+)\)\s*$/iu)?.[1] ?? null;
  const withoutId = message.replace(/\s*\(error id:\s*[^\s)]+\)\s*$/iu, '').trim();
  const code = withoutId.match(/\s*\[([^\]]+)\]\s*$/u)?.[1] ?? null;
  const clean = withoutId.replace(/\s*\[[^\]]+\]\s*$/u, '').trim();
  return { message: clean || message, code, errorId };
}

function trimmedString(value: unknown): string | null {
  return typeof value === 'string' ? value.trim() : null;
}

function responseDetails(error: unknown): {
  status: number | null;
  message: string | null;
  code: string | null;
  errorId: string | null;
} {
  const response = errorResponse(error);
  const status = typeof response?.status === 'number' ? response.status : null;
  const data = response?.data;
  if (!data || typeof data !== 'object') {
    return { status, message: null, code: null, errorId: null };
  }
  const record = data as Record<string, unknown>;
  const firstError = Array.isArray(record.errors) ? record.errors[0] : null;
  const nested = firstError && typeof firstError === 'object' ? (firstError as Record<string, unknown>) : null;
  const candidate =
    record.error ??
    record.message ??
    record.detail ??
    nested?.detail ??
    nested?.message ??
    (Array.isArray(record.errors) ? record.errors.find((item) => typeof item === 'string') : null);
  const code = record.code ?? nested?.code;
  const errorId = record.error_id ?? nested?.error_id;
  const nestedCandidate =
    candidate && typeof candidate === 'object' && !Array.isArray(candidate)
      ? (candidate as Record<string, unknown>)
      : null;
  const candidateMessage =
    trimmedString(candidate) ?? trimmedString(nestedCandidate?.message) ?? trimmedString(nestedCandidate?.detail);
  const embedded = embeddedErrorDetails(candidateMessage);
  return {
    status,
    message: embedded.message,
    code: trimmedString(code) || trimmedString(nestedCandidate?.code) || embedded.code,
    errorId: trimmedString(errorId) || trimmedString(nestedCandidate?.error_id) || embedded.errorId,
  };
}

function retryAfterMilliseconds(error: unknown): number | undefined {
  const headers = errorResponse(error)?.headers;
  if (!headers || typeof headers !== 'object') {
    return undefined;
  }

  let value: unknown;
  if ('get' in headers && typeof headers.get === 'function') {
    value = headers.get('retry-after');
  } else {
    const record = headers as Record<string, unknown>;
    value = record['retry-after'] ?? record['Retry-After'];
  }
  if (typeof value !== 'string' && typeof value !== 'number') {
    return undefined;
  }
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.round(seconds * 1000);
  }
  const date = Date.parse(String(value));
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
}

const errorKindByStatus: Readonly<Record<number, string>> = {
  400: 'bad_request',
  401: 'unauthorized',
  403: 'forbidden',
  404: 'not_found',
  408: 'timeout',
  409: 'conflict',
  413: 'payload_too_large',
  415: 'unsupported_media_type',
  429: 'rate_limited',
  500: 'internal_error',
  503: 'service_unavailable',
};

const knownErrorKinds = new Set(Object.values(errorKindByStatus));

function canonicalKind(status: number | null, code: string | null): string | null {
  const normalizedCode = code?.trim().toLowerCase();
  if (normalizedCode && knownErrorKinds.has(normalizedCode)) {
    return normalizedCode;
  }
  return status === null ? null : (errorKindByStatus[status] ?? null);
}

function humanDaemonMessage(message: string | null, kind: string): string | null {
  if (!message) {
    return null;
  }
  const normalized = message
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/gu, '_');
  return normalized === kind ? null : message;
}

export function dbevMutationFailure(error: unknown, fallback: string): DbevMutationFailure {
  const details = responseDetails(error);
  const kind = canonicalKind(details.status, details.code);
  const metadata = { status: details.status, code: details.code ?? kind, errorId: details.errorId };
  if (kind === 'bad_request') {
    return {
      message: details.message ?? fallback,
      retryable: false,
      ...metadata,
    };
  }
  if (kind === 'unauthorized') {
    return {
      message:
        'DatabasesEverywhere credentials are expired or invalid. Ask an administrator to update the node credentials.',
      retryable: false,
      ...metadata,
    };
  }
  if (kind === 'forbidden') {
    return {
      message: 'The DatabasesEverywhere token is missing the required scope for this operation.',
      retryable: false,
      ...metadata,
    };
  }
  if (kind === 'not_found') {
    return {
      message:
        details.message ?? 'The requested DatabasesEverywhere resource was not found. Refresh and reconcile its state.',
      retryable: false,
      requiresReconciliation: true,
      ...metadata,
    };
  }
  if (kind === 'timeout') {
    return {
      message: details.message ?? 'The DatabasesEverywhere operation timed out.',
      retryable: false,
      requiresReconciliation: true,
      ...metadata,
    };
  }
  if (kind === 'conflict') {
    return {
      message:
        details.message ?? 'DatabasesEverywhere rejected the operation because the current state conflicts with it.',
      retryable: false,
      requiresReconciliation: true,
      ...metadata,
    };
  }
  if (kind === 'payload_too_large') {
    return {
      message: 'The request exceeds the upload maximum configured for this DatabasesEverywhere node.',
      retryable: false,
      ...metadata,
    };
  }
  if (kind === 'unsupported_media_type') {
    return {
      message: 'DatabasesEverywhere expected a JSON or application/octet-stream request.',
      retryable: false,
      ...metadata,
    };
  }
  if (kind === 'rate_limited') {
    return {
      message: details.message ?? 'The database host is rate limited. Keep the current form and retry shortly.',
      retryable: true,
      ...metadata,
      retryAfterMs: retryAfterMilliseconds(error),
    };
  }
  if (kind === 'service_unavailable') {
    return {
      message: humanDaemonMessage(details.message, kind) ?? 'Database agent is restarting or temporarily unavailable.',
      retryable: true,
      ...metadata,
    };
  }
  if (kind === 'internal_error') {
    return {
      message:
        details.message ??
        (details.errorId
          ? `DatabasesEverywhere could not complete the request (error id: ${details.errorId}).`
          : 'DatabasesEverywhere could not complete the request.'),
      retryable: false,
      requiresReconciliation: true,
      ...metadata,
    };
  }
  if (details.status === null) {
    return {
      message: `${details.message ?? fallback} Check the current database and transfer state before submitting again.`,
      retryable: false,
      requiresReconciliation: true,
      ...metadata,
    };
  }
  return {
    message: details.message ?? fallback,
    retryable: false,
    ...metadata,
  };
}
