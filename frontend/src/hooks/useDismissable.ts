import { useEffect, type RefObject } from 'react';

/**
 * Closes a popup the two ways a reader expects: a click outside it, or Escape.
 *
 * Four menus on the exploration page wrote this same effect by hand, each with its own listener bookkeeping. The
 * rules are the same for all of them, and the interesting part is the *outside* test: a click inside the popup —
 * including on the button that opened it — is not a dismissal.
 */
export function useDismissable(
  open: boolean,
  onClose: () => void,
  rootRef: RefObject<HTMLElement | null>
): void {
  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onClose, rootRef]);
}
