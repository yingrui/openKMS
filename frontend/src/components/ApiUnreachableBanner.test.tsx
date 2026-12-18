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

  it('says the service is unavailable and never names a status', () => {
    render(<ApiUnreachableBanner />);
    act(() => reportApiResponse(500));
    const text = screen.getByRole('alert').textContent ?? '';
    expect(text).toContain(i18n.t('errors.serviceDownTitle', { ns: 'common' }));
    expect(text).not.toMatch(/\b5\d\d\b/);
  });

  it('says the same when the request never arrived', () => {
    render(<ApiUnreachableBanner />);
    act(() => reportApiNetworkError());
    expect(screen.getByRole('alert').textContent).toContain(
      i18n.t('errors.serviceDownText', { ns: 'common' }),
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
