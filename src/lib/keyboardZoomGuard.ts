/**
 * Stops phones from zooming the page in when a field is tapped, and from staying
 * zoomed after typing. index.css already gives fields 16px text on touch screens
 * (iPhone zooms into anything smaller); this covers browsers that zoom for other reasons.
 *
 * The zoom limit is set only while a field is focused, so pinch zoom keeps working the
 * rest of the time. If the person had already zoomed in themselves, it is left alone.
 */
const FIELD_SELECTOR =
  'textarea, select, [contenteditable="true"], input:not([type="checkbox"], [type="radio"], [type="range"], [type="file"], [type="color"], [type="button"], [type="submit"])';

export function installKeyboardZoomGuard(): void {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  if (!meta || !window.matchMedia('(pointer: coarse)').matches) return;

  const normal = meta.content;
  const locked = `${normal}, maximum-scale=1`;
  let releaseTimer: number | undefined;

  const setLocked = (on: boolean) => {
    meta.content = on ? locked : normal;
    // Chrome applies a changed zoom limit only on the next layout, so cause one (0.02px is invisible)
    document.documentElement.style.paddingBottom = on ? '0.02px' : '';
  };

  const isField = (target: EventTarget | null) =>
    target instanceof Element && target.matches(FIELD_SELECTOR);

  document.addEventListener('focusin', (e) => {
    if (!isField(e.target)) return;
    window.clearTimeout(releaseTimer);
    if ((window.visualViewport?.scale ?? 1) > 1.01) return;
    setLocked(true);
  });

  document.addEventListener('focusout', (e) => {
    if (!isField(e.target)) return;
    window.clearTimeout(releaseTimer);
    // Wait for the keyboard to close, and don't unlock when moving to the next field
    releaseTimer = window.setTimeout(() => setLocked(false), 400);
  });
}
