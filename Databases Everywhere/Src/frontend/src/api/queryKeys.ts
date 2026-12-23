const root = ['extensions', 'com.tomaxikz.databaseseverywhere'] as const;

export const dbevQueryKeys = {
  adminSettings: () => [...root, 'admin', 'settings'] as const,
  adminNodes: () => [...root, 'admin', 'nodes'] as const,
  adminNode: (node: string) => [...root, 'admin', 'nodes', node] as const,
  adminNodeConfiguration: (node: string) => [...root, 'admin', 'nodes', node, 'configuration'] as const,
  adminNodeInstances: (node: string) => [...root, 'admin', 'nodes', node, 'instances'] as const,
  adminNodeSharedPools: (node: string) => [...root, 'admin', 'nodes', node, 'pools'] as const,
  adminNodeSharedPool: (node: string, runtime: string) => [...root, 'admin', 'nodes', node, 'pools', runtime] as const,
  adminNodeSharedPoolInstances: (node: string, runtime: string) =>
    [...root, 'admin', 'nodes', node, 'pools', runtime, 'instances'] as const,

  adminImageRegistry: (protocol: string, page: number) => [...root, 'admin', 'image-registry', protocol, page] as const,

  adminTether: () => [...root, 'admin', 'tether'] as const,
  adminTetherYaml: (node: string) => [...root, 'admin', 'tether', node, 'yaml'] as const,

  panelNodeAssignments: (node: string) => [...root, 'admin', 'panel-nodes', node, 'hosts'] as const,
  locationAssignments: (location: string) => [...root, 'admin', 'locations', location, 'hosts'] as const,
  panelNodeAvailabilityRoot: () => [...root, 'admin', 'panel-nodes'] as const,
  panelNodeAvailability: (node: string) => [...root, 'admin', 'panel-nodes', node, 'availability'] as const,

  databaseList: (server: string) => [...root, 'servers', server, 'databases'] as const,
  serverPools: (server: string) => [...root, 'pools', server] as const,

  databaseRuntime: (server: string, database: string) =>
    [...root, 'server', server, 'databases', database, 'runtime'] as const,
  databaseVia: (server: string, database: string) => [...root, 'server', server, 'databases', database, 'via'] as const,
  databaseActivityHistory: (server: string, database: string) =>
    [...root, 'server', server, 'databases', database, 'activity-history'] as const,

  databaseExplorer: (server: string, database: string) =>
    [...root, 'server', server, 'databases', database, 'explorer'] as const,
  databaseRows: (server: string, database: string, namespace: string | null, object: string, page: number) =>
    [...root, 'server', server, 'databases', database, 'rows', namespace, object, page] as const,
  databaseSchema: (server: string, database: string, namespace: string | null, object: string) =>
    [...root, 'server', server, 'databases', database, 'schema', namespace, object] as const,

  replicas: (server: string) => [...root, 'server', server, 'replicas'] as const,
  proxyCandidates: (server: string, proxy: string) =>
    [...root, 'server', server, 'replicas', proxy, 'candidates'] as const,

  transferArtifacts: (server: string, database: string) => ['dbev', server, database, 'artifacts'] as const,
  stagedUploads: (server: string, database: string) => ['dbev', server, database, 'staged-uploads'] as const,
  transferJobs: (server: string, database: string) => ['dbev', server, database, 'transfer-jobs'] as const,

  databaseBackups: (server: string, database: string) =>
    [...root, 'server', server, 'databases', database, 'backups'] as const,
  databaseBackupContents: (server: string, database: string, backup: string | null, object: string | null) =>
    [...root, 'server', server, 'databases', database, 'backups', backup, 'contents', object] as const,
};
