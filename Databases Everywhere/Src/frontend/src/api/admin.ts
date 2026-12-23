import { axiosInstance } from '@/api/axios.ts';
import type {
  AdminMonitoringWebSocketToken,
  DbevAdminInstance,
  DbevConfigPatchResponse,
  DbevSharedPool,
  ExtensionSettings,
  HostAssignment,
  ImageRegistryResponse,
  NodeCredentials,
  NodeInput,
  NodeRecord,
  PanelNodeHostAvailability,
  SchedulerRecommendation,
  SchedulerRecommendationRequest,
} from '../types/databases.ts';
import { type ConnectionCheckResult, parseConnectionCheck } from './contracts/connectionCheck.ts';
import { parseSchedulerRecommendation, schedulerRecommendationParams } from './contracts/mutationContracts.ts';
import { parseNodeAllocations } from './contracts/nodeSchemas.ts';
import { isRecord, resultItems } from './contracts/records.ts';
import { adminBase } from './paths.ts';

export async function getExtensionSettings(): Promise<ExtensionSettings> {
  const { data } = await axiosInstance.get(`${adminBase}/settings`);
  return data.settings;
}

export async function updateExtensionSettings(input: ExtensionSettings): Promise<ExtensionSettings> {
  const { data } = await axiosInstance.put(`${adminBase}/settings`, input);
  return data.settings;
}

export async function listNodes(): Promise<NodeRecord[]> {
  const { data } = await axiosInstance.get(adminBase);
  return data.nodes.map(parseNodeAllocations);
}

export async function listRegistryImages(protocol: string, page = 1, perPage = 50): Promise<ImageRegistryResponse> {
  const { data } = await axiosInstance.get(`${adminBase}/image-registry/${encodeURIComponent(protocol)}`, {
    params: { page, per_page: perPage },
  });
  return data;
}

export async function createNode(input: NodeInput): Promise<{ node: NodeRecord; credentials: NodeCredentials }> {
  const { data } = await axiosInstance.post(adminBase, input);
  return { ...data, node: parseNodeAllocations(data.node) };
}

export async function getNode(node: string): Promise<NodeRecord> {
  const { data } = await axiosInstance.get(`${adminBase}/${node}`);
  return parseNodeAllocations(data.node);
}

export async function updateNode(node: string, input: Partial<NodeInput>): Promise<NodeRecord> {
  const { data } = await axiosInstance.patch(`${adminBase}/${node}`, input);
  return parseNodeAllocations(data.node);
}

export async function updateNodeImages(
  node: string,
  protocol: string,
  defaultImage: string,
  allowedImages: string[],
): Promise<NodeRecord> {
  const { data } = await axiosInstance.patch(`${adminBase}/${node}/images/${encodeURIComponent(protocol)}`, {
    default_image: defaultImage,
    allowed_images: allowedImages,
  });
  return parseNodeAllocations(data.node);
}

export async function deleteNode(node: string): Promise<void> {
  await axiosInstance.delete(`${adminBase}/${node}`);
}

export async function listPanelNodeHostAssignments(panelNode: string): Promise<HostAssignment[]> {
  const { data } = await axiosInstance.get(`${adminBase}/assignments/nodes/${panelNode}`);
  return data.hosts;
}

export async function assignHostToPanelNode(panelNode: string, dbevNode: string): Promise<void> {
  await axiosInstance.post(`${adminBase}/assignments/nodes/${panelNode}`, { dbev_node_uuid: dbevNode });
}

export async function removeHostFromPanelNode(panelNode: string, dbevNode: string): Promise<void> {
  await axiosInstance.delete(`${adminBase}/assignments/nodes/${panelNode}/${dbevNode}`);
}

export async function listLocationHostAssignments(location: string): Promise<HostAssignment[]> {
  const { data } = await axiosInstance.get(`${adminBase}/assignments/locations/${location}`);
  return data.hosts;
}

export async function assignHostToLocation(location: string, dbevNode: string): Promise<void> {
  await axiosInstance.post(`${adminBase}/assignments/locations/${location}`, { dbev_node_uuid: dbevNode });
}

export async function removeHostFromLocation(location: string, dbevNode: string): Promise<void> {
  await axiosInstance.delete(`${adminBase}/assignments/locations/${location}/${dbevNode}`);
}

export async function getPanelNodeHostAvailability(panelNode: string): Promise<PanelNodeHostAvailability> {
  const { data } = await axiosInstance.get(`${adminBase}/assignments/eligibility/nodes/${panelNode}`);
  return data;
}

export async function getNodeConfiguration(node: string): Promise<string> {
  const { data } = await axiosInstance.get(`${adminBase}/${node}/config`);
  return data.configuration_yaml;
}

export async function resetNodeCredentials(node: string): Promise<NodeCredentials> {
  const { data } = await axiosInstance.post(`${adminBase}/${node}/reset-credentials`);
  return data.credentials;
}

export async function checkNodeConnection(node: string): Promise<ConnectionCheckResult> {
  const { data } = await axiosInstance.get(`${adminBase}/${node}/test`);
  const result = parseConnectionCheck(data);
  if (!result) {
    throw new Error('The connection check returned a response the panel could not read.');
  }
  return result;
}

export async function nodeOperation(node: string, operation: string, method: 'get' | 'post' = 'get'): Promise<unknown> {
  const { data } = await axiosInstance.request({ method, url: `${adminBase}/${node}/${operation}` });
  return data.result ?? data;
}

export async function listNodeInstances(node: string): Promise<DbevAdminInstance[]> {
  const { data } = await axiosInstance.get(`${adminBase}/${node}/instances`);
  return resultItems<DbevAdminInstance>(data.result, ['instances', 'items', 'data']);
}

export async function listNodeSharedPools(node: string): Promise<DbevSharedPool[]> {
  const { data } = await axiosInstance.get(`${adminBase}/${node}/pools`);
  return resultItems<DbevSharedPool>(data.result, ['pools', 'items']);
}

export async function getNodeSharedPool(node: string, runtimeId: string): Promise<DbevSharedPool> {
  const { data } = await axiosInstance.get(`${adminBase}/${node}/pools/${encodeURIComponent(runtimeId)}`);
  const result = data.result;
  const pool = isRecord(result) ? (result.pool ?? result) : null;
  if (!isRecord(pool)) {
    throw new Error('DatabasesEverywhere returned an invalid shared-pool response.');
  }

  return pool as DbevSharedPool;
}

export async function listNodeSharedPoolInstances(node: string, runtimeId: string): Promise<DbevAdminInstance[]> {
  const { data } = await axiosInstance.get(`${adminBase}/${node}/pools/${encodeURIComponent(runtimeId)}/instances`);
  return resultItems<DbevAdminInstance>(data.result, ['instances', 'items']);
}

export async function mintNodeMonitoringWebSocketToken(
  node: string,
  instances: string[],
): Promise<AdminMonitoringWebSocketToken> {
  const { data } = await axiosInstance.post(`${adminBase}/${node}/monitoring/ws-token`, { instances });
  return data;
}

export async function patchRemoteConfiguration(
  node: string,
  patch: Record<string, unknown>,
): Promise<DbevConfigPatchResponse> {
  const { data } = await axiosInstance.patch(`${adminBase}/${node}/remote-config`, { patch });
  return data.result;
}

export async function getSchedulerRecommendation(
  node: string,
  request: SchedulerRecommendationRequest,
  signal?: AbortSignal,
): Promise<SchedulerRecommendation> {
  const { data } = await axiosInstance.get(`${adminBase}/${node}/scheduler/recommendation`, {
    params: schedulerRecommendationParams(request),
    signal,
  });
  return parseSchedulerRecommendation(data.result);
}

export async function pullNodeImage(node: string, protocol: string, image?: string): Promise<unknown> {
  const { data } = await axiosInstance.post(`${adminBase}/${node}/pull-image`, { protocol, image: image || undefined });
  return data.result;
}
