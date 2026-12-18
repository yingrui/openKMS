import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { reportApiResponse } from './data/apiHealth';

/** Minimal API surface the shell asks for before any page renders. */
function mockApi(options: { me?: Response } = {}) {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = String(input);
    if (url.includes('/api/auth/public-config')) return json({ auth_mode: 'oidc' });
    if (url.includes('/api/auth/me')) return options.me ?? json({ detail: 'Authentication required' }, 401);
    if (url.includes('/api/public/system')) return json({ system_name: 'openKMS' });
    return json({});
  });
}

describe('App', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    /* The health value is module state: a test that made the API unreachable must hand it back. */
    reportApiResponse(200);
    vi.restoreAllMocks();
  });

  // A whole-app smoke render: the entire route tree and every provider. 5s is enough alone and not always
  // enough when the suite runs the other 230 tests beside it — the budget is explicit rather than lucky.
  it('renders without crashing', async () => {
    mockApi();
    render(<App />);
    // Wait for async provider effects (e.g. Auth public-config) so React act warnings do not clutter CI output
    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: /A conclusion you can explain is one you can act on/i }),
      ).toBeInTheDocument();
    });
  }, 20_000);

  it('shows the service-unavailable page instead of a sign-in button when the session probe hits a 5xx', async () => {
    mockApi({ me: new Response('Internal Server Error', { status: 500 }) });
    render(<App />);
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('temporarily unavailable');
    });
    expect(screen.queryByRole('button', { name: /log in|sign in/i })).toBeNull();
  }, 20_000);
});
