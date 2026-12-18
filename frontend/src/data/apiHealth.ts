/**
 * Whether the API is answering, as one value the whole app can read.
 *
 * Every request goes through `apiClient`, so this is where "reachable" is known first-hand. The
 * banner in `components/ApiUnreachableBanner.tsx` subscribes; a page does not have to report a dead
 * database to get told about it.
 *
 * Two failures count the same: no response at all (network) and a 5xx (the server answered, but could
 * not do the work — a refused database connection is that). A 4xx is the request's problem, not the
 * service's: the app is up, and the caller is wrong.
 *
 * The status is deliberately not carried: what the reader is told is "the service is unavailable",
 * and which 5xx it was belongs in the server's log, not on screen.
 */

import { useSyncExternalStore } from 'react';

export type ApiHealth = {
  reachable: boolean;
};

const REACHABLE: ApiHealth = { reachable: true };
const UNREACHABLE: ApiHealth = { reachable: false };

let state: ApiHealth = REACHABLE;
const listeners = new Set<(health: ApiHealth) => void>();

function emit(next: ApiHealth): void {
  if (next.reachable === state.reachable) return;
  state = next;
  for (const listener of listeners) listener(state);
}

/** A response arrived: 5xx means the service could not do the work, anything less means it is up. */
export function reportApiResponse(status: number): void {
  emit(status >= 500 ? UNREACHABLE : REACHABLE);
}

/** No response at all — the API is not listening, or the network is down. */
export function reportApiNetworkError(): void {
  emit(UNREACHABLE);
}

export function apiHealth(): ApiHealth {
  return state;
}

export function subscribeApiHealth(listener: (health: ApiHealth) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The same value as a hook, for components that change what they say while the API is away. */
export function useApiHealth(): ApiHealth {
  return useSyncExternalStore(subscribeApiHealth, apiHealth, apiHealth);
}
