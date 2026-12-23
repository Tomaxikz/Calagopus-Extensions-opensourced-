export const serverBase = (server: string) => `/api/client/servers/${server}/databases-everywhere`;
export const databaseBase = (server: string, database: string) => `${serverBase(server)}/${database}`;
export const adminBase = '/api/admin/databases-everywhere';
