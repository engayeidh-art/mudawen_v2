import React, { useEffect, useRef, useState } from 'react';
import { TitleHit } from '../../lib/officeNotes';

interface TitleFieldProps {
  id: string; // changes with the note, so the text resets
  value: string;
  placeholder?: string;
  className?: string;
  suggest: (text: string) => TitleHit[];
  onText: (v: string) => void;
  onHit: (hit: TitleHit) => void;
}

/** A note's title: while typing it offers the titles already in this report, then the library's. */
export const TitleField: React.FC<TitleFieldProps> = ({ id, value, placeholder, className, suggest, onText, onHit }) => {
  const [text, setText] = useState(value);
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(-1);
  const box = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => {
    setText(value);
    setOpen(false);
  }, [id, value]);
  const hits = open && text.trim() && text.trim() !== value.trim() ? suggest(text) : [];
  const picked = useRef(false);
  const pick = (h: TitleHit) => {
    setText(h.existing ? value : h.label);
    onHit(h);
    picked.current = true; // leaving the field must not save the half-typed text
    box.current?.blur();
    picked.current = false;
  };
  return (
    <div className="tf">
      <textarea
        ref={box}
        rows={1}
        className={className}
        value={text}
        placeholder={placeholder}
        aria-label="العنوان"
        autoComplete="off"
        onChange={(e) => {
          setText(e.target.value.replace(/\n/g, ' '));
          setOpen(true);
          setHi(-1);
        }}
        onBlur={() => {
          setOpen(false);
          if (picked.current) return;
          const v = text.trim();
          if (v && v !== value.trim()) onText(v);
          else if (!v) setText(value);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            if (!hits.length) return;
            e.preventDefault();
            setHi((i) => Math.max(-1, Math.min(hits.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1))));
          } else if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
            e.preventDefault();
            if (hits[hi]) pick(hits[hi]);
            else box.current?.blur();
          } else if (e.key === 'Escape' && open) {
            e.stopPropagation();
            setOpen(false);
            setText(value);
          }
        }}
      />
      {hits.length > 0 && (
        <div className="tf-list" role="listbox">
          {hits.map((h, i) => (
            <button
              key={`${h.existing || ''}${h.component || ''}${h.label}`}
              type="button"
              role="option"
              aria-selected={i === hi}
              className="tf-i"
              // Before the field loses focus and saves the half-typed text
              onPointerDown={(e) => {
                e.preventDefault();
                pick(h);
              }}
            >
              <span>{h.label}</span>
              <small className={h.existing ? 'ex' : ''}>{h.hint}</small>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
