import { useCallback, useState } from 'react';

/**
 * Whether Explore's results rail is on screen.
 *
 * Remembered per browser: a reader who put it away while reading the shape of a set should not find it back on the next
 * visit. It is a preference about a screen, so it is not part of the exploration's address.
 */
const KEY = 'openkms_exploration_preview_rail_open';

function readOpen(): boolean {
  try {
    return localStorage.getItem(KEY) !== '0';
  } catch {
    return true;
  }
}

export function usePreviewRailOpen(): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(readOpen);
  const setOpenPersist = useCallback((next: boolean) => {
    setOpen(next);
    try {
      localStorage.setItem(KEY, next ? '1' : '0');
    } catch {
      /* a browser that refuses storage still gets the toggle for this visit */
    }
  }, []);
  return [open, setOpenPersist];
}
