import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import i18n from '../i18n/config';
import { ApiUnreachableBanner } from './ApiUnreachableBanner';
import { reportApiNetworkError, reportApiResponse } from '../data/apiHealth';

/** The one place that says the service is not answering, wherever the reader happens to be. */
describe('ApiUnreachableBanner', () => {
  afterEach(() => {
    act(() => reportApiResponse(200));
    vi.restoreAllMocks();
  });

  it('stays out of the way while the API answers', () => {
    render(<ApiUnreachableBanner />);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('names the status when the server answered with a 5xx', () => {
    render(<ApiUnreachableBanner />);
    act(() => reportApiResponse(500));
    expect(screen.getByRole('alert').textContent).toContain(
      i18n.t('errors.unreachableTitle', { ns: 'common' }),
    );
    expect(screen.getByRole('alert').textContent).toContain('500');
  });

  it('says no response when the request never arrived', () => {
    render(<ApiUnreachableBanner />);
    act(() => reportApiNetworkError());
    expect(screen.getByRole('alert').textContent).toContain(
      i18n.t('errors.unreachableNetwork', { ns: 'common' }),
    );
  });

  it('retry clears the banner once the service answers again', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));
    render(<ApiUnreachableBanner />);
    act(() => reportApiResponse(503));
    fireEvent.click(screen.getByRole('button'));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });
});
