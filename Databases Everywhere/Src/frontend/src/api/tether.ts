import { axiosInstance } from '@/api/axios.ts';
import {
  type TetherBundle,
  type TetherForward,
  type TetherOverview,
  type TetherViaRoute,
  tetherBundleSchema,
  tetherOverviewSchema,
  tetherViaRoutesSchema,
} from './contracts/tetherSchemas.ts';
import { adminBase, databaseBase } from './paths.ts';

const base = `${adminBase}/tether`;

export async function getTether(): Promise<TetherOverview> {
  const { data } = await axiosInstance.get(base);
  return tetherOverviewSchema.parse(data);
}

export async function createTetherAuthority(): Promise<void> {
  await axiosInstance.post(`${base}/authority`, {});
}

export async function updateTetherNode(
  node: string,
  input: { node_id: string; address: string; bind: string },
): Promise<void> {
  await axiosInstance.patch(`${base}/nodes/${encodeURIComponent(node)}`, input);
}

export async function createTetherLink(from: string, to: string): Promise<void> {
  await axiosInstance.post(`${base}/links`, { from, to });
}

export async function deleteTetherLink(from: string, to: string): Promise<void> {
  await axiosInstance.delete(`${base}/links/${encodeURIComponent(from)}/${encodeURIComponent(to)}`);
}

export async function setTetherForwards(from: string, to: string, forwards: TetherForward[]): Promise<void> {
  await axiosInstance.put(`${base}/links/${encodeURIComponent(from)}/${encodeURIComponent(to)}/forwards`, {
    forwards,
  });
}

export async function getTetherYaml(node: string): Promise<string> {
  const { data } = await axiosInstance.get(`${base}/nodes/${encodeURIComponent(node)}/yaml`);
  return String(data.yaml);
}

export async function issueTetherBundle(node: string): Promise<TetherBundle> {
  const { data } = await axiosInstance.post(`${base}/nodes/${encodeURIComponent(node)}/bundle`, {});
  return tetherBundleSchema.parse(data);
}

export async function markTetherApplied(node: string): Promise<void> {
  await axiosInstance.post(`${base}/nodes/${encodeURIComponent(node)}/applied`, {});
}

export async function getDatabaseViaRoutes(server: string, database: string): Promise<TetherViaRoute[]> {
  const { data } = await axiosInstance.get(`${databaseBase(server, encodeURIComponent(database))}/via`);
  return tetherViaRoutesSchema.parse(data).routes;
}
