import React, { useEffect, useRef, useState } from 'react';
import { Mic, Pause, Play } from 'lucide-react';
import { DefectVoiceNote } from '../types/mudawwin';
import { loadVoiceNoteUrl } from '../lib/voiceNotes';

interface VoiceNotePlayerProps {
  workspaceId: string;
  reportId: string;
  voiceNote: DefectVoiceNote;
  className?: string;
}

/** Small play button for a note's voice clip (phone list + office studio). */
export const VoiceNotePlayer: React.FC<VoiceNotePlayerProps> = ({
  workspaceId,
  reportId,
  voiceNote,
  className = '',
}) => {
  const [state, setState] = useState<'idle' | 'loading' | 'playing' | 'missing'>('idle');
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => () => audioRef.current?.pause(), []);

  const toggle = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (state === 'playing') {
      audioRef.current?.pause();
      setState('idle');
      return;
    }
    setState('loading');
    try {
      if (!audioRef.current) {
        const url = await loadVoiceNoteUrl(workspaceId, reportId, voiceNote.mediaId);
        if (!url) {
          setState('missing');
          return;
        }
        audioRef.current = new Audio(url);
        audioRef.current.onended = () => setState('idle');
      }
      await audioRef.current.play();
      setState('playing');
    } catch {
      setState('missing');
    }
  };

  const secs = voiceNote.durationSec || 0;
  const label = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;

  return (
    <button
      type="button"
      onClick={toggle}
      className={`inline-flex items-center gap-1 h-7 px-2 rounded-lg bg-[#0F5C4D]/10 text-[#0F5C4D] dark:text-[#34D399] text-[11px] font-semibold ${className}`}
      title="ملاحظة صوتية"
    >
      {state === 'playing' ? <Pause className="w-3.5 h-3.5" /> : state === 'loading' ? <Mic className="w-3.5 h-3.5 animate-pulse" /> : <Play className="w-3.5 h-3.5" />}
      <span className="font-mono tabular-nums" dir="ltr">{state === 'missing' ? '—' : label}</span>
      <span>{state === 'missing' ? 'لم يصل بعد' : 'صوت'}</span>
    </button>
  );
};
