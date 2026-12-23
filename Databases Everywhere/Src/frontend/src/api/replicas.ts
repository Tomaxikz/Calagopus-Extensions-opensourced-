import { axiosInstance } from '@/api/axios.ts';
import type { DatabaseProtocol } from '../types/databases.ts';
import {
  type AddMemberOutcome,
  addMemberOutcomeSchema,
  type ProxyCandidate,
  proxyCandidatesSchema,
  proxySchema,
  type ReplicaOverview,
  type ReplicaProxy,
  replicaAvailabilitySchema,
  replicaOverviewSchema,
} from './contracts/replicaSchemas.ts';
import { serverBase } from './paths.ts';

const base = (server: string) => `${serverBase(server)}/replicas`;
const proxyBase = (server: string, proxy: string) => `${base(server)}/${encodeURIComponent(proxy)}`;

export async function getReplicaAvailability(): Promise<boolean> {
  const { data } = await axiosInstance.get('/api/client/extensions/databases-everywhere/replicas/availability');
  return replicaAvailabilitySchema.parse(data).enabled;
}

export async function getReplicas(server: string): Promise<ReplicaOverview> {
  const { data } = await axiosInstance.get(base(server));
  return replicaOverviewSchema.parse(data);
}

export async function createProxy(
  server: string,
  input: { name: string; engine: DatabaseProtocol },
): Promise<ReplicaProxy> {
  const { data } = await axiosInstance.post(base(server), input);
  return proxySchema.parse(data);
}

export async function deleteProxy(server: string, proxy: string): Promise<void> {
  await axiosInstance.delete(proxyBase(server, proxy));
}

export async function rotateProxyPassword(server: string, proxy: string): Promise<ReplicaProxy> {
  const { data } = await axiosInstance.post(`${proxyBase(server, proxy)}/rotate-password`, {});
  return proxySchema.parse(data);
}

export async function activateProxy(server: string, proxy: string): Promise<ReplicaProxy> {
  const { data } = await axiosInstance.post(`${proxyBase(server, proxy)}/activate`, {});
  return proxySchema.parse(data);
}

export async function getProxyCandidates(server: string, proxy: string): Promise<ProxyCandidate[]> {
  const { data } = await axiosInstance.get(`${proxyBase(server, proxy)}/candidates`);
  return proxyCandidatesSchema.parse(data).candidates;
}

export async function addProxyMember(
  server: string,
  proxy: string,
  database: string,
  wipe: boolean,
): Promise<AddMemberOutcome> {
  const { data } = await axiosInstance.post(`${proxyBase(server, proxy)}/members`, { database, wipe });
  return addMemberOutcomeSchema.parse(data);
}

export async function removeProxyMember(server: string, proxy: string, database: string): Promise<void> {
  await axiosInstance.delete(`${proxyBase(server, proxy)}/members/${encodeURIComponent(database)}`);
}

export async function makeProxyPrimary(server: string, proxy: string, database: string): Promise<void> {
  await axiosInstance.post(`${proxyBase(server, proxy)}/members/${encodeURIComponent(database)}/primary`, {});
}
