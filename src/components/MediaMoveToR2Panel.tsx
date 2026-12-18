import React, { useRef, useState } from 'react';
import { CloudUpload, Square } from 'lucide-react';
import { MediaMoveProgress, moveFirestoreMediaToR2 } from '../lib/mediaMigration';

/** Admin tool: moves the photos still kept inside Firestore to R2 (one-time, can be resumed). */
export const MediaMoveToR2Panel: React.FC = () => {
  const [progress, setProgress] = useState<MediaMoveProgress | null>(null);
  const [running, setRunning] = useState(false);
  const [deleteAfter, setDeleteAfter] = useState(true);
  const stopRef = useRef(false);

  const start = async () => {
    const ok = window.confirm(
      deleteAfter
        ? 'تنتقل كل صورة إلى التخزين الجديد، وبعد ما يتأكد وصولها بنفس الحجم تنحذف نسختها من قاعدة البيانات. نبدأ؟'
        : 'تنتقل كل صورة إلى التخزين الجديد وتبقى نسختها في قاعدة البيانات. نبدأ؟'
    );
    if (!ok) return;
    stopRef.current = false;
    setRunning(true);
    try {
      await moveFirestoreMediaToR2({
        deleteFromFirestore: deleteAfter,
        onProgress: setProgress,
        shouldStop: () => stopRef.current,
      });
    } finally {
      setRunning(false);
    }
  };

  const p = progress;
  return (
    <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-4" dir="rtl">
      <div className="text-sm font-display font-semibold text-[#0F172A]">نقل الصور القديمة إلى التخزين الجديد</div>
      <p className="text-xs text-[#475569] leading-6">
        الصور الجديدة تنحفظ في تخزين Cloudflare مباشرة. هذي الأداة تنقل الصور اللي لسه داخل قاعدة البيانات، صورة صورة،
        وتقدر توقفها وتكمّلها بعدين من نفس المكان. شغّلها من كمبيوتر على إنترنت ثابت، وخل الصفحة مفتوحة لين تخلص.
      </p>
      <label className="flex items-center gap-2 text-xs text-[#0F172A]">
        <input
          type="checkbox"
          checked={deleteAfter}
          disabled={running}
          onChange={(e) => setDeleteAfter(e.target.checked)}
        />
        احذف نسخة الصورة من قاعدة البيانات بعد ما يتأكد وصولها (يوفّر المساحة والقراءات)
      </label>
      <div className="flex gap-2">
        {!running ? (
          <button
            type="button"
            onClick={start}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium bg-[#0F172A] text-white"
          >
            <CloudUpload className="w-3.5 h-3.5" />
            ابدأ النقل
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              stopRef.current = true;
            }}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium border border-[#E2E8F0] text-[#0F172A]"
          >
            <Square className="w-3.5 h-3.5" />
            أوقف
          </button>
        )}
      </div>
      {p && (
        <div className="text-xs text-[#0F172A] space-y-1">
          <div>
            التقارير: {p.reportsDone} من {p.reportsTotal}
            {p.phase === 'public' ? ' (الحين نسخ روابط العملاء)' : ''}
          </div>
          <div>انتقلت: {p.moved} · كانت موجودة: {p.alreadyThere} · ما انتقلت: {p.failed}</div>
          <div className="text-[#64748B]">قراءات قاعدة البيانات تقريباً: {p.firestoreReads}</div>
          {p.message && <div className="font-medium">{p.message}</div>}
        </div>
      )}
    </div>
  );
};
