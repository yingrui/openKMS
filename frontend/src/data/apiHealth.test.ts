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
    expect(apiHealth()).toEqual({ reachable: true });
  });

  it('treats a 5xx as unreachable', () => {
    reportApiResponse(500);
    expect(apiHealth()).toEqual({ reachable: false });
  });

  it('treats a 4xx as reachable: the service answered, the request was wrong', () => {
    reportApiResponse(403);
    expect(apiHealth().reachable).toBe(true);
  });

  it('treats no answer as unreachable', () => {
    reportApiNetworkError();
    expect(apiHealth()).toEqual({ reachable: false });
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
