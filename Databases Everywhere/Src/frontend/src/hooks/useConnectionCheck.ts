import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import type { ConnectionCheckResult } from '../api/contracts/connectionCheck.ts';
import type { NodeRecord } from '../types/databases.ts';
import { checkNodeConnection } from '../api/admin.ts';
import { dbevQueryKeys } from '../api/queryKeys.ts';

export interface ConnectionCheckState {
  result: ConnectionCheckResult | null;
  error: string | null;
  checking: boolean;
  automatic: boolean;
  run: (automatic?: boolean) => Promise<void>;
  close: () => void;
}

export function useConnectionCheck(node: string, checkOnLoad = false): ConnectionCheckState {
  const queryClient = useQueryClient();
  const [result, setResult] = useState<ConnectionCheckResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [automatic, setAutomatic] = useState(false);

  const run = async (automatic = false) => {
    setChecking(true);
    setAutomatic(automatic);
    setError(null);
    try {
      setResult(await checkNodeConnection(node));
    } catch (cause) {
      setResult(null);
      setError(httpErrorToHuman(cause));
    } finally {
      setChecking(false);
      await queryClient.invalidateQueries({ queryKey: dbevQueryKeys.adminNodes() });
    }
  };

  const close = () => {
    setResult(null);
    setError(null);
  };

  useEffect(() => {
    setResult(null);
    setError(null);
    if (checkOnLoad && node) {
      void run(true);
    }
  }, [node, checkOnLoad]);

  return { result, error, checking, automatic, run, close };
}

export function useCheckNodesOnLoad(nodes: NodeRecord[] | undefined, enabled: boolean) {
  const queryClient = useQueryClient();
  const started = useRef(false);

  useEffect(() => {
    if (!enabled || !nodes || started.current) {
      return;
    }
    started.current = true;
    for (const node of nodes) {
      void checkNodeConnection(node.uuid)
        .catch(() => null)
        .then(() => queryClient.invalidateQueries({ queryKey: dbevQueryKeys.adminNodes() }));
    }
  }, [nodes, enabled]);
}
