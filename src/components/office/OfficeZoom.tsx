import React, { useEffect, useRef } from 'react';

interface OfficeZoomProps {
  /** Changes with the photo: the next one opens unzoomed. */
  id: string;
  onClose: () => void;
  onStep: (d: 1 | -1) => void;
  children: React.ReactNode;
}

const MAX = 6;

/**
 * The opened photo: wheel or two fingers zoom, Shift + wheel turns to the next one, a drag moves it, a double tap zooms in and out,
 * a swipe goes to the next one, and a tap beside the picture closes it.
 */
export const OfficeZoom: React.FC<OfficeZoomProps> = ({ id, onClose, onStep, children }) => {
  const box = useRef<HTMLDivElement | null>(null);
  const inner = useRef<HTMLDivElement | null>(null);
  const calls = useRef({ onClose, onStep });
  calls.current = { onClose, onStep };
  const reset = useRef<() => void>(() => {});

  useEffect(() => reset.current(), [id]);

  useEffect(() => {
    const el = box.current;
    const pic = inner.current;
    if (!el || !pic) return;
    const opened = Date.now();
    const v = { s: 1, x: 0, y: 0 };
    const down = new Map<number, { x: number; y: number }>();
    let start = { x: 0, y: 0, moved: false, many: false };
    let pinch = 0;
    let lastTap = { t: 0, x: 0, y: 0 };

    /** Size the picture is drawn at before zoom (object-fit: contain). */
    const shown = () => {
      const img = pic.querySelector('img');
      const r = el.getBoundingClientRect();
      if (!img || !img.naturalWidth) return { r, w: r.width, h: r.height };
      const k = Math.min(r.width / img.naturalWidth, r.height / img.naturalHeight);
      return { r, w: img.naturalWidth * k, h: img.naturalHeight * k };
    };
    const draw = () => {
      const { r, w, h } = shown();
      const mx = Math.max(0, (w * v.s - r.width) / 2);
      const my = Math.max(0, (h * v.s - r.height) / 2);
      v.x = Math.max(-mx, Math.min(mx, v.x));
      v.y = Math.max(-my, Math.min(my, v.y));
      pic.style.transform = v.s === 1 ? '' : `translate(${v.x}px,${v.y}px) scale(${v.s})`;
      el.classList.toggle('zoomed', v.s > 1);
    };
    const zoomAt = (s: number, cx: number, cy: number) => {
      const r = el.getBoundingClientRect();
      const px = cx - r.left - r.width / 2;
      const py = cy - r.top - r.height / 2;
      const next = Math.max(1, Math.min(MAX, s));
      const k = next / v.s;
      v.x = px - (px - v.x) * k;
      v.y = py - (py - v.y) * k;
      v.s = next < 1.02 ? 1 : next;
      draw();
    };
    reset.current = () => {
      v.s = 1;
      v.x = 0;
      v.y = 0;
      draw();
    };
    const inside = (cx: number, cy: number) => {
      const { r, w, h } = shown();
      return (
        Math.abs(cx - (r.left + r.width / 2 + v.x)) <= (w * v.s) / 2 &&
        Math.abs(cy - (r.top + r.height / 2 + v.y)) <= (h * v.s) / 2
      );
    };
    const two = () => {
      const [a, b] = [...down.values()];
      return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    };

    // Shift + wheel goes through the photos; a plain wheel zooms
    let turned = 0;
    let turnedAt = 0;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.shiftKey) {
        const t = Date.now();
        if (t - turnedAt > 250) turned = 0;
        turnedAt = t;
        turned += e.deltaY || e.deltaX; // with Shift some browsers report a sideways wheel
        if (Math.abs(turned) < 40) return;
        calls.current.onStep(turned > 0 ? 1 : -1);
        turned = 0;
        return;
      }
      const px = e.deltaMode ? e.deltaY * 30 : e.deltaY;
      zoomAt(v.s * Math.exp(-Math.max(-160, Math.min(160, px)) * (e.ctrlKey ? 0.01 : 0.0022)), e.clientX, e.clientY);
    };
    const onDown = (e: PointerEvent) => {
      if (e.button > 0) return;
      if (!down.size) start = { x: e.clientX, y: e.clientY, moved: false, many: false };
      down.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (down.size === 2) {
        start.many = true;
        pinch = two().d;
      }
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        /* the pointer is already gone */
      }
    };
    const onMove = (e: PointerEvent) => {
      const p = down.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      p.x = e.clientX;
      p.y = e.clientY;
      if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8) start.moved = true;
      if (down.size === 2) {
        const t = two();
        v.x += dx / 2;
        v.y += dy / 2;
        zoomAt((v.s * t.d) / pinch, t.x, t.y);
        pinch = t.d;
      } else if (down.size === 1 && v.s > 1) {
        v.x += dx;
        v.y += dy;
        draw();
      }
    };
    const onUp = (e: PointerEvent) => {
      if (!down.delete(e.pointerId) || down.size || start.many || e.type === 'pointercancel') return;
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      if (start.moved) {
        if (v.s === 1 && e.pointerType !== 'mouse' && Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy))
          window.setTimeout(() => calls.current.onStep(dx > 0 ? 1 : -1), 30);
        return;
      }
      const now = Date.now();
      if (!inside(e.clientX, e.clientY)) {
        // The second click of a double click that opened the photo must not close it
        if (now - opened > 400) window.setTimeout(() => calls.current.onClose(), 0);
        return;
      }
      if (now - lastTap.t < 320 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30) {
        lastTap.t = 0;
        if (v.s > 1) reset.current();
        else zoomAt(2.6, e.clientX, e.clientY);
      } else if (now - opened > 400) lastTap = { t: now, x: e.clientX, y: e.clientY };
    };
    // Keeps the browser from scrolling, and from eating the tap that follows a swipe
    const onTouch = (e: TouchEvent) => e.cancelable && e.preventDefault();

    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('touchstart', onTouch, { passive: false });
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
    const ro = new ResizeObserver(draw);
    ro.observe(el);
    return () => {
      ro.disconnect();
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('touchstart', onTouch);
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
    };
  }, []);

  return (
    <div className="zs" ref={box}>
      <div className="zi" ref={inner}>
        {children}
      </div>
    </div>
  );
};
