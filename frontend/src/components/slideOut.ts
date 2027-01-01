// Only surfaces that opt in via CSS defer unmount. Anchored desktop menus close immediately.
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
  node.dataset.leaving = 'true';
  // Release modal focus immediately. Keep only the inert, exiting surface painted.
  const modal = node.closest<HTMLDialogElement>('dialog[data-release-focus]:modal');
  if (modal) {
    modal.dataset.exiting = 'true';
    modal.inert = true;
    modal.close();
  }
  const finish = () => {
    delete node.dataset.leaving;
    if (node.isConnected) done();
    animation.cancel();
  };
  void animation.finished.then(finish, finish);
}
