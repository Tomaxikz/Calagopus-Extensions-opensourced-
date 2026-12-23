import type { AxiosResponse } from 'axios';
import type { ExtensionContext } from 'shared';
import { getReplicaAvailability } from '../../api/replicas.ts';

// The sidebar evaluates route filters synchronously and outside React, so the admin switch is
// fetched ahead of time and read from here. The page and the API still check it themselves.
let enabled: boolean | null = null;
let pending: Promise<void> | null = null;

export function replicasRouteVisible(): boolean {
  return enabled === true;
}

// Panel added the event registry in 1.2.6. Earlier hosts still get the initial lookup.
type ReplicaRegistry = ExtensionContext['extensionRegistry'] & {
  events?: {
    api: { addResponseHandler(handler: (event: { data: AxiosResponse }) => void): void };
    auth: { addLogoutHandler(handler: () => void): void };
  };
};

export function initializeReplicaAvailability({ events }: ReplicaRegistry) {
  void refreshReplicaAvailability();
  events?.api.addResponseHandler(({ data }) => {
    if (enabled === null && data.config.url?.startsWith('/api/client/account')) {
      void refreshReplicaAvailability();
    }
  });
  events?.auth.addLogoutHandler(() => setReplicaAvailability(null));
}

export function setReplicaAvailability(value: boolean | null) {
  // A logout or a newer settings response supersedes any pending discovery.
  pending = null;
  enabled = value;
}

function refreshReplicaAvailability(): Promise<void> {
  if (pending) {
    return pending;
  }

  const request = getReplicaAvailability()
    .then((value) => {
      if (pending === request) {
        enabled = value;
      }
    })
    .catch(() => {
      // signed out or offline; tried again after the next successful account request
    })
    .finally(() => {
      if (pending === request) {
        pending = null;
      }
    });
  pending = request;
  return request;
}
