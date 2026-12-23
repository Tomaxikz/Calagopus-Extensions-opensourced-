import { useQuery } from '@tanstack/react-query';
import type { ArtifactRecord } from '../types/databases.ts';
import { recordsFromResult } from '../api/contracts/records.ts';
import { dbevQueryKeys } from '../api/queryKeys.ts';
import { getArtifacts, getStagedUploads } from '../api/transfers.ts';

function selectArtifacts(result: unknown) {
  return recordsFromResult(result, ['artifacts', 'items', 'data']) as ArtifactRecord[];
}

export function useTransferArtifacts(server: string, database: string, staleTime: number) {
  return useQuery({
    queryKey: dbevQueryKeys.transferArtifacts(server, database),
    queryFn: () => getArtifacts(server, database),
    select: selectArtifacts,
    staleTime,
    refetchOnWindowFocus: false,
  });
}

export function useStagedUploads(server: string, database: string, staleTime: number) {
  return useQuery({
    queryKey: dbevQueryKeys.stagedUploads(server, database),
    queryFn: () => getStagedUploads(server, database),
    retry: false,
    staleTime,
    refetchOnMount: 'always',
    refetchOnReconnect: true,
    refetchOnWindowFocus: false,
  });
}
