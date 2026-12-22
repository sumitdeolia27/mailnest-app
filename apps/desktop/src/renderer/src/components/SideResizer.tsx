import { useRef, type KeyboardEvent, type PointerEvent } from 'react';

/** Sidebar widths in CSS pixels. Dragging narrower than `fold` folds the sidebar to icons, `folded` wide (as in app.css). */
export const SIDE = { least: 168, most: 420, start: 216, fold: 120, folded: 64, step: 16 } as const;

/** The page keeps nothing in web storage (see the Gmail tests), so a chosen width lasts until MailNest closes. */
export const fitSide = (width: number) => Math.min(SIDE.most, Math.max(SIDE.least, Math.round(width)));

interface Props {
  width: number;
  collapsed: boolean;
  onResize(width: number, collapsed: boolean): void;
}

/** The edge between the sidebar and the mail. Drag it, use the arrow keys, or double-click for the usual width. */
export function SideResizer({ width, collapsed, onResize }: Props) {
  const drag = useRef<{ left: number; scale: number; width: number } | null>(null);

  const start = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const sidebar = event.currentTarget.parentElement?.querySelector('.sidebar');
    if (!sidebar) return;
    const box = sidebar.getBoundingClientRect();
    // Compact density zooms the window, so screen pixels and CSS pixels differ.
    const shown = collapsed ? SIDE.folded : width;
    drag.current = { left: box.left, scale: box.width / shown || 1, width };
    event.currentTarget.setPointerCapture(event.pointerId);
    document.documentElement.dataset.resizing = '';
    event.preventDefault();
  };

  const move = (event: PointerEvent<HTMLDivElement>) => {
    const now = drag.current;
    if (!now) return;
    const wanted = (event.clientX - now.left) / now.scale;
    if (wanted < SIDE.fold) onResize(now.width, true);
    else onResize(fitSide(wanted), false);
  };

  const stop = () => {
    drag.current = null;
    delete document.documentElement.dataset.resizing;
  };

  const key = (event: KeyboardEvent<HTMLDivElement>) => {
    const next: Record<string, () => void> = {
      ArrowLeft: () => (width - SIDE.step < SIDE.least ? onResize(width, true) : onResize(fitSide(width - SIDE.step), false)),
      ArrowRight: () => onResize(collapsed ? width : fitSide(width + SIDE.step), false),
      Home: () => onResize(SIDE.least, false),
      End: () => onResize(SIDE.most, false),
    };
    const act = next[event.key];
    if (!act) return;
    event.preventDefault();
    act();
  };

  return (
    <div
      className="side-resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize sidebar"
      aria-valuemin={SIDE.least}
      aria-valuemax={SIDE.most}
      aria-valuenow={collapsed ? SIDE.least : width}
      aria-valuetext={collapsed ? 'Folded to icons' : `${width} pixels wide`}
      title="Drag to resize. Double-click for the usual width."
      tabIndex={0}
      onPointerDown={start}
      onPointerMove={move}
      onPointerUp={stop}
      onPointerCancel={stop}
      onLostPointerCapture={stop}
      onDoubleClick={() => onResize(SIDE.start, false)}
      onKeyDown={key}
    />
  );
}
