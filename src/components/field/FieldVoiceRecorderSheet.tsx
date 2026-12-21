import React, { useEffect, useRef, useState } from 'react';
import { Check, Mic, Pause, Play, RotateCcw, Square, X } from 'lucide-react';
import { SectionName } from '../../types/mudawwin';
import { SECTIONS, SECTION_COLORS } from '../../data/notesLibraryV5';

/** Longest clip; keeps one recording small enough for a single media document. */
export const MAX_VOICE_SECONDS = 90;

function pickMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
  return candidates.find((t) => MediaRecorder.isTypeSupported?.(t)) || '';
}

const fmt = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

export interface VoiceClip {
  blob: Blob;
  mimeType: string;
  durationSec: number;
}

interface FieldVoiceRecorderSheetProps {
  /** Context line under the header (section, or the note the recording belongs to). */
  title: string;
  /** «أخرى» note: shows a title box; saving needs a recording or a typed title. */
  askTitle?: boolean;
  initialTitle?: string;
  /** «أخرى» note: section chips (required). */
  initialSection?: SectionName | null;
  /** Microphone shown (voice mode switch). Off: the «أخرى» sheet is a title box only. */
  allowVoice?: boolean;
  saving?: boolean;
  onSave: (clip: VoiceClip | null, typedTitle: string, section: SectionName | null) => Promise<void> | void;
  onClose: () => void;
}

/**
 * «أخرى» note recorder: a note that is not in the library is written or spoken.
 * Works like a voice recorder: record / stop, listen, redo, save — or close.
 */
export const FieldVoiceRecorderSheet: React.FC<FieldVoiceRecorderSheetProps> = ({
  title,
  askTitle = false,
  initialTitle = '',
  initialSection = null,
  allowVoice = true,
  saving = false,
  onSave,
  onClose,
}) => {
  const [typedTitle, setTypedTitle] = useState(initialTitle);
  const [section, setSection] = useState<SectionName | null>(initialSection);
  const [phase, setPhase] = useState<'idle' | 'recording' | 'recorded'>('idle');
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [clip, setClip] = useState<{ blob: Blob; url: string; mime: string; duration: number } | null>(null);
  const [playing, setPlaying] = useState(false);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef(0);
  const tickRef = useRef<number | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const stopTracks = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  };

  const clearTick = () => {
    if (tickRef.current !== null) window.clearInterval(tickRef.current);
    tickRef.current = null;
  };

  useEffect(
    () => () => {
      clearTick();
      try {
        if (recorderRef.current?.state === 'recording') recorderRef.current.stop();
      } catch {
        // ignore
      }
      stopTracks();
      audioRef.current?.pause();
    },
    []
  );

  useEffect(() => () => {
    if (clip) URL.revokeObjectURL(clip.url);
  }, [clip]);

  const startRecording = async () => {
    setError(null);
    if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setError('المتصفح هذا ما يدعم التسجيل الصوتي');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const mime = pickMimeType();
      const rec = new MediaRecorder(stream, {
        ...(mime ? { mimeType: mime } : {}),
        audioBitsPerSecond: 24000,
      });
      chunksRef.current = [];
      rec.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunksRef.current.push(e.data);
      };
      rec.onstop = () => {
        clearTick();
        stopTracks();
        const type = rec.mimeType || mime || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type });
        const duration = Math.max(1, Math.round((Date.now() - startedAtRef.current) / 1000));
        if (blob.size === 0) {
          setPhase('idle');
          setError('ما انسجل صوت، جرّب مرة ثانية');
          return;
        }
        setClip({ blob, url: URL.createObjectURL(blob), mime: type, duration });
        setPhase('recorded');
      };
      recorderRef.current = rec;
      startedAtRef.current = Date.now();
      setElapsed(0);
      rec.start(1000);
      setPhase('recording');
      tickRef.current = window.setInterval(() => {
        const sec = (Date.now() - startedAtRef.current) / 1000;
        setElapsed(sec);
        if (sec >= MAX_VOICE_SECONDS) stopRecording();
      }, 250);
    } catch {
      stopTracks();
      setError('ما قدرنا نفتح المايك. اسمح للتطبيق باستخدام المايكروفون وجرّب مرة ثانية.');
    }
  };

  function stopRecording() {
    const rec = recorderRef.current;
    if (rec && rec.state === 'recording') rec.stop();
  }

  const redo = () => {
    audioRef.current?.pause();
    setPlaying(false);
    setClip(null);
    setPhase('idle');
    setElapsed(0);
    void startRecording();
  };

  const togglePlay = () => {
    if (!clip) return;
    if (!audioRef.current) {
      audioRef.current = new Audio();
      audioRef.current.onended = () => setPlaying(false);
    }
    const a = audioRef.current;
    if (playing) {
      a.pause();
      setPlaying(false);
      return;
    }
    if (a.src !== clip.url) a.src = clip.url;
    void a.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
  };

  const canSave =
    !saving &&
    phase !== 'recording' &&
    (!askTitle || !!section) &&
    (!!clip || (askTitle && typedTitle.trim().length > 0));
  const handleSave = async () => {
    if (!canSave) return;
    audioRef.current?.pause();
    await onSave(
      clip ? { blob: clip.blob, mimeType: clip.mime, durationSec: clip.duration } : null,
      typedTitle.trim(),
      section
    );
  };

  const progress = Math.min(1, elapsed / MAX_VOICE_SECONDS);

  return (
    <div className="fixed inset-0 z-[120] flex items-end justify-center" dir="rtl">
      <div className="absolute inset-0 bg-black/55" onClick={() => !saving && phase !== 'recording' && onClose()} />
      <div className="relative w-full max-w-lg mb-[calc(14vh+env(safe-area-inset-bottom))] mx-2 rounded-3xl bg-white dark:bg-[#131C24] text-[#0F172A] dark:text-[#F1F5F9] border border-[#E2E8F0] dark:border-[#243240] shadow-2xl p-4 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[11px] font-bold text-[#0F5C4D] dark:text-[#34D399]">{askTitle ? 'ملاحظة أخرى' : 'ملاحظة صوتية'}</div>
            <div className="text-sm font-semibold truncate">{title}</div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving || phase === 'recording'}
            className="h-8 px-2.5 rounded-lg bg-[#F1F4F6] dark:bg-[#1E293B] text-[#475569] dark:text-[#CBD5E1] text-xs font-semibold flex items-center gap-1 disabled:opacity-50"
          >
            <X className="w-3.5 h-3.5" />
            <span>{askTitle ? 'إلغاء' : 'تخطي'}</span>
          </button>
        </div>

        {askTitle && (
          <input
            type="text"
            value={typedTitle}
            onChange={(e) => setTypedTitle(e.target.value)}
            maxLength={180}
            placeholder={allowVoice ? 'اكتب الملاحظة (اختياري إذا سجّلت صوت)' : 'اكتب الملاحظة'}
            className="w-full h-11 px-3 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#0B1218] text-base"
          />
        )}

        {askTitle && (
          <div className="grid grid-cols-4 gap-1.5">
            {SECTIONS.map((sec) => {
              const active = section === sec;
              return (
                <button
                  key={sec}
                  type="button"
                  onClick={() => setSection(sec)}
                  style={
                    active
                      ? { backgroundColor: SECTION_COLORS[sec].hex, borderColor: SECTION_COLORS[sec].hex, color: '#fff' }
                      : { borderColor: `${SECTION_COLORS[sec].hex}66`, color: SECTION_COLORS[sec].hex }
                  }
                  className="h-9 rounded-lg border text-xs font-bold"
                >
                  {sec}
                </button>
              );
            })}
          </div>
        )}

        {allowVoice && (
        <div className="flex flex-col items-center gap-2 py-2">
          {phase === 'recording' ? (
            <button
              type="button"
              onClick={stopRecording}
              className="w-20 h-20 rounded-full bg-[#DC2626] text-white flex items-center justify-center shadow-lg active:scale-95 animate-pulse"
              aria-label="إيقاف التسجيل"
            >
              <Square className="w-8 h-8 fill-current" />
            </button>
          ) : phase === 'recorded' ? (
            <button
              type="button"
              onClick={togglePlay}
              className="w-20 h-20 rounded-full bg-[#0F5C4D] text-white flex items-center justify-center shadow-lg active:scale-95"
              aria-label={playing ? 'إيقاف الاستماع' : 'استمع'}
            >
              {playing ? <Pause className="w-8 h-8" /> : <Play className="w-8 h-8 translate-x-[-2px]" />}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void startRecording()}
              className="w-20 h-20 rounded-full bg-[#DC2626] text-white flex items-center justify-center shadow-lg active:scale-95"
              aria-label="ابدأ التسجيل"
            >
              <Mic className="w-9 h-9" />
            </button>
          )}
          <div className="font-mono text-lg tabular-nums" dir="ltr">
            {phase === 'recorded' && clip ? fmt(clip.duration) : fmt(elapsed)}
            <span className="text-xs text-[#94A3B8]"> / {fmt(MAX_VOICE_SECONDS)}</span>
          </div>
          {phase === 'recording' && (
            <div className="w-full h-1.5 rounded-full bg-[#F1F4F6] dark:bg-[#1E293B] overflow-hidden">
              <div className="h-full bg-[#DC2626]" style={{ width: `${progress * 100}%` }} />
            </div>
          )}
          <div className="text-[11px] text-[#64748B] dark:text-[#94A3B8] text-center">
            {phase === 'idle'
              ? 'اضغط المايك وتكلّم'
              : phase === 'recording'
              ? 'يسجّل… اضغط المربع للإيقاف'
              : 'اسمع التسجيل، أعده أو احفظه'}
          </div>
          {error && <div className="text-[11px] font-semibold text-[#DC2626] text-center">{error}</div>}
        </div>
        )}

        {askTitle && phase === 'idle' && !clip && (
          <button
            type="button"
            onClick={handleSave}
            disabled={!canSave}
            className="w-full h-12 rounded-xl bg-[#0F5C4D] text-white text-sm font-bold flex items-center justify-center gap-1.5 disabled:opacity-40"
          >
            <Check className="w-4 h-4" />
            <span>{saving ? '...' : allowVoice ? 'حفظ بدون صوت' : 'حفظ'}</span>
          </button>
        )}

        {phase === 'recorded' && (
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={redo}
              disabled={saving}
              className="h-12 rounded-xl border border-[#CBD5E1] dark:border-[#334155] text-sm font-bold flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <RotateCcw className="w-4 h-4" />
              <span>إعادة</span>
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={!canSave}
              className="h-12 rounded-xl bg-[#0F5C4D] text-white text-sm font-bold flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <Check className="w-4 h-4" />
              <span>{saving ? '...' : 'حفظ'}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
