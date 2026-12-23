// Android back button. The WebView goes back in history when it can and
// closes the app otherwise, so every open layer (sheet, player, detail page)
// pushes one history entry; popstate closes the newest layer.
import { useEffect, useRef } from 'react';
import { BackStack } from './logic';

const stack = new BackStack();
let installed = false;
let skipPops = 0;

function install() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener('popstate', () => {
    if (skipPops > 0) { skipPops--; return; }
    stack.back();
  });
}

/** Register a closable layer while `open` is true. */
export function useBackLayer(open: boolean, close: () => void) {
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!open) return;
    install();
    let closedByBack = false;
    const id = stack.push(() => { closedByBack = true; closeRef.current(); });
    history.pushState({ mobileLayer: id }, '');
    return () => {
      // Closed by a button, not by back: drop our history entry quietly.
      if (!closedByBack && stack.remove(id)) {
        skipPops++;
        history.back();
      }
    };
  }, [open]);
}
