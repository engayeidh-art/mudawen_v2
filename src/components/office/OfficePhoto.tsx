import React, { useEffect, useRef, useState } from 'react';
import { ImageOff } from 'lucide-react';
import { DefectPhoto } from '../../types/mudawwin';
import { dataUrlToBlob, resolvePhotoDisplayUrl } from '../../lib/photoVault';

// A report can hold hundreds of photos: load only those near the screen, a few at a time,
// and keep them as blobs so the page's memory stays small.
const cache = new Map<string, { src: string; ratio?: number }>();
const waiting: (() => void)[] = [];
let running = 0;
const LIMIT = 8;

function next() {
  while (running < LIMIT && waiting.length) {
    running += 1;
    waiting.pop()!(); // newest first: what the engineer is looking at now
  }
}

const cacheKey = (p: DefectPhoto) => `${p.id}|${p.url}`;

function load(p: DefectPhoto, workspaceId: string, reportId: string): { done: Promise<string | null>; cancel: () => void } {
  const key = cacheKey(p);
  let cancelled = false;
  const done = new Promise<string | null>((resolve) => {
    waiting.push(async () => {
      let src: string | null = cache.get(key)?.src || null;
      try {
        if (!src && !cancelled) {
          const url = await resolvePhotoDisplayUrl(p.url, p.id, { workspaceId, reportId });
          if (url) {
            src = url.startsWith('data:') ? URL.createObjectURL(dataUrlToBlob(url)) : url;
            cache.set(key, { src });
          }
        }
      } catch {
        src = null;
      } finally {
        running -= 1;
        resolve(src);
        next();
      }
    });
    next();
  });
  return { done, cancel: () => { cancelled = true; } };
}

/** Frees the photos of this page when it closes. */
export function releaseOfficePhotos(): void {
  cache.forEach((v) => v.src.startsWith('blob:') && URL.revokeObjectURL(v.src));
  cache.clear();
}

interface OfficeImageProps {
  photo: DefectPhoto;
  workspaceId: string;
  reportId: string;
  eager?: boolean;
  onRatio?: (ratio: number) => void;
}

export const OfficeImage: React.FC<OfficeImageProps> = ({ photo, workspaceId, reportId, eager = false, onRatio }) => {
  const key = cacheKey(photo);
  const [src, setSrc] = useState<string | null>(() => cache.get(key)?.src || null);
  const [failed, setFailed] = useState(false);
  const [near, setNear] = useState(eager);
  const holder = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    if (near || src) return;
    const el = holder.current;
    if (!el) return;
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setNear(true), {
      rootMargin: '900px 0px',
    });
    io.observe(el);
    return () => io.disconnect();
  }, [near, src]);

  useEffect(() => {
    const hit = cache.get(key)?.src || null;
    setSrc(hit);
    setFailed(false);
    if (hit || !near) return;
    let on = true;
    const job = load(photo, workspaceId, reportId);
    job.done.then((s) => {
      if (!on) return;
      setSrc(s);
      setFailed(!s);
    });
    return () => {
      on = false;
      job.cancel();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, near, workspaceId, reportId]);

  if (src && !failed) {
    return (
      <img
        src={src}
        alt=""
        draggable={false}
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        onLoad={(e) => {
          const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
          if (!w || !h) return;
          const c = cache.get(key);
          if (c) c.ratio = w / h;
          onRatio?.(w / h);
        }}
      />
    );
  }
  if (failed) {
    return (
      <span className="no">
        <ImageOff className="i" aria-hidden="true" />
        {photo.url.startsWith('local://') ? 'لم تُرفع من الجوال بعد' : 'تعذر عرض الصورة'}
      </span>
    );
  }
  return <span ref={holder} className="no wait" />;
};

/** The clipboard takes PNG only; drawing through an <img> keeps the photo upright. */
async function photoPng(p: DefectPhoto, workspaceId: string, reportId: string): Promise<Blob> {
  const src = cache.get(cacheKey(p))?.src || (await load(p, workspaceId, reportId).done);
  if (!src) throw new Error('no photo');
  const img = new Image();
  if (!src.startsWith('blob:')) img.crossOrigin = 'anonymous';
  img.src = src;
  await img.decode();
  const k = Math.min(1, 2400 / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.round(img.naturalWidth * k);
  c.height = Math.round(img.naturalHeight * k);
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('no blob'))), 'image/png'));
}

/** Puts the picture itself on the clipboard. The write starts inside the click, as Safari needs. */
export async function copyOfficePhoto(p: DefectPhoto, workspaceId: string, reportId: string): Promise<boolean> {
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': photoPng(p, workspaceId, reportId) })]);
    return true;
  } catch {
    return false;
  }
}

export const knownRatio = (p: DefectPhoto): number => cache.get(cacheKey(p))?.ratio || 0.75;
