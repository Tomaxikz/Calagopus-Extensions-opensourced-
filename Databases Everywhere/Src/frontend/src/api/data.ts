import { axiosInstance } from '@/api/axios.ts';
import type {
  BatchDataMutationInput,
  DataColumn,
  DataMutationInput,
  ExplorerOverview,
  QueryOutput,
  SchemaMutationInput,
} from '../types/databases.ts';
import { normalizeQueryOutput } from './normalizers.ts';
import { databaseBase } from './paths.ts';

const dataBase = (server: string, database: string) => `${databaseBase(server, database)}/data`;

export async function getExplorer(server: string, database: string): Promise<ExplorerOverview> {
  const { data } = await axiosInstance.get(dataBase(server, database));
  return data.explorer;
}

export async function browseData(
  server: string,
  database: string,
  object: string,
  namespace?: string | null,
  offset = 0,
  limit = 100,
): Promise<QueryOutput> {
  const { data } = await axiosInstance.get(`${dataBase(server, database)}/browse`, {
    params: { object, namespace: namespace || undefined, offset, limit },
  });
  return normalizeQueryOutput(data.output);
}

export async function describeDataObject(
  server: string,
  database: string,
  object: string,
  namespace?: string | null,
): Promise<DataColumn[]> {
  const { data } = await axiosInstance.get(`${dataBase(server, database)}/describe`, {
    params: { object, namespace: namespace || undefined },
  });
  return data.columns;
}

export async function executeCommand(server: string, database: string, command: string): Promise<QueryOutput> {
  const { data } = await axiosInstance.post(`${dataBase(server, database)}/console`, { command });
  return normalizeQueryOutput(data.output);
}

export async function mutateData(server: string, database: string, input: DataMutationInput): Promise<QueryOutput> {
  const { data } = await axiosInstance.post(`${dataBase(server, database)}/mutate`, input);
  return normalizeQueryOutput(data.output);
}

export async function mutateDataBatch(
  server: string,
  database: string,
  input: BatchDataMutationInput,
): Promise<QueryOutput> {
  const { data } = await axiosInstance.post(`${dataBase(server, database)}/mutate/batch`, input);
  return normalizeQueryOutput(data.output);
}

export async function mutateSchema(server: string, database: string, input: SchemaMutationInput): Promise<void> {
  await axiosInstance.post(`${dataBase(server, database)}/schema`, input);
}
