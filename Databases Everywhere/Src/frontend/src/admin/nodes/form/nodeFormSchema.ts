import { z } from 'zod';
import { isHttpOrigin, isRemoteImportHost, normalizePublicDatabaseHost, parseDaemonApiUrl } from './nodeEndpoint.ts';
import { protocols } from './nodeForm.ts';

const MAX_IMPORT_BYTES = 8 * 1024 * 1024 * 1024;
const TRUSTED_ORIGIN_VALIDATION_ERROR =
  'Enter a complete HTTP(S) origin such as https://panel.example.com or https://panel.example.com:8443. Paths, credentials, queries, and fragments are not allowed.';

const REQUIRED = { error: 'Required' };

const hostName = z
  .string()
  .trim()
  .min(1, REQUIRED)
  .max(253)
  .refine((value) => !value.includes('/') && !value.match(/\s/), {
    error: 'Enter a host name without slashes or spaces.',
  });

const publicDatabaseHost = hostName.refine((value) => normalizePublicDatabaseHost(value) === value, {
  message: 'Enter a hostname or IP address without a port.',
});

const optionalAbsolutePath = z
  .string()
  .trim()
  .max(500)
  .refine((value) => !value || value.startsWith('/'));
const absolutePath = z.string().trim().startsWith('/').max(500);

const httpOrigin = z
  .string()
  .trim()
  .min(1, REQUIRED)
  .max(2048)
  .refine(isHttpOrigin, { message: TRUSTED_ORIGIN_VALIDATION_ERROR });

const imageReference = z
  .string()
  .trim()
  .min(1, REQUIRED)
  .max(255)
  .refine((image) => {
    const tail = image.split('/').at(-1) || '';
    const tag = tail.includes(':') ? tail.slice(tail.lastIndexOf(':') + 1) : '';
    return image.includes('@sha256:') || (tag.length > 0 && tag.toLowerCase() !== 'latest');
  });

const protocolConfigurationSchema = z.object({
  enabled: z.boolean(),
  bindHost: hostName,
  port: z.number().int().min(1).max(65_535),
  tls: z.boolean(),
  image: imageReference,
  allowedImages: z.array(imageReference).min(1).max(100),
});

const configurationSchema = z.object({
  debug: z.boolean(),
  protocols: z.object({
    postgres: protocolConfigurationSchema,
    mysql: protocolConfigurationSchema,
    mariadb: protocolConfigurationSchema,
    redis: protocolConfigurationSchema,
    valkey: protocolConfigurationSchema,
    mongodb: protocolConfigurationSchema,
    clickhouse: protocolConfigurationSchema.extend({
      httpBindHost: hostName,
      httpPort: z.number().int().min(1).max(65_535),
    }),
    qdrant: protocolConfigurationSchema,
  }),
  databaseTls: z.object({ cert: optionalAbsolutePath, key: optionalAbsolutePath }),

  api: z.object({
    bindPortOverride: z.number().int().min(0).max(65_535),
    trustedOrigins: z.array(httpOrigin).max(100),
    sslCert: optionalAbsolutePath,
    sslKey: optionalAbsolutePath,
    requireClientCert: z.boolean(),
    clientCa: optionalAbsolutePath,
  }),

  allocation: z.object({
    preventCpuOverallocation: z.boolean(),
    preventMemoryOverallocation: z.boolean(),
    preventDiskOverallocation: z.boolean(),
    maxMemoryMib: z.number().int().min(0).max(1_048_576),
    maxDiskMib: z.number().int().min(0),
    reservedMemoryMib: z.number().int().min(0).max(1_048_576),
    reservedDiskMib: z.number().int().min(0),
  }),

  backups: z.object({
    enabled: z.boolean(),
    intervalMinutes: z.number().int().min(1).max(525_600),
    runOnStartup: z.boolean(),
    retentionKeepLatestPerInstance: z.number().int().min(1).max(100_000),
    retentionMaxAgeDays: z.number().int().min(0).max(36_500),
    storageDriver: z.enum(['local', 's3', 'kopia']),
    s3: z.object({
      bucket: z.string().trim().max(255),
      region: z.string().trim().min(1, REQUIRED).max(100),
      endpoint: z
        .string()
        .trim()
        .max(2048)
        .refine((value) => !value || z.url({ protocol: /^https?$/ }).safeParse(value).success),
      prefix: z.string().trim().max(500),
      pathStyle: z.boolean(),
      allowHttp: z.boolean(),
      requestTimeoutSeconds: z.number().int().min(1).max(86_400),
      maxRetries: z.number().int().min(0).max(10),
    }),
    kopia: z.object({
      executable: absolutePath,
      configFile: optionalAbsolutePath,
      operationTimeoutSeconds: z.number().int().min(1).max(86_400),
    }),
    browsing: z.object({
      enabled: z.boolean(),
      maxObjects: z.number().int().min(1).max(1_000),
      maxPreviewObjects: z.number().int().min(0).max(1_000),
      previewRowsPerObject: z.number().int().min(0).max(100),
      maxRowBytes: z.number().int().min(256).max(16_384),
      maxCatalogBytes: z.number().int().min(65_536).max(1_048_576),
    }),
  }),

  artifacts: z.object({
    streamExportsOnly: z.boolean(),
    maxArtifactsPerInstance: z.number().int().min(1).max(10_000),
    retentionKeepLatest: z.number().int().min(1).max(100_000),
    retentionMaxAgeDays: z.number().int().min(0).max(36_500),
    importUploadMaxBytes: z.number().int().min(1).max(MAX_IMPORT_BYTES),
    importUploadMaxTotalBytes: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
    importUploadMaxPerInstance: z.number().int().min(1).max(64),
    importUploadMaxConcurrent: z.number().int().min(1).max(32),
    importUploadTtlHours: z.number().int().min(1).max(168),
    importUploadTimeoutSeconds: z.number().int().min(60).max(86_400),
    importUploadIdleTimeoutSeconds: z.number().int().min(5).max(300),
    scheduler: z.object({
      dynamicLimiterEnabled: z.boolean(),
      maxQueuedJobs: z.number().int().min(64).max(8_192),
      maxQueuedJobsPerInstance: z.number().int().min(1).max(256),
      manualMaxActiveJobs: z.number().int().min(1).max(1_024),
      dynamicMaxActiveJobs: z.number().int().min(1).max(1_024),
      dynamicMemoryBudgetMib: z
        .number()
        .int()
        .refine((value) => value === 0 || (value >= 128 && value <= 16_777_216)),
      dynamicIoBudgetMib: z
        .number()
        .int()
        .refine((value) => value === 0 || (value >= 256 && value <= 67_108_864)),
      dynamicCpuUnits: z.number().int().min(0).max(65_536),
      starvationTimeoutSeconds: z.number().int().min(1).max(3_600),
      maxBypass: z.number().int().min(0).max(1_024),
    }),
  }),

  daemon: z.object({
    engine: z.enum(['docker', 'podman']),
    socketPath: optionalAbsolutePath,
    containerReadOnlyRootfs: z.boolean(),
    containerUsernsMode: z.string().trim().max(255),
    containerSeccompProfile: z.string().trim().max(500),
    containerApparmorProfile: z.string().trim().max(500),
    containerSecurityOpts: z.array(z.string().trim().min(1, REQUIRED).max(500)).max(100),
  }),

  security: z.object({
    apiBodyLimitBytes: z.number().int().min(1),
    apiRateLimitPerMinute: z.number().int().min(1),
    dbConnectionLimitPerMinute: z.number().int().min(1),
    pidsLimit: z.number().int().min(1),
    pidsLimits: z.object({
      postgres: z.number().int().min(0),
      mysql: z.number().int().min(0),
      mariadb: z.number().int().min(0),
      redis: z.number().int().min(0),
      valkey: z.number().int().min(0),
      mongodb: z.number().int().min(0),
      clickhouse: z.number().int().min(0),
      qdrant: z.number().int().min(0),
    }),
    remoteImport: z.object({
      enabled: z.boolean(),
      allowPlaintext: z.boolean(),
      allowedPrivateHosts: z.array(z.string().trim().min(1, REQUIRED).max(253)),
      maxConcurrentJobs: z.number().int().min(1).max(64),
      connectTimeoutSeconds: z.number().int().min(1).max(300),
      operationTimeoutSeconds: z.number().int().min(1).max(86_400),
      maxStagedBytes: z.number().int().min(1).max(MAX_IMPORT_BYTES),
    }),
  }),

  disk: z.object({
    mode: z.enum(['auto', 'project_quota', 'fuse_quota', 'soft_scanner']),
    fuseQuotaBinary: z
      .string()
      .trim()
      .min(1, REQUIRED)
      .max(500)
      .refine((value) => value === 'embedded' || value.startsWith('/')),
    fuseQuotaBinarySha256: z
      .string()
      .trim()
      .regex(/^(?:|[0-9a-f]{64})$/),
    fuseQuotaRescanIntervalSeconds: z.number().int().min(1).max(86_400),
    projectIdBase: z.number().int().min(1).max(2_147_000_000),
    softScanner: z.object({
      scanIntervalSeconds: z.number().int().min(1).max(3_600),
      useInotify: z.boolean(),
      fullScanIntervalSeconds: z.number().int().min(1).max(3_600),
      inotifyDebounceMilliseconds: z.number().int().min(1).max(60_000),
      maxDirtyPathsPerInstance: z.number().int().min(1).max(65_536),
      maxConcurrentScans: z.number().int().min(1).max(64),
      maxEntriesPerScan: z.number().int().min(1).max(10_000_000),
      scanTimeoutSeconds: z.number().int().min(1).max(3_600),
      maxConsecutiveScanFailures: z.number().int().min(1).max(10),
      safetyReserveMib: z.number().int().min(0),
      recoveryPercent: z.number().int().min(1).max(99),
      shutdownGraceSeconds: z.number().int().min(1).max(300),
    }),
  }),

  paths: z.object({
    data: z.string().trim().startsWith('/').max(500),
    metadata: z.string().trim().startsWith('/').max(500),
    volumes: z.string().trim().startsWith('/').max(500),
    backups: z.string().trim().startsWith('/').max(500),
    sockets: z.string().trim().startsWith('/').max(500),
    locks: z.string().trim().startsWith('/').max(500),
    logs: z.string().trim().startsWith('/').max(500),
    artifacts: z.string().trim().startsWith('/').max(500),
    exports: z.string().trim().startsWith('/').max(500),
    imports: z.string().trim().startsWith('/').max(500),
    fuse: z.string().trim().startsWith('/').max(500),
    tmp: z.string().trim().startsWith('/').max(500),
  }),
});

const secretSchema = z.object({
  s3AccessKeyId: z.string().max(5000),
  s3SecretAccessKey: z.string().max(5000),
  s3SessionToken: z.string().max(5000),
  kopiaRepositoryPassword: z.string().max(5000),
  clearS3Credentials: z.boolean(),
  clearKopiaRepositoryPassword: z.boolean(),
});

const baseNodeFormSchema = z.object({
  name: z.string().trim().min(1, REQUIRED).max(191),
  deploymentPolicy: z.enum(['dedicated_only', 'shared_only', 'hybrid']),
  apiUrl: z.string().trim().max(2048),
  publicHost: publicDatabaseHost,
  defaultCpuCores: z.number().min(0.01).max(1024),
  defaultMemoryMib: z.number().int().min(1).max(1_048_576),
  defaultDiskMib: z.number().int().min(1),
  defaultPoolCpuCores: z.number().min(0.01).max(1024),
  defaultPoolMemoryMib: z.number().int().min(1).max(1_048_576),
  defaultPoolDiskMib: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  defaultPoolMaxDatabases: z.number().int().min(1).max(1024),
  config: configurationSchema,
  secrets: secretSchema,
  enabled: z.boolean(),
});
export type NodeFormValues = z.infer<typeof baseNodeFormSchema>;

export const nodeFormValidationOptions = {
  validateInputOnBlur: true,
  validateInputOnChange: false,
} as const;

export function databaseTlsEnabled(gateways: NodeFormValues['config']['protocols']): boolean {
  return protocols.some(([protocol]) => gateways[protocol].enabled && gateways[protocol].tls);
}

export function createNodeFormSchema(messages: {
  apiUrlInvalid: string;
  apiTlsRequired: string;
  clientCaRequired: string;
  databaseTlsRequired: string;
  s3BucketRequired: string;
  s3HttpRequiresOptIn: string;
  clickhousePortsUnique: string;
  gatewayBindUnique: string;
  gatewayProtocolRequired: string;
  mysqlNineUnsupported: string;
  schedulerLimitExceedsQueue: string;
  backupPreviewExceedsObjects: string;
  remotePrivateHostInvalid: string;
  remoteOperationTimeoutTooShort: string;
  uploadTotalSmallerThanFile: string;
  uploadIdleTimeoutTooLong: string;
}) {
  return baseNodeFormSchema.superRefine((value, context) => {
    const { api, artifacts, backups, databaseTls, protocols: gateways, security } = value.config;
    const apiEndpoint = parseDaemonApiUrl(value.apiUrl);
    const apiUsesTls = apiEndpoint?.scheme === 'https';

    if (!apiEndpoint) {
      context.addIssue({
        code: 'custom',
        path: ['apiUrl'],
        message: value.apiUrl.trim() ? messages.apiUrlInvalid : REQUIRED.error,
      });
    }
    if (value.enabled && !protocols.some(([protocol]) => gateways[protocol].enabled)) {
      context.addIssue({
        code: 'custom',
        path: ['config', 'protocols'],
        message: messages.gatewayProtocolRequired,
      });
    }
    if (apiUsesTls && (!api.sslCert || !api.sslKey)) {
      context.addIssue({ code: 'custom', path: ['config', 'api', 'sslCert'], message: messages.apiTlsRequired });
    }
    if (apiUsesTls && api.requireClientCert && !api.clientCa) {
      context.addIssue({
        code: 'custom',
        path: ['config', 'api', 'clientCa'],
        message: messages.clientCaRequired,
      });
    }

    if (databaseTlsEnabled(gateways) && (!databaseTls.cert || !databaseTls.key)) {
      context.addIssue({
        code: 'custom',
        path: ['config', 'databaseTls', 'cert'],
        message: messages.databaseTlsRequired,
      });
    }

    const usesS3Backups = backups.enabled && backups.storageDriver === 's3';
    if (usesS3Backups && backups.s3.endpoint.toLowerCase().startsWith('http://') && !backups.s3.allowHttp) {
      context.addIssue({
        code: 'custom',
        path: ['config', 'backups', 's3', 'allowHttp'],
        message: messages.s3HttpRequiresOptIn,
      });
    }
    if (usesS3Backups && !backups.s3.bucket) {
      context.addIssue({
        code: 'custom',
        path: ['config', 'backups', 's3', 'bucket'],
        message: messages.s3BucketRequired,
      });
    }
    if (backups.browsing.maxPreviewObjects > backups.browsing.maxObjects) {
      context.addIssue({
        code: 'custom',
        path: ['config', 'backups', 'browsing', 'maxPreviewObjects'],
        message: messages.backupPreviewExceedsObjects,
      });
    }

    if (gateways.clickhouse.port === gateways.clickhouse.httpPort) {
      context.addIssue({
        code: 'custom',
        path: ['config', 'protocols', 'clickhouse', 'httpPort'],
        message: messages.clickhousePortsUnique,
      });
    }

    const binds = new Set<string>();
    const addBind = (host: string, port: number, path: (string | number)[]) => {
      const bind = `${host.trim().toLowerCase()}:${port}`;
      if (binds.has(bind)) {
        context.addIssue({ code: 'custom', path, message: messages.gatewayBindUnique });
        return;
      }
      binds.add(bind);
    };
    for (const [protocol] of protocols) {
      const protocolConfig = gateways[protocol];
      if (!protocolConfig.enabled) {
        continue;
      }
      addBind(protocolConfig.bindHost, protocolConfig.port, ['config', 'protocols', protocol, 'port']);
      if (protocol === 'clickhouse') {
        const clickhouse = gateways.clickhouse;
        addBind(clickhouse.httpBindHost, clickhouse.httpPort, ['config', 'protocols', 'clickhouse', 'httpPort']);
      }
    }

    const mysqlImages = [gateways.mysql.image, ...gateways.mysql.allowedImages];
    if (mysqlImages.some(isMySqlNineImage)) {
      context.addIssue({
        code: 'custom',
        path: ['config', 'protocols', 'mysql', 'image'],
        message: messages.mysqlNineUnsupported,
      });
    }

    const scheduler = artifacts.scheduler;
    for (const [field, fieldValue] of [
      ['maxQueuedJobsPerInstance', scheduler.maxQueuedJobsPerInstance],
      ['manualMaxActiveJobs', scheduler.manualMaxActiveJobs],
      ['dynamicMaxActiveJobs', scheduler.dynamicMaxActiveJobs],
    ] as const) {
      if (fieldValue > scheduler.maxQueuedJobs) {
        context.addIssue({
          code: 'custom',
          path: ['config', 'artifacts', 'scheduler', field],
          message: messages.schedulerLimitExceedsQueue,
        });
      }
    }

    const remoteImport = security.remoteImport;
    if (remoteImport.allowedPrivateHosts.some((host) => !isRemoteImportHost(host))) {
      context.addIssue({
        code: 'custom',
        path: ['config', 'security', 'remoteImport', 'allowedPrivateHosts'],
        message: messages.remotePrivateHostInvalid,
      });
    }
    if (remoteImport.operationTimeoutSeconds < remoteImport.connectTimeoutSeconds) {
      context.addIssue({
        code: 'custom',
        path: ['config', 'security', 'remoteImport', 'operationTimeoutSeconds'],
        message: messages.remoteOperationTimeoutTooShort,
      });
    }

    if (artifacts.importUploadMaxTotalBytes < artifacts.importUploadMaxBytes) {
      context.addIssue({
        code: 'custom',
        path: ['config', 'artifacts', 'importUploadMaxTotalBytes'],
        message: messages.uploadTotalSmallerThanFile,
      });
    }
    if (artifacts.importUploadIdleTimeoutSeconds > artifacts.importUploadTimeoutSeconds) {
      context.addIssue({
        code: 'custom',
        path: ['config', 'artifacts', 'importUploadIdleTimeoutSeconds'],
        message: messages.uploadIdleTimeoutTooLong,
      });
    }
  });
}

function isMySqlNineImage(image: string) {
  const withoutDigest = image.split('@', 1)[0];
  const tail = withoutDigest.split('/').at(-1) || '';
  const tag = tail.includes(':') ? tail.slice(tail.lastIndexOf(':') + 1) : '';
  return /^9(?:[.-]|$)/.test(tag);
}
