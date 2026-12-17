import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  apiHealth,
  reportApiNetworkError,
  reportApiResponse,
  subscribeApiHealth,
} from './apiHealth';

/** One value for "is the API answering", reported by the request layer. */
describe('apiHealth', () => {
  afterEach(() => {
    reportApiResponse(200);
  });

  it('starts reachable', () => {
    expect(apiHealth()).toEqual({ reachable: true, status: null });
  });

  it('treats a 5xx as unreachable and carries the status', () => {
    reportApiResponse(500);
    expect(apiHealth()).toEqual({ reachable: false, status: 500 });
  });

  it('treats a 4xx as reachable: the service answered, the request was wrong', () => {
    reportApiResponse(403);
    expect(apiHealth().reachable).toBe(true);
  });

  it('treats no answer as unreachable with no status', () => {
    reportApiNetworkError();
    expect(apiHealth()).toEqual({ reachable: false, status: null });
  });

  it('notifies only on a change, and lets a later success clear it', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeApiHealth(listener);
    reportApiResponse(503);
    reportApiResponse(503);
    reportApiResponse(200);
    expect(listener).toHaveBeenCalledTimes(2);
    expect(apiHealth().reachable).toBe(true);
    unsubscribe();
  });
});
