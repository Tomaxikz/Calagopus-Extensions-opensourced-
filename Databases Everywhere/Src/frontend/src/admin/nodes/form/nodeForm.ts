import type { NodeInput, NodeRecord } from '../../../types/databases.ts';
import type { NodeFormValues } from './nodeFormSchema.ts';
import { normalizePublicDatabaseHost, normalizeStoredDaemonApiUrl, parseDaemonApiUrl } from './nodeEndpoint.ts';

export type { NodeFormValues } from './nodeFormSchema.ts';

export const protocols = [
  ['postgres', 'PostgreSQL', 20020, 'postgres:18.4'],
  ['mysql', 'MySQL', 3308, 'mysql:8.4'],
  ['mariadb', 'MariaDB', 20021, 'mariadb:12.3.2'],
  ['redis', 'Redis', 20022, 'redis:8.8.0'],
  ['valkey', 'Valkey', 20027, 'valkey/valkey:9.1.1'],
  ['mongodb', 'MongoDB', 20023, 'mongo:7.0.37'],
  ['clickhouse', 'ClickHouse', 20024, 'clickhouse/clickhouse-server:26.4.4.38'],
  ['qdrant', 'Qdrant', 20025, 'qdrant/qdrant:v1.18.2'],
] as const;
export type ProtocolKey = (typeof protocols)[number][0];

const LEGACY_API_IDENTITY_FIELDS = ['fqdn', 'trusted_hosts', 'allowed_hosts', 'url'];
const DEFAULT_GATEWAY_BIND_HOST = '0.0.0.0';
export const DEFAULT_CLICKHOUSE_HTTP_PORT = 20_026;

const pathValue = (root: Record<string, unknown>, path: string[]): unknown => {
  let current: unknown = root;
  for (const part of path) {
    if (!current || typeof current !== 'object' || Array.isArray(current)) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[part];
  }
  return current;
};

const stringValue = (root: Record<string, unknown>, path: string[], fallback = '') => {
  const value = pathValue(root, path);
  return typeof value === 'string' ? value : fallback;
};

const numberValue = (root: Record<string, unknown>, path: string[], fallback: number) => {
  const value = pathValue(root, path);
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
};

const nullableOverrideValue = (root: Record<string, unknown>, path: string[], fallback: number) => {
  const value = pathValue(root, path);
  if (value === null) {
    return 0;
  }
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
};

const booleanValue = (root: Record<string, unknown>, path: string[], fallback: boolean) => {
  const value = pathValue(root, path);
  return typeof value === 'boolean' ? value : fallback;
};

const stringsValue = (root: Record<string, unknown>, path: string[], fallback: string[]) => {
  const value = pathValue(root, path);
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : fallback;
};

function parseBind(bind: string, fallbackPort: number) {
  const separator = bind.lastIndexOf(':');
  if (separator < 1) {
    return { host: DEFAULT_GATEWAY_BIND_HOST, port: fallbackPort };
  }
  const port = Number(bind.slice(separator + 1));
  return {
    host: bind.slice(0, separator),
    port: Number.isInteger(port) && port > 0 && port <= 65_535 ? port : fallbackPort,
  };
}

function protocolFormValues(configuration: Record<string, unknown>): NodeFormValues['config']['protocols'] {
  return Object.fromEntries(
    protocols.map(([protocol, , defaultPort, defaultImage]) => {
      const bind = parseBind(stringValue(configuration, [protocol, 'bind']), defaultPort);
      const base = {
        enabled: booleanValue(configuration, [protocol, 'enabled'], true),
        bindHost: bind.host,
        port: bind.port,
        tls: booleanValue(configuration, [protocol, 'tls'], false),
        image: stringValue(configuration, ['images', protocol], defaultImage),
        allowedImages: stringsValue(
          configuration,
          ['images', 'allowed', protocol],
          protocol === 'mongodb' ? [defaultImage, 'mongo:8.3.4'] : [defaultImage],
        ),
      };
      if (protocol !== 'clickhouse') {
        return [protocol, base];
      }

      const http = parseBind(stringValue(configuration, ['clickhouse', 'http_bind']), DEFAULT_CLICKHOUSE_HTTP_PORT);
      return [protocol, { ...base, httpBindHost: http.host, httpPort: http.port }];
    }),
  ) as NodeFormValues['config']['protocols'];
}

export function initialNodeFormValues(node?: NodeRecord): NodeFormValues {
  const configuration = node?.configuration ?? {};
  const configuredApiPort = numberValue(configuration, ['api', 'port'], 8090);
  const apiUrl = node?.api_url ? normalizeStoredDaemonApiUrl(node.api_url, configuredApiPort) : '';
  const parsedApiUrl = parseDaemonApiUrl(apiUrl);
  const configuredLogsPath = stringValue(configuration, ['paths', 'logs'], '/var/lib/dbev/logs');
  const storedDiskMode = stringValue(configuration, ['disk', 'mode'], 'auto');
  const diskMode = storedDiskMode === 'none' ? 'soft_scanner' : storedDiskMode;

  return {
    name: node?.name ?? '',
    deploymentPolicy: node?.deployment_policy ?? 'dedicated_only',
    apiUrl,
    publicHost: normalizePublicDatabaseHost(node?.public_host ?? ''),
    defaultCpuCores: node?.default_cpu_cores ?? 0.5,
    defaultMemoryMib: node?.default_memory_mib ?? 512,
    defaultDiskMib: node?.default_disk_mib ?? 1024,
    defaultPoolCpuCores: node?.default_pool_limits?.cpu_cores ?? 1,
    defaultPoolMemoryMib: node?.default_pool_limits?.memory_mib ?? 1024,
    defaultPoolDiskMib: node?.default_pool_limits?.disk_mib ?? 16384,
    defaultPoolMaxDatabases: node?.default_pool_limits?.max_tenants ?? 8,
    enabled: node?.enabled ?? true,
    config: {
      debug: booleanValue(configuration, ['debug'], false),
      protocols: protocolFormValues(configuration),
      databaseTls: {
        cert: stringValue(configuration, ['tls', 'cert']),
        key: stringValue(configuration, ['tls', 'key']),
      },

      api: {
        bindPortOverride: parsedApiUrl && configuredApiPort !== parsedApiUrl.port ? configuredApiPort : 0,
        trustedOrigins: stringsValue(configuration, ['api', 'trusted_origins'], []),
        sslCert: stringValue(configuration, ['api', 'ssl', 'cert']),
        sslKey: stringValue(configuration, ['api', 'ssl', 'key']),
        requireClientCert: booleanValue(configuration, ['api', 'ssl', 'require_client_cert'], false),
        clientCa: stringValue(configuration, ['api', 'ssl', 'client_ca']),
      },

      allocation: {
        preventCpuOverallocation: booleanValue(configuration, ['allocation', 'prevent_cpu_overallocation'], true),
        preventMemoryOverallocation: booleanValue(configuration, ['allocation', 'prevent_memory_overallocation'], true),
        preventDiskOverallocation: booleanValue(configuration, ['allocation', 'prevent_disk_overallocation'], true),
        maxMemoryMib: numberValue(configuration, ['allocation', 'max_memory_mib'], 0),
        maxDiskMib: numberValue(configuration, ['allocation', 'max_disk_mib'], 0),
        reservedMemoryMib: numberValue(configuration, ['allocation', 'reserved_memory_mib'], 512),
        reservedDiskMib: numberValue(configuration, ['allocation', 'reserved_disk_mib'], 2048),
      },

      backups: {
        enabled: booleanValue(configuration, ['backups', 'enabled'], false),
        intervalMinutes: numberValue(configuration, ['backups', 'interval_minutes'], 1440),
        runOnStartup: booleanValue(configuration, ['backups', 'run_on_startup'], false),
        retentionKeepLatestPerInstance: numberValue(
          configuration,
          ['backups', 'retention_keep_latest_per_instance'],
          7,
        ),
        retentionMaxAgeDays: numberValue(configuration, ['backups', 'retention_max_age_days'], 30),
        storageDriver: stringValue(configuration, ['backups', 'storage', 'driver'], 'local') as
          | 'local'
          | 's3'
          | 'kopia',
        s3: {
          bucket: stringValue(configuration, ['backups', 'storage', 's3', 'bucket']),
          region: stringValue(configuration, ['backups', 'storage', 's3', 'region'], 'us-east-1'),
          endpoint: stringValue(configuration, ['backups', 'storage', 's3', 'endpoint']),
          prefix: stringValue(configuration, ['backups', 'storage', 's3', 'prefix'], 'dbev'),
          pathStyle: booleanValue(configuration, ['backups', 'storage', 's3', 'path_style'], false),
          allowHttp: booleanValue(configuration, ['backups', 'storage', 's3', 'allow_http'], false),
          requestTimeoutSeconds: numberValue(
            configuration,
            ['backups', 'storage', 's3', 'request_timeout_seconds'],
            900,
          ),
          maxRetries: numberValue(configuration, ['backups', 'storage', 's3', 'max_retries'], 3),
        },
        kopia: {
          executable: stringValue(configuration, ['backups', 'storage', 'kopia', 'executable'], '/usr/local/bin/kopia'),
          configFile: stringValue(configuration, ['backups', 'storage', 'kopia', 'config_file']),
          operationTimeoutSeconds: numberValue(
            configuration,
            ['backups', 'storage', 'kopia', 'operation_timeout_seconds'],
            3600,
          ),
        },
        browsing: {
          enabled: booleanValue(configuration, ['backups', 'browsing', 'enabled'], true),
          maxObjects: numberValue(configuration, ['backups', 'browsing', 'max_objects'], 256),
          maxPreviewObjects: numberValue(configuration, ['backups', 'browsing', 'max_preview_objects'], 32),
          previewRowsPerObject: numberValue(configuration, ['backups', 'browsing', 'preview_rows_per_object'], 10),
          maxRowBytes: numberValue(configuration, ['backups', 'browsing', 'max_row_bytes'], 4096),
          maxCatalogBytes: numberValue(configuration, ['backups', 'browsing', 'max_catalog_bytes'], 1_048_576),
        },
      },

      artifacts: {
        streamExportsOnly: booleanValue(configuration, ['artifacts', 'stream_exports_only'], false),
        maxArtifactsPerInstance: numberValue(configuration, ['artifacts', 'max_artifacts_per_instance'], 20),
        retentionKeepLatest: numberValue(configuration, ['artifacts', 'retention_keep_latest'], 20),
        retentionMaxAgeDays: numberValue(configuration, ['artifacts', 'retention_max_age_days'], 30),
        importUploadMaxBytes: numberValue(configuration, ['artifacts', 'import_upload_max_bytes'], 8_589_934_592),
        importUploadMaxTotalBytes: numberValue(
          configuration,
          ['artifacts', 'import_upload_max_total_bytes'],
          34_359_738_368,
        ),
        importUploadMaxPerInstance: numberValue(configuration, ['artifacts', 'import_upload_max_per_instance'], 4),
        importUploadMaxConcurrent: numberValue(configuration, ['artifacts', 'import_upload_max_concurrent'], 2),
        importUploadTtlHours: numberValue(configuration, ['artifacts', 'import_upload_ttl_hours'], 24),
        importUploadTimeoutSeconds: numberValue(configuration, ['artifacts', 'import_upload_timeout_seconds'], 3_600),
        importUploadIdleTimeoutSeconds: numberValue(
          configuration,
          ['artifacts', 'import_upload_idle_timeout_seconds'],
          30,
        ),
        scheduler: {
          dynamicLimiterEnabled: booleanValue(
            configuration,
            ['artifacts', 'import_export_scheduler', 'dynamic_limiter_enabled'],
            true,
          ),
          maxQueuedJobs: numberValue(configuration, ['artifacts', 'import_export_scheduler', 'max_queued_jobs'], 1024),
          maxQueuedJobsPerInstance: numberValue(
            configuration,
            ['artifacts', 'import_export_scheduler', 'max_queued_jobs_per_instance'],
            32,
          ),
          manualMaxActiveJobs: numberValue(
            configuration,
            ['artifacts', 'import_export_scheduler', 'manual_max_active_jobs'],
            16,
          ),
          dynamicMaxActiveJobs: numberValue(
            configuration,
            ['artifacts', 'import_export_scheduler', 'dynamic_max_active_jobs'],
            256,
          ),
          dynamicMemoryBudgetMib: numberValue(
            configuration,
            ['artifacts', 'import_export_scheduler', 'dynamic_memory_budget_mib'],
            0,
          ),
          dynamicIoBudgetMib: numberValue(
            configuration,
            ['artifacts', 'import_export_scheduler', 'dynamic_io_budget_mib'],
            0,
          ),
          dynamicCpuUnits: numberValue(configuration, ['artifacts', 'import_export_scheduler', 'dynamic_cpu_units'], 0),
          starvationTimeoutSeconds: numberValue(
            configuration,
            ['artifacts', 'import_export_scheduler', 'starvation_timeout_seconds'],
            30,
          ),
          maxBypass: numberValue(configuration, ['artifacts', 'import_export_scheduler', 'max_bypass'], 8),
        },
      },

      daemon: {
        engine: stringValue(configuration, ['daemon', 'engine'], 'docker') as 'docker' | 'podman',
        socketPath: stringValue(configuration, ['daemon', 'socket_path']),
        containerReadOnlyRootfs: booleanValue(configuration, ['daemon', 'container_read_only_rootfs'], false),
        containerUsernsMode: stringValue(configuration, ['daemon', 'container_userns_mode']),
        containerSeccompProfile: stringValue(configuration, ['daemon', 'container_seccomp_profile']),
        containerApparmorProfile: stringValue(configuration, ['daemon', 'container_apparmor_profile']),
        containerSecurityOpts: stringsValue(configuration, ['daemon', 'container_security_opts'], []),
      },

      security: {
        apiBodyLimitBytes: numberValue(configuration, ['security', 'api_body_limit_bytes'], 1_048_576),
        apiRateLimitPerMinute: numberValue(configuration, ['security', 'api_rate_limit_per_minute'], 600),
        dbConnectionLimitPerMinute: numberValue(configuration, ['security', 'db_connection_limit_per_minute'], 240),
        pidsLimit: numberValue(configuration, ['security', 'pids_limit'], 512),
        pidsLimits: {
          postgres: nullableOverrideValue(configuration, ['security', 'pids_limits', 'postgres'], 0),
          mysql: nullableOverrideValue(configuration, ['security', 'pids_limits', 'mysql'], 0),
          mariadb: nullableOverrideValue(configuration, ['security', 'pids_limits', 'mariadb'], 0),
          redis: nullableOverrideValue(configuration, ['security', 'pids_limits', 'redis'], 0),
          valkey: nullableOverrideValue(configuration, ['security', 'pids_limits', 'valkey'], 0),
          mongodb: nullableOverrideValue(configuration, ['security', 'pids_limits', 'mongodb'], 0),
          clickhouse: nullableOverrideValue(configuration, ['security', 'pids_limits', 'clickhouse'], 4_096),
          qdrant: nullableOverrideValue(configuration, ['security', 'pids_limits', 'qdrant'], 0),
        },
        remoteImport: {
          enabled: booleanValue(configuration, ['security', 'remote_import', 'enabled'], true),
          allowPlaintext: booleanValue(configuration, ['security', 'remote_import', 'allow_plaintext'], false),
          allowedPrivateHosts: stringsValue(configuration, ['security', 'remote_import', 'allowed_private_hosts'], []),
          maxConcurrentJobs: numberValue(configuration, ['security', 'remote_import', 'max_concurrent_jobs'], 4),
          connectTimeoutSeconds: numberValue(
            configuration,
            ['security', 'remote_import', 'connect_timeout_seconds'],
            15,
          ),
          operationTimeoutSeconds: numberValue(
            configuration,
            ['security', 'remote_import', 'operation_timeout_seconds'],
            900,
          ),
          maxStagedBytes: numberValue(configuration, ['security', 'remote_import', 'max_staged_bytes'], 8_589_934_592),
        },
      },

      disk: {
        mode: diskMode as NodeFormValues['config']['disk']['mode'],
        fuseQuotaBinary: stringValue(configuration, ['disk', 'fuse_quota_binary'], 'embedded'),
        fuseQuotaBinarySha256: stringValue(configuration, ['disk', 'fuse_quota_binary_sha256']),
        fuseQuotaRescanIntervalSeconds: numberValue(configuration, ['disk', 'fuse_quota_rescan_interval_seconds'], 150),
        projectIdBase: numberValue(configuration, ['disk', 'project_id_base'], 200_000),
        softScanner: {
          scanIntervalSeconds: numberValue(configuration, ['disk', 'soft_scanner', 'scan_interval_seconds'], 15),
          useInotify: booleanValue(configuration, ['disk', 'soft_scanner', 'use_inotify'], true),
          fullScanIntervalSeconds: numberValue(
            configuration,
            ['disk', 'soft_scanner', 'full_scan_interval_seconds'],
            90,
          ),
          inotifyDebounceMilliseconds: numberValue(
            configuration,
            ['disk', 'soft_scanner', 'inotify_debounce_milliseconds'],
            500,
          ),
          maxDirtyPathsPerInstance: numberValue(
            configuration,
            ['disk', 'soft_scanner', 'max_dirty_paths_per_instance'],
            512,
          ),
          maxConcurrentScans: numberValue(configuration, ['disk', 'soft_scanner', 'max_concurrent_scans'], 2),
          maxEntriesPerScan: numberValue(configuration, ['disk', 'soft_scanner', 'max_entries_per_scan'], 1_000_000),
          scanTimeoutSeconds: numberValue(configuration, ['disk', 'soft_scanner', 'scan_timeout_seconds'], 30),
          maxConsecutiveScanFailures: numberValue(
            configuration,
            ['disk', 'soft_scanner', 'max_consecutive_scan_failures'],
            3,
          ),
          safetyReserveMib: numberValue(configuration, ['disk', 'soft_scanner', 'safety_reserve_mib'], 64),
          recoveryPercent: numberValue(configuration, ['disk', 'soft_scanner', 'recovery_percent'], 85),
          shutdownGraceSeconds: numberValue(configuration, ['disk', 'soft_scanner', 'shutdown_grace_seconds'], 30),
        },
      },

      paths: {
        data: stringValue(configuration, ['paths', 'data'], '/var/lib/dbev'),
        metadata: stringValue(configuration, ['paths', 'metadata'], '/var/lib/dbev/metadata'),
        volumes: stringValue(configuration, ['paths', 'volumes'], '/var/lib/dbev/volumes'),
        backups: stringValue(configuration, ['paths', 'backups'], '/var/lib/dbev/backups'),
        sockets: stringValue(configuration, ['paths', 'sockets'], '/run/dbev/sockets'),
        locks: stringValue(configuration, ['paths', 'locks'], '/run/dbev/locks'),
        logs: configuredLogsPath === '/var/log/dbev' ? '/var/lib/dbev/logs' : configuredLogsPath,
        artifacts: stringValue(configuration, ['paths', 'artifacts'], '/var/lib/dbev/artifacts'),
        exports: stringValue(configuration, ['paths', 'exports'], '/var/lib/dbev/artifacts/exports'),
        imports: stringValue(configuration, ['paths', 'imports'], '/var/lib/dbev/artifacts/imports'),
        fuse: stringValue(configuration, ['paths', 'fuse'], '/var/lib/dbev/fuse'),
        tmp: stringValue(configuration, ['paths', 'tmp'], '/var/lib/dbev/tmp'),
      },
    },

    secrets: {
      s3AccessKeyId: '',
      s3SecretAccessKey: '',
      s3SessionToken: '',
      kopiaRepositoryPassword: '',
      clearS3Credentials: false,
      clearKopiaRepositoryPassword: false,
    },
  };
}

function mergeConfiguration(
  base: Record<string, unknown>,
  replacement: Record<string, unknown>,
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(replacement)) {
    const current = merged[key];
    if (
      current &&
      value &&
      typeof current === 'object' &&
      typeof value === 'object' &&
      !Array.isArray(current) &&
      !Array.isArray(value)
    ) {
      merged[key] = mergeConfiguration(current as Record<string, unknown>, value as Record<string, unknown>);
    } else {
      merged[key] = value;
    }
  }
  return merged;
}

export function toNodeInput(
  values: NodeFormValues,
  existingConfiguration: Record<string, unknown> = {},
  options: { includeArtifactPolicy?: boolean } = {},
): NodeInput {
  const {
    api,
    allocation,
    artifacts,
    backups,
    daemon,
    databaseTls,
    debug,
    disk,
    paths,
    protocols: gateways,
    security,
  } = values.config;
  const apiEndpoint = parseDaemonApiUrl(values.apiUrl);
  if (!apiEndpoint) {
    throw new Error('invalid Daemon API URL');
  }
  const apiTlsEnabled = apiEndpoint.scheme === 'https';
  const apiBindPort = api.bindPortOverride || apiEndpoint.port;
  const includeArtifactPolicy = options.includeArtifactPolicy !== false;
  const configurationBase = includeArtifactPolicy
    ? existingConfiguration
    : withoutArtifactPolicy(existingConfiguration);
  const protocolConfiguration = Object.fromEntries(
    protocols.map(([protocol]) => {
      const value = gateways[protocol];
      return [
        protocol,
        {
          enabled: value.enabled,
          bind: `${value.bindHost}:${value.port}`,
          ...(protocol === 'clickhouse'
            ? {
                http_bind: `${gateways.clickhouse.httpBindHost}:${gateways.clickhouse.httpPort}`,
              }
            : {}),
          tls: value.tls,
        },
      ];
    }),
  );
  const images = Object.fromEntries(protocols.map(([protocol]) => [protocol, gateways[protocol].image]));
  const allowed = Object.fromEntries(
    protocols.map(([protocol]) => {
      const { image, allowedImages } = gateways[protocol];
      return [protocol, Array.from(new Set([image, ...allowedImages]))];
    }),
  );

  const configuration = mergeConfiguration(configurationBase, {
    debug,
    tls: { cert: databaseTls.cert, key: databaseTls.key },
    ...protocolConfiguration,

    api: {
      host: '0.0.0.0',
      port: apiBindPort,
      trusted_origins: api.trustedOrigins,
      ssl: {
        enabled: apiTlsEnabled,
        cert: api.sslCert,
        key: api.sslKey,
        require_client_cert: apiTlsEnabled && api.requireClientCert,
        client_ca: api.clientCa,
      },
    },

    security: {
      api_body_limit_bytes: security.apiBodyLimitBytes,
      api_rate_limit_per_minute: security.apiRateLimitPerMinute,
      db_connection_limit_per_minute: security.dbConnectionLimitPerMinute,
      self_upgrade_enabled: false,
      pids_limit: security.pidsLimit,
      pids_limits: Object.fromEntries(protocols.map(([protocol]) => [protocol, security.pidsLimits[protocol] || null])),
      remote_import: {
        enabled: security.remoteImport.enabled,
        allow_plaintext: security.remoteImport.allowPlaintext,
        allowed_private_hosts: security.remoteImport.allowedPrivateHosts,
        max_concurrent_jobs: security.remoteImport.maxConcurrentJobs,
        connect_timeout_seconds: security.remoteImport.connectTimeoutSeconds,
        operation_timeout_seconds: security.remoteImport.operationTimeoutSeconds,
        max_staged_bytes: security.remoteImport.maxStagedBytes,
      },
    },

    artifacts: {
      ...(includeArtifactPolicy
        ? {
            stream_exports_only: artifacts.streamExportsOnly,
            max_artifacts_per_instance: artifacts.maxArtifactsPerInstance,
          }
        : {}),
      retention_keep_latest: artifacts.retentionKeepLatest,
      retention_max_age_days: artifacts.retentionMaxAgeDays,
      import_upload_max_bytes: artifacts.importUploadMaxBytes,
      import_upload_max_total_bytes: artifacts.importUploadMaxTotalBytes,
      import_upload_max_per_instance: artifacts.importUploadMaxPerInstance,
      import_upload_max_concurrent: artifacts.importUploadMaxConcurrent,
      import_upload_ttl_hours: artifacts.importUploadTtlHours,
      import_upload_timeout_seconds: artifacts.importUploadTimeoutSeconds,
      import_upload_idle_timeout_seconds: artifacts.importUploadIdleTimeoutSeconds,
      import_export_scheduler: {
        dynamic_limiter_enabled: artifacts.scheduler.dynamicLimiterEnabled,
        max_queued_jobs: artifacts.scheduler.maxQueuedJobs,
        max_queued_jobs_per_instance: artifacts.scheduler.maxQueuedJobsPerInstance,
        manual_max_active_jobs: artifacts.scheduler.manualMaxActiveJobs,
        dynamic_max_active_jobs: artifacts.scheduler.dynamicMaxActiveJobs,
        dynamic_memory_budget_mib: artifacts.scheduler.dynamicMemoryBudgetMib,
        dynamic_io_budget_mib: artifacts.scheduler.dynamicIoBudgetMib,
        dynamic_cpu_units: artifacts.scheduler.dynamicCpuUnits,
        starvation_timeout_seconds: artifacts.scheduler.starvationTimeoutSeconds,
        max_bypass: artifacts.scheduler.maxBypass,
      },
    },

    backups: {
      enabled: backups.enabled,
      interval_minutes: backups.intervalMinutes,
      run_on_startup: backups.runOnStartup,
      retention_keep_latest_per_instance: backups.retentionKeepLatestPerInstance,
      retention_max_age_days: backups.retentionMaxAgeDays,
      storage: {
        driver: backups.storageDriver,
        s3: {
          bucket: backups.s3.bucket,
          region: backups.s3.region,
          endpoint: backups.s3.endpoint,
          prefix: backups.s3.prefix,
          access_key_id: '',
          secret_access_key: '',
          session_token: '',
          path_style: backups.s3.pathStyle,
          allow_http: backups.s3.allowHttp,
          request_timeout_seconds: backups.s3.requestTimeoutSeconds,
          max_retries: backups.s3.maxRetries,
        },
        kopia: {
          executable: backups.kopia.executable,
          config_file: backups.kopia.configFile,
          repository_password: '',
          operation_timeout_seconds: backups.kopia.operationTimeoutSeconds,
        },
      },
      browsing: {
        enabled: backups.browsing.enabled,
        max_objects: backups.browsing.maxObjects,
        max_preview_objects: backups.browsing.maxPreviewObjects,
        preview_rows_per_object: backups.browsing.previewRowsPerObject,
        max_row_bytes: backups.browsing.maxRowBytes,
        max_catalog_bytes: backups.browsing.maxCatalogBytes,
      },
    },

    allocation: {
      prevent_cpu_overallocation: allocation.preventCpuOverallocation,
      prevent_memory_overallocation: allocation.preventMemoryOverallocation,
      prevent_disk_overallocation: allocation.preventDiskOverallocation,
      max_memory_mib: allocation.maxMemoryMib || null,
      max_disk_mib: allocation.maxDiskMib || null,
      reserved_memory_mib: allocation.reservedMemoryMib,
      reserved_disk_mib: allocation.reservedDiskMib,
    },

    disk: {
      mode: disk.mode,
      fuse_quota_binary: disk.fuseQuotaBinary,
      fuse_quota_binary_sha256: disk.fuseQuotaBinarySha256,
      fuse_quota_rescan_interval_seconds: disk.fuseQuotaRescanIntervalSeconds,
      project_id_base: disk.projectIdBase,
      soft_scanner: {
        scan_interval_seconds: disk.softScanner.scanIntervalSeconds,
        use_inotify: disk.softScanner.useInotify,
        full_scan_interval_seconds: disk.softScanner.fullScanIntervalSeconds,
        inotify_debounce_milliseconds: disk.softScanner.inotifyDebounceMilliseconds,
        max_dirty_paths_per_instance: disk.softScanner.maxDirtyPathsPerInstance,
        max_concurrent_scans: disk.softScanner.maxConcurrentScans,
        max_entries_per_scan: disk.softScanner.maxEntriesPerScan,
        scan_timeout_seconds: disk.softScanner.scanTimeoutSeconds,
        max_consecutive_scan_failures: disk.softScanner.maxConsecutiveScanFailures,
        safety_reserve_mib: disk.softScanner.safetyReserveMib,
        recovery_percent: disk.softScanner.recoveryPercent,
        shutdown_grace_seconds: disk.softScanner.shutdownGraceSeconds,
      },
    },

    daemon: {
      engine: daemon.engine,
      socket_path: daemon.socketPath,
      container_read_only_rootfs: daemon.containerReadOnlyRootfs,
      container_userns_mode: daemon.containerUsernsMode,
      container_seccomp_profile: daemon.containerSeccompProfile,
      container_apparmor_profile: daemon.containerApparmorProfile,
      container_security_opts: daemon.containerSecurityOpts,
    },

    images: { ...images, allowed },
    paths,
  });
  const apiConfiguration = configuration.api;
  if (apiConfiguration && typeof apiConfiguration === 'object' && !Array.isArray(apiConfiguration)) {
    for (const obsolete of LEGACY_API_IDENTITY_FIELDS) {
      delete (apiConfiguration as Record<string, unknown>)[obsolete];
    }
  }
  const secrets = values.secrets;
  const hasSecretPatch =
    secrets.s3AccessKeyId ||
    secrets.s3SecretAccessKey ||
    secrets.s3SessionToken ||
    secrets.kopiaRepositoryPassword ||
    secrets.clearS3Credentials ||
    secrets.clearKopiaRepositoryPassword;

  return {
    name: values.name,
    enabled: values.enabled,
    deployment_policy: values.deploymentPolicy,
    api_url: apiEndpoint.normalizedUrl,
    public_host: normalizePublicDatabaseHost(values.publicHost),
    default_cpu_cores: values.defaultCpuCores,
    default_memory_mib: values.defaultMemoryMib,
    default_disk_mib: values.defaultDiskMib,
    default_pool_limits: {
      cpu_cores: values.defaultPoolCpuCores,
      memory_mib: values.defaultPoolMemoryMib,
      disk_mib: values.defaultPoolDiskMib,
      max_tenants: values.defaultPoolMaxDatabases,
    },
    configuration,
    ...(hasSecretPatch
      ? {
          configuration_secrets: {
            s3_access_key_id: secrets.s3AccessKeyId || undefined,
            s3_secret_access_key: secrets.s3SecretAccessKey || undefined,
            s3_session_token: secrets.s3SessionToken || undefined,
            kopia_repository_password: secrets.kopiaRepositoryPassword || undefined,
            clear_s3_credentials: secrets.clearS3Credentials,
            clear_kopia_repository_password: secrets.clearKopiaRepositoryPassword,
          },
        }
      : {}),
  };
}

function withoutArtifactPolicy(configuration: Record<string, unknown>): Record<string, unknown> {
  const artifacts = configuration.artifacts;
  if (!artifacts || typeof artifacts !== 'object' || Array.isArray(artifacts)) {
    return configuration;
  }
  const {
    stream_exports_only: _streamExportsOnly,
    max_artifacts_per_instance: _maxArtifactsPerInstance,
    ...compatibleArtifacts
  } = artifacts as Record<string, unknown>;
  return { ...configuration, artifacts: compatibleArtifacts };
}
