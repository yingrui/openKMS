/**
 * The splash in `index.html`, and the one place that takes it away.
 *
 * It lives outside `#root` on purpose: React replaces everything inside `#root` on mount, so a placeholder put there
 * vanished for a frame or two — and each layer after it (boot fallback, session probe, route chunk) drew a spinner of
 * its own in a slightly different place. The reader saw a spinner appear, disappear and reappear while the page loaded.
 *
 * A node React never touches stays on screen until the app has actually decided what to show: signed in (any page),
 * signed out (the sign-in screen) or unreachable (the unavailable page).
 */
const SPLASH_ID = 'boot-splash';

export function dismissBootSplash(): void {
  const splash = document.getElementById(SPLASH_ID);
  if (!splash) return;
  /* One short fade instead of a hard cut — the shell is painting right behind it. */
  splash.classList.add('boot-splash--leaving');
  window.setTimeout(() => splash.remove(), 160);
}
