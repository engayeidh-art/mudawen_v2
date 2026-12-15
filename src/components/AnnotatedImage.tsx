import React, { useEffect, useState } from 'react';
import { ImageOff, Loader2 } from 'lucide-react';
import { PhotoAnnotation } from '../types/mudawwin';
import { resolvePhotoDisplayUrl } from '../lib/photoVault';

interface AnnotatedImageProps {
  photoUrl?: string;
  photoId?: string;
  annotations?: PhotoAnnotation[];
  alt: string;
  className?: string;
  fit?: 'cover' | 'contain';
  workspaceId?: string;
  reportId?: string;
  publicVerifyCode?: string;
  onClick?: () => void;
}

export const AnnotatedImage: React.FC<AnnotatedImageProps> = ({
  photoUrl,
  photoId,
  annotations = [],
  alt,
  className = '',
  fit = 'cover',
  workspaceId,
  reportId,
  publicVerifyCode,
  onClick,
}) => {
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(null);
  const [resolving, setResolving] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setFailed(false);
    setResolving(true);
    resolvePhotoDisplayUrl(photoUrl, photoId, { workspaceId, reportId, publicVerifyCode })
      .then((url) => {
        if (active) {
          setResolvedSrc(url);
          setResolving(false);
        }
      })
      .catch(() => {
        if (active) {
          setResolvedSrc(null);
          setResolving(false);
        }
      });
    return () => {
      active = false;
    };
  }, [photoUrl, photoId, workspaceId, reportId, publicVerifyCode]);

  const isContain = fit === 'contain';

  if (resolving) {
    return (
      <div
        onClick={onClick}
        className={`flex flex-col items-center justify-center bg-[#0F172A]/10 text-[#64748B] select-none ${
          isContain ? 'min-w-[200px] min-h-[160px] rounded-2xl p-6' : ''
        } ${className}`}
      >
        <Loader2 className="w-6 h-6 animate-spin opacity-70" />
      </div>
    );
  }

  if (!resolvedSrc || failed) {
    return (
      <div
        onClick={onClick}
        className={`flex flex-col items-center justify-center bg-[#F1F4F6] text-[#64748B] border border-[#E2E8F0] select-none ${
          isContain ? 'min-w-[220px] min-h-[160px] rounded-2xl p-6' : ''
        } ${className}`}
      >
        <ImageOff className="w-6 h-6 mb-1.5 opacity-60" />
        <span className="text-[11px]">{alt || 'صورة غير متوفرة'}</span>
      </div>
    );
  }

  const mediaElement = (
    <>
      <img
        src={resolvedSrc}
        alt={alt}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={
          isContain
            ? 'max-w-[92vw] max-h-[76vh] w-auto h-auto object-contain block rounded-lg'
            : 'w-full h-full object-cover block'
        }
      />
      {annotations.length > 0 && (
        <svg
          viewBox="0 0 1000 1000"
          preserveAspectRatio="none"
          className="absolute inset-0 w-full h-full pointer-events-none"
        >
          <defs>
            {annotations.map((ann) =>
              ann.type === 'arrow' ? (
                <marker
                  key={`m-${ann.id}`}
                  id={`arrow-${ann.id}`}
                  markerWidth="8"
                  markerHeight="8"
                  refX="6"
                  refY="3"
                  orient="auto"
                >
                  <path d="M0,0 L0,6 L7,3 z" fill={ann.color} />
                </marker>
              ) : null
            )}
          </defs>
          {annotations.map((ann) => {
            const x1 = ann.x1 * 1000;
            const y1 = ann.y1 * 1000;
            const x2 = ann.x2 * 1000;
            const y2 = ann.y2 * 1000;
            const sw = Math.max(4, ann.strokeWidth * 2.4);

            if (ann.type === 'arrow') {
              return (
                <line
                  key={ann.id}
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke={ann.color}
                  strokeWidth={sw}
                  strokeLinecap="round"
                  markerEnd={`url(#arrow-${ann.id})`}
                />
              );
            }
            if (ann.type === 'rect') {
              const rx = Math.min(x1, x2);
              const ry = Math.min(y1, y2);
              const rw = Math.abs(x2 - x1);
              const rh = Math.abs(y2 - y1);
              return (
                <rect
                  key={ann.id}
                  x={rx}
                  y={ry}
                  width={rw}
                  height={rh}
                  fill="none"
                  stroke={ann.color}
                  strokeWidth={sw}
                  rx="8"
                />
              );
            }
            if (ann.type === 'circle') {
              const cx = (x1 + x2) / 2;
              const cy = (y1 + y2) / 2;
              const rx = Math.abs(x2 - x1) / 2;
              const ry = Math.abs(y2 - y1) / 2;
              return (
                <ellipse
                  key={ann.id}
                  cx={cx}
                  cy={cy}
                  rx={Math.max(12, rx)}
                  ry={Math.max(12, ry)}
                  fill="none"
                  stroke={ann.color}
                  strokeWidth={sw}
                />
              );
            }
            if (ann.type === 'pin') {
              return (
                <g key={ann.id}>
                  <circle cx={x1} cy={y1} r="28" fill={ann.color} stroke="#FFFFFF" strokeWidth="5" />
                  <text
                    x={x1}
                    y={y1 + 10}
                    textAnchor="middle"
                    fill="#FFFFFF"
                    fontSize="28"
                    fontWeight="700"
                    fontFamily="IBM Plex Mono, monospace"
                  >
                    {ann.pinNumber || 1}
                  </text>
                </g>
              );
            }
            if (ann.type === 'text' && ann.label) {
              return (
                <g key={ann.id}>
                  <rect
                    x={x1 - 8}
                    y={y1 - 30}
                    width={Math.max(110, ann.label.length * 16 + 24)}
                    height="42"
                    rx="8"
                    fill={ann.color}
                    fillOpacity="0.92"
                  />
                  <text
                    x={x1 + 6}
                    y={y1 - 2}
                    fill="#FFFFFF"
                    fontSize="24"
                    fontWeight="600"
                    fontFamily="IBM Plex Sans Arabic, sans-serif"
                  >
                    {ann.label}
                  </text>
                </g>
              );
            }
            return null;
          })}
        </svg>
      )}
    </>
  );

  if (isContain) {
    return (
      <div
        onClick={onClick}
        className={`relative inline-flex items-center justify-center max-w-full max-h-full select-none ${className}`}
      >
        {mediaElement}
      </div>
    );
  }

  return (
    <div
      onClick={onClick}
      className={`relative overflow-hidden bg-[#F1F4F6] select-none ${className}`}
    >
      {mediaElement}
    </div>
  );
};
