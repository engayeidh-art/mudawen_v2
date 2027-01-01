import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { PhotoAnnotation } from '../types/mudawwin';
import { AnnotatedImage } from './AnnotatedImage';

export interface LightboxPhotoItem {
  id?: string;
  url?: string;
  photoId?: string;
  photoUrl?: string;
  alt?: string;
  caption?: string;
  annotations?: PhotoAnnotation[];
}

interface PhotoLightboxModalProps {
  photos: LightboxPhotoItem[];
  initialIndex?: number;
  workspaceId?: string;
  reportId?: string;
  publicVerifyCode?: string;
  onClose: () => void;
  /** A command about the open photo, shown in the top bar. */
  renderAction?: (index: number) => React.ReactNode;
}

export const PhotoLightboxModal: React.FC<PhotoLightboxModalProps> = ({
  photos,
  initialIndex = 0,
  workspaceId,
  reportId,
  publicVerifyCode,
  onClose,
  renderAction,
}) => {
  const safeInitial = Math.min(Math.max(0, initialIndex), Math.max(0, photos.length - 1));
  const [index, setIndex] = useState(safeInitial);
  const touchStartX = useRef<number | null>(null);

  // Zoom & pan state (pinch with two fingers, double tap / double click, mouse wheel)
  const MAX_ZOOM = 5;
  const [zoom, setZoom] = useState<{ scale: number; x: number; y: number }>({ scale: 1, x: 0, y: 0 });
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const pinchRef = useRef<{ dist: number; scale: number; midX: number; midY: number; x: number; y: number } | null>(null);
  const panRef = useRef<{ startX: number; startY: number; x: number; y: number } | null>(null);
  const gestureMovedRef = useRef(false);
  const lastTapRef = useRef<number>(0);
  const isZoomed = zoom.scale > 1.01;

  const resetZoom = useCallback(() => setZoom({ scale: 1, x: 0, y: 0 }), []);

  useEffect(() => {
    resetZoom();
  }, [index, resetZoom]);

  useEffect(() => {
    setIndex(Math.min(Math.max(0, initialIndex), Math.max(0, photos.length - 1)));
  }, [initialIndex, photos.length]);

  const total = photos.length;
  const hasMultiple = total > 1;

  // Tap on the dark area around the photo: closes the viewer (or un-zooms first if zoomed in).
  const handleBackdropTap = useCallback(() => {
    if (zoomRef.current.scale > 1.01) {
      resetZoom();
      return;
    }
    onClose();
  }, [onClose, resetZoom]);

  const toggleZoomAt = useCallback(() => {
    if (zoomRef.current.scale > 1.01) resetZoom();
    else setZoom({ scale: 2.5, x: 0, y: 0 });
  }, [resetZoom]);

  const goPrev = useCallback(() => {
    if (!hasMultiple) return;
    setIndex((prev) => (prev - 1 + total) % total);
  }, [hasMultiple, total]);

  const goNext = useCallback(() => {
    if (!hasMultiple) return;
    setIndex((prev) => (prev + 1) % total);
  }, [hasMultiple, total]);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        goPrev();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goNext();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [goNext, goPrev, onClose]);

  if (total === 0) return null;
  const current = photos[index] || photos[0];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="عارض الصور المكبّرة"
      dir="rtl"
      className="fixed inset-0 z-[90] bg-black/95 backdrop-blur-sm flex flex-col select-none"
      onClick={handleBackdropTap}
    >
      {/* Top Bar */}
      <div
        className="pt-safe px-4 sm:px-6 h-16 flex items-center justify-between gap-4 border-b border-white/10 shrink-0"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 min-w-0 text-white">
          <span className="font-mono text-xs sm:text-sm tabular-nums text-white/90 shrink-0">
            {index + 1} / {total}
          </span>
          {(current.caption || current.alt) && (
            <span className="text-xs sm:text-sm text-white/75 truncate">
              {current.caption || current.alt}
            </span>
          )}
        </div>

        {renderAction && <div className="ms-auto shrink-0">{renderAction(index)}</div>}
        <button
          type="button"
          onClick={onClose}
          className="min-w-[44px] min-h-[44px] rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors shrink-0"
          aria-label="إغلاق الصورة"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Main Image Stage */}
      <div
        className="relative flex-1 min-h-0 flex items-center justify-center px-3 sm:px-16 py-4 overflow-hidden"
        style={{ touchAction: 'none' }}
        onTouchStart={(e) => {
          if (e.touches.length === 2) {
            const [a, b] = [e.touches[0], e.touches[1]];
            pinchRef.current = {
              dist: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1,
              scale: zoomRef.current.scale,
              midX: (a.clientX + b.clientX) / 2,
              midY: (a.clientY + b.clientY) / 2,
              x: zoomRef.current.x,
              y: zoomRef.current.y,
            };
            panRef.current = null;
            touchStartX.current = null;
            gestureMovedRef.current = true;
            return;
          }
          if (e.touches.length === 1) {
            const t = e.touches[0];
            gestureMovedRef.current = false;
            if (zoomRef.current.scale > 1.01) {
              panRef.current = { startX: t.clientX, startY: t.clientY, x: zoomRef.current.x, y: zoomRef.current.y };
              touchStartX.current = null;
            } else {
              touchStartX.current = t.clientX;
            }
          }
        }}
        onTouchMove={(e) => {
          if (e.touches.length === 2 && pinchRef.current) {
            const [a, b] = [e.touches[0], e.touches[1]];
            const p = pinchRef.current;
            const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1;
            const nextScale = Math.min(MAX_ZOOM, Math.max(1, p.scale * (dist / p.dist)));
            const midX = (a.clientX + b.clientX) / 2;
            const midY = (a.clientY + b.clientY) / 2;
            setZoom({
              scale: nextScale,
              x: nextScale <= 1.01 ? 0 : p.x + (midX - p.midX),
              y: nextScale <= 1.01 ? 0 : p.y + (midY - p.midY),
            });
            return;
          }
          if (e.touches.length === 1 && panRef.current) {
            const t = e.touches[0];
            const base = panRef.current;
            const dx = t.clientX - base.startX;
            const dy = t.clientY - base.startY;
            if (Math.abs(dx) > 4 || Math.abs(dy) > 4) gestureMovedRef.current = true;
            setZoom((z) => ({ ...z, x: base.x + dx, y: base.y + dy }));
          }
        }}
        onTouchEnd={(e) => {
          if (pinchRef.current) {
            if (e.touches.length < 2) {
              pinchRef.current = null;
              if (zoomRef.current.scale <= 1.01) resetZoom();
            }
            return;
          }
          if (panRef.current) {
            panRef.current = null;
            return;
          }
          if (touchStartX.current === null) return;
          const endX = e.changedTouches[0]?.clientX ?? touchStartX.current;
          const dx = endX - touchStartX.current;
          touchStartX.current = null;
          if (Math.abs(dx) > 45) {
            gestureMovedRef.current = true;
            if (!hasMultiple) return;
            // In RTL: swiping right advances to next, swiping left goes to previous
            if (dx > 0) goNext();
            else goPrev();
          }
        }}
        onWheel={(e) => {
          const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
          setZoom((z) => {
            const nextScale = Math.min(MAX_ZOOM, Math.max(1, z.scale * factor));
            return nextScale <= 1.01 ? { scale: 1, x: 0, y: 0 } : { ...z, scale: nextScale };
          });
        }}
        onMouseDown={(e) => {
          if (zoomRef.current.scale <= 1.01 || e.button !== 0) return;
          e.preventDefault();
          gestureMovedRef.current = false;
          panRef.current = { startX: e.clientX, startY: e.clientY, x: zoomRef.current.x, y: zoomRef.current.y };
        }}
        onMouseMove={(e) => {
          if (!panRef.current || e.buttons !== 1) return;
          const base = panRef.current;
          const dx = e.clientX - base.startX;
          const dy = e.clientY - base.startY;
          if (Math.abs(dx) > 4 || Math.abs(dy) > 4) gestureMovedRef.current = true;
          setZoom((z) => ({ ...z, x: base.x + dx, y: base.y + dy }));
        }}
        onMouseUp={() => {
          panRef.current = null;
        }}
        onMouseLeave={() => {
          panRef.current = null;
        }}
        onClick={(e) => {
          e.stopPropagation();
          // A drag, pinch or swipe is not a tap.
          if (gestureMovedRef.current) {
            gestureMovedRef.current = false;
            return;
          }
          const target = e.target as HTMLElement;
          const onPhoto = !!target.closest('[data-lightbox-photo]');
          const onButton = !!target.closest('button');
          if (onButton) return;
          if (onPhoto) {
            // Double tap / double click on the photo zooms in or out.
            const now = Date.now();
            if (now - lastTapRef.current < 300) {
              lastTapRef.current = 0;
              toggleZoomAt();
            } else {
              lastTapRef.current = now;
            }
            return;
          }
          handleBackdropTap();
        }}
      >
        {hasMultiple && !isZoomed && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              goPrev();
            }}
            className="absolute right-2 sm:right-5 top-1/2 -translate-y-1/2 z-10 w-11 h-11 sm:w-12 sm:h-12 rounded-full bg-black/65 hover:bg-black/85 border border-white/20 text-white flex items-center justify-center transition-colors"
            aria-label="الصورة السابقة"
            title="السابق"
          >
            <ChevronRight className="w-6 h-6" />
          </button>
        )}

        <div className="w-full h-full flex items-center justify-center pointer-events-none">
          <div
            data-lightbox-photo
            className="pointer-events-auto inline-flex"
            style={{
              transform: `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.scale})`,
              transformOrigin: 'center center',
              transition: pinchRef.current || panRef.current ? 'none' : 'transform 150ms ease-out',
              cursor: isZoomed ? 'grab' : 'zoom-in',
            }}
          >
            <AnnotatedImage
              key={`${current.id || current.photoId || ''}-${current.url || current.photoUrl || ''}-${index}`}
              photoId={current.id || current.photoId}
              photoUrl={current.url || current.photoUrl}
              annotations={current.annotations}
              alt={current.alt || `صورة ${index + 1}`}
              fit="contain"
              workspaceId={workspaceId}
              reportId={reportId}
              publicVerifyCode={publicVerifyCode}
            />
          </div>
        </div>

        {hasMultiple && !isZoomed && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              goNext();
            }}
            className="absolute left-2 sm:left-5 top-1/2 -translate-y-1/2 z-10 w-11 h-11 sm:w-12 sm:h-12 rounded-full bg-black/65 hover:bg-black/85 border border-white/20 text-white flex items-center justify-center transition-colors"
            aria-label="الصورة التالية"
            title="التالي"
          >
            <ChevronLeft className="w-6 h-6" />
          </button>
        )}
      </div>

      {/* Bottom Thumbnail Strip (for multi-photo navigation) */}
      {hasMultiple && (
        <div
          className="px-4 py-3 pb-safe-3 border-t border-white/10 bg-black/60 shrink-0"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="max-w-4xl mx-auto flex items-center justify-center gap-2 overflow-x-auto no-scrollbar">
            {photos.map((ph, idx) => {
              const isAct = idx === index;
              return (
                <button
                  key={`${ph.id || 'p'}-${idx}`}
                  type="button"
                  onClick={() => setIndex(idx)}
                  className={`relative w-14 h-11 rounded-lg overflow-hidden border-2 shrink-0 transition-all ${
                    isAct ? 'border-[#10B981] opacity-100 scale-105' : 'border-white/20 opacity-60 hover:opacity-90'
                  }`}
                  aria-label={`عرض الصورة ${idx + 1}`}
                >
                  <AnnotatedImage
                    photoId={ph.id || ph.photoId}
                    photoUrl={ph.url || ph.photoUrl}
                    annotations={ph.annotations}
                    alt={ph.alt || `مصغرة ${idx + 1}`}
                    workspaceId={workspaceId}
                    reportId={reportId}
                    publicVerifyCode={publicVerifyCode}
                    className="w-full h-full"
                  />
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
