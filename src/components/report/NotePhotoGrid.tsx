import React, { useLayoutEffect, useRef, useState } from 'react';
import { Check, Plus } from 'lucide-react';
import { DefectPhoto, PhotoAnnotation } from '../../types/mudawwin';
import { AnnotatedImage } from '../AnnotatedImage';

export type PhotoSize = 'sm' | 'md';
export const PHOTO_SIZES: Record<PhotoSize, { label: string; min: number; rows: number }> = {
  sm: { label: 'صغير', min: 124, rows: 3 },
  md: { label: 'وسط', min: 196, rows: 2 },
};
const GAP = 8;
const BOX = 400; // the note's fields need this much width
const KEY = 'mudawen.card.photo';
export const readPhotoSize = (): PhotoSize => {
  try {
    return localStorage.getItem(KEY) === 'sm' ? 'sm' : 'md';
  } catch {
    return 'md';
  }
};
export const savePhotoSize = (v: PhotoSize) => {
  try {
    localStorage.setItem(KEY, v);
  } catch {
    // storage blocked: the size holds until the page closes
  }
};

/**
 * The open card: one grid of equal photo cells, and the note's fields as a box over several of them.
 * Photos fill the rest of the box's rows, then go on below it, so no part of the card stays empty.
 */
export const NotePhotoGrid: React.FC<{
  size: PhotoSize;
  /** Cells to place, photos and «إضافة صور». */
  count: number;
  note: React.ReactNode;
  children: React.ReactNode;
}> = ({ size, count, note, children }) => {
  const root = useRef<HTMLDivElement | null>(null);
  const box = useRef<HTMLDivElement | null>(null);
  const [dim, setDim] = useState({ w: 0, h: 0 });

  useLayoutEffect(() => {
    const read = () => {
      const w = root.current?.clientWidth || 0;
      const h = box.current?.offsetHeight || 0;
      setDim((d) => (d.w === w && d.h === h ? d : { w, h }));
    };
    read();
    const ro = new ResizeObserver(read);
    if (root.current) ro.observe(root.current);
    if (box.current) ro.observe(box.current);
    return () => ro.disconnect();
  }, []);

  const { min, rows } = PHOTO_SIZES[size];
  const cols = Math.max(1, Math.floor((dim.w + GAP) / (min + GAP)));
  const colW = (dim.w - (cols - 1) * GAP) / cols;
  const rowH = Math.round(colW * 1.2);
  const need = Math.min(cols, Math.ceil((BOX + GAP) / (colW + GAP)));
  // Few photos leave the box more width instead of leaving holes beside it
  const beside = Math.min(cols - need, Math.ceil(count / rows));
  const span = Math.max(1, cols - beside);
  const tall = Math.max(1, Math.ceil((dim.h + GAP) / (rowH + GAP)));

  return (
    <div
      ref={root}
      className="grid"
      style={{
        gap: GAP,
        gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
        gridAutoRows: beside > 0 ? rowH : undefined,
      }}
    >
      <div
        className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC]"
        style={{ gridColumn: `1 / span ${span}`, gridRow: beside > 0 ? `span ${tall}` : undefined }}
      >
        <div ref={box} className="@container p-3">
          {note}
        </div>
      </div>
      {React.Children.map(children, (c) => c && <div style={beside > 0 ? undefined : { height: rowH }}>{c}</div>)}
    </div>
  );
};

/** A photo of the open card, as on the photos page: the picture opens it, the circle selects it. */
export const NotePhotoTile: React.FC<{
  photo: DefectPhoto;
  annotations?: PhotoAnnotation[];
  alt: string;
  workspaceId: string;
  reportId: string;
  selected: boolean;
  onOpen: () => void;
  onSelect: () => void;
  onDragStart: () => void;
  onDragEnd: () => void;
}> = ({ photo, annotations, alt, workspaceId, reportId, selected, onOpen, onSelect, onDragStart, onDragEnd }) => (
  <div
    draggable
    onDragStart={(e) => {
      e.dataTransfer.effectAllowed = 'copyMove';
      e.dataTransfer.setData('text/plain', photo.id);
      onDragStart();
    }}
    onDragEnd={onDragEnd}
    className={`relative w-full h-full rounded-xl overflow-hidden bg-[#F1F4F6] ${
      selected ? 'outline-4 -outline-offset-4 outline-[#2563EB]' : ''
    }`}
  >
    <AnnotatedImage
      photoUrl={photo.url}
      photoId={photo.id}
      annotations={annotations}
      alt={alt}
      workspaceId={workspaceId}
      reportId={reportId}
      onClick={onOpen}
      className="w-full h-full cursor-zoom-in"
    />
    <button
      type="button"
      aria-pressed={selected}
      aria-label="تحديد الصورة"
      title="تحديد"
      onClick={onSelect}
      className="absolute top-0.5 right-0.5 w-10 h-10 flex items-center justify-center"
    >
      <span
        className={`w-6 h-6 rounded-full border-2 border-white shadow flex items-center justify-center ${
          selected ? 'bg-[#2563EB] text-white' : 'bg-black/35 text-transparent'
        }`}
      >
        <Check className="w-3.5 h-3.5 stroke-[3.5]" />
      </span>
    </button>
  </div>
);

export const AddPhotosTile: React.FC<{ max: number; onClick: () => void }> = ({ max, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    title={`حتى ${max} صورة للملاحظة`}
    className="w-full h-full rounded-xl border-2 border-dashed border-[#CBD5E1] bg-white text-[#475569] hover:border-[#0F5C4D] hover:text-[#0F5C4D] flex flex-col items-center justify-center gap-1.5 text-xs font-semibold transition-colors"
  >
    <Plus className="w-5 h-5" />
    إضافة صور
  </button>
);
