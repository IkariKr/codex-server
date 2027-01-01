// Only surfaces that opt in via CSS defer unmount. Anchored desktop menus close immediately.
let leavingSeq = 0;

export function slideOut(node: HTMLElement | null, done: () => void) {
  if (!node || !node.isConnected || document.hidden || document.documentElement.classList.contains('still')
    || matchMedia('(prefers-reduced-motion: reduce)').matches) return done();
  if (node.dataset.leaving) return;
  const style = getComputedStyle(node);
  const destination = style.getPropertyValue('--slide-exit').trim();
  if (!destination) return done();

  // Start at the painted position, including when a swipe interrupts entry.
  const animation = node.animate([
    { transform: style.transform, opacity: style.opacity },
    { transform: destination, opacity: 0 },
  ], { duration: 180, easing: style.getPropertyValue('--slide-curve').trim(), fill: 'forwards' });
  const token = String(++leavingSeq);
  node.dataset.leaving = token;
  // Release modal focus immediately. Keep only the inert, exiting surface painted.
  const modal = node.closest<HTMLDialogElement>('dialog[data-release-focus]:modal');
  if (modal) {
    modal.dataset.exiting = 'true';
    modal.inert = true;
    modal.close();
  }
  const clearLeaving = () => {
    if (node.dataset.leaving === token) delete node.dataset.leaving;
  };
  const cleanup = () => {
    clearLeaving();
    animation.cancel();
  };
  void animation.finished.then(() => {
    if (!node.isConnected) {
      cleanup();
      return;
    }
    done();
    // Only reset the forwards-filled exit transform/opacity once the surface is
    // already hidden (e.g. synchronous dialog.close() on reused dialogs). For
    // async React unmounts or dialogs kept painted via [data-exiting], keep the
    // exit state until unmount so the sheet and backdrop never flash back.
    const hiddenDialog = node instanceof HTMLDialogElement && !node.open && !node.dataset.exiting;
    if (!node.isConnected || hiddenDialog) {
      cleanup();
    } else if (node instanceof HTMLDialogElement && !node.dataset.exiting) {
      node.addEventListener('close', () => {
        if (!node.dataset.exiting) cleanup();
      }, { once: true });
    }
  }, clearLeaving);
}
