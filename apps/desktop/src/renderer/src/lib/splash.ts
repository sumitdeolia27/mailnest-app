/** The start-up screen stays at least this long, so a fast start doesn't flash it. */
const SHORTEST_MS = 400;

/** Fades out the start-up screen from index.html. Safe to call more than once. */
export function hideSplash(): void {
  const splash = document.getElementById('splash');
  if (!splash || splash.dataset['leaving']) return;
  splash.dataset['leaving'] = 'true';
  const remove = () => splash.remove();
  window.setTimeout(() => {
    splash.classList.add('leaving');
    splash.addEventListener('animationend', (event) => { if (event.target === splash) remove(); });
    // Removed even when animations don't run.
    window.setTimeout(remove, 500);
  }, Math.max(0, SHORTEST_MS - performance.now()));
}
