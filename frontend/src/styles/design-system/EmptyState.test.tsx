import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import i18n from '../../i18n/config';
import { EmptyState } from './EmptyState';
import { reportApiNetworkError, reportApiResponse } from '../../data/apiHealth';

/** The empty state may say "nothing here" only when the service answered. */
describe('EmptyState', () => {
  afterEach(() => {
    /* Back to reachable — the health value is module state shared by every test in this file. */
    act(() => reportApiResponse(200));
  });

  it('shows the page copy while the API is answering', () => {
    render(<EmptyState title="No datasets yet" action={<button type="button">Create</button>} />);
    expect(screen.getByText('No datasets yet')).toBeTruthy();
    expect(screen.getByText('Create')).toBeTruthy();
  });

  it('says the service is unavailable instead of "nothing here" after a 5xx', () => {
    act(() => reportApiResponse(500));
    render(<EmptyState title="No datasets yet" action={<button type="button">Create</button>} />);
    expect(screen.queryByText('No datasets yet')).toBeNull();
    // The create button would fail on the same dead service, so it is not offered.
    expect(screen.queryByText('Create')).toBeNull();
    expect(screen.getByText(i18n.t('errors.serviceDownTitle', { ns: 'common' }))).toBeTruthy();
    // A reader is not told the HTTP status: what it means is the copy, what it is, is operations.
    expect(screen.queryByText(/500/)).toBeNull();
  });

  it('shows the same copy when there was no answer at all', () => {
    act(() => reportApiNetworkError());
    render(<EmptyState title="No datasets yet" />);
    expect(screen.getByText(i18n.t('errors.serviceDownText', { ns: 'common' }))).toBeTruthy();
  });
});
