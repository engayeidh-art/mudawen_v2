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
}

export const PhotoLightboxModal: React.FC<PhotoLightboxModalProps> = ({
  photos,
  initialIndex = 0,
  workspaceId,
  reportId,
  publicVerifyCode,
  onClose,
}) => {
  const safeInitial = Math.min(Math.max(0, initialIndex), Math.max(0, photos.length - 1));
  const [index, setIndex] = useState(safeInitial);
  const touchStartX = useRef<number | null>(null);

  useEffect(() => {
    setIndex(Math.min(Math.max(0, initialIndex), Math.max(0, photos.length - 1)));
  }, [initialIndex, photos.length]);

  const total = photos.length;
  const hasMultiple = total > 1;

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
      onClick={onClose}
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
        className="relative flex-1 min-h-0 flex items-center justify-center px-3 sm:px-16 py-4"
        onTouchStart={(e) => {
          touchStartX.current = e.touches[0]?.clientX ?? null;
        }}
        onTouchEnd={(e) => {
          if (touchStartX.current === null || !hasMultiple) return;
          const endX = e.changedTouches[0]?.clientX ?? touchStartX.current;
          const dx = endX - touchStartX.current;
          touchStartX.current = null;
          if (Math.abs(dx) > 45) {
            // In RTL: swiping right advances to next, swiping left goes to previous
            if (dx > 0) goNext();
            else goPrev();
          }
        }}
      >
        {hasMultiple && (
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

        <div
          className="w-full h-full flex items-center justify-center"
          onClick={(e) => e.stopPropagation()}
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

        {hasMultiple && (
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
