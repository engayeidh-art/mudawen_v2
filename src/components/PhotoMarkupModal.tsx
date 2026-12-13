import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Circle,
  MapPin,
  Redo2,
  Square,
  Trash2,
  Type,
  Undo2,
  X,
} from 'lucide-react';
import { AnnotationShapeType, DefectItem, PhotoAnnotation } from '../types/mudawwin';
import { resolvePhotoDisplayUrl } from '../lib/photoVault';

interface PhotoMarkupModalProps {
  defect: DefectItem;
  workspaceId: string;
  reportId: string;
  onSaveAnnotations: (annotations: PhotoAnnotation[]) => void;
  onClose: () => void;
}

const COLORS = [
  { hex: '#DC2626', label: 'طارئ' },
  { hex: '#D97706', label: 'لازم' },
  { hex: '#0F5C4D', label: 'تكميلي' },
  { hex: '#0F172A', label: 'داكن' },
];

export const PhotoMarkupModal: React.FC<PhotoMarkupModalProps> = ({
  defect,
  workspaceId,
  reportId,
  onSaveAnnotations,
  onClose,
}) => {
  const [tool, setTool] = useState<AnnotationShapeType>('arrow');
  const [color, setColor] = useState('#DC2626');
  const [strokeWidth, setStrokeWidth] = useState(3);
  const [annotations, setAnnotations] = useState<PhotoAnnotation[]>(defect.annotations || []);
  const [redoStack, setRedoStack] = useState<PhotoAnnotation[][]>([]);
  const [draftShape, setDraftShape] = useState<PhotoAnnotation | null>(null);
  const [pendingTextPt, setPendingTextPt] = useState<{ x: number; y: number } | null>(null);
  const [textInput, setTextInput] = useState('');
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(null);

  const stageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    resolvePhotoDisplayUrl(defect.photoUrl, defect.photoId, { workspaceId, reportId }).then(setResolvedUrl);
  }, [defect.photoUrl, defect.photoId, workspaceId, reportId]);

  const getNormalizedPoint = (e: React.PointerEvent): { x: number; y: number } => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return { x: 0.5, y: 0.5 };
    return {
      x: Math.max(0.01, Math.min(0.99, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0.01, Math.min(0.99, (e.clientY - rect.top) / rect.height)),
    };
  };

  const commitShape = (shape: PhotoAnnotation) => {
    setRedoStack([]);
    setAnnotations((prev) => [...prev, shape]);
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    const pt = getNormalizedPoint(e);

    if (tool === 'pin') {
      const nextNum = annotations.filter((a) => a.type === 'pin').length + 1;
      commitShape({
        id: `ann_${Date.now()}`,
        type: 'pin',
        x1: pt.x,
        y1: pt.y,
        x2: pt.x,
        y2: pt.y,
        color,
        strokeWidth,
        pinNumber: nextNum,
      });
      return;
    }

    if (tool === 'text') {
      setPendingTextPt(pt);
      setTextInput('');
      return;
    }

    e.currentTarget.setPointerCapture(e.pointerId);
    setDraftShape({
      id: `ann_${Date.now()}`,
      type: tool,
      x1: pt.x,
      y1: pt.y,
      x2: pt.x,
      y2: pt.y,
      color,
      strokeWidth,
    });
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!draftShape) return;
    const pt = getNormalizedPoint(e);
    setDraftShape({ ...draftShape, x2: pt.x, y2: pt.y });
  };

  const handlePointerUp = () => {
    if (!draftShape) return;
    const dist = Math.hypot(draftShape.x2 - draftShape.x1, draftShape.y2 - draftShape.y1);
    if (dist > 0.015) {
      commitShape(draftShape);
    }
    setDraftShape(null);
  };

  const handleConfirmText = () => {
    if (pendingTextPt && textInput.trim()) {
      commitShape({
        id: `ann_${Date.now()}`,
        type: 'text',
        x1: pendingTextPt.x,
        y1: pendingTextPt.y,
        x2: pendingTextPt.x,
        y2: pendingTextPt.y,
        color,
        strokeWidth,
        label: textInput.trim().slice(0, 60),
      });
    }
    setPendingTextPt(null);
    setTextInput('');
  };

  const handleUndo = () => {
    if (annotations.length === 0) return;
    setRedoStack((r) => [...r, annotations]);
    setAnnotations((prev) => prev.slice(0, -1));
  };

  const handleRedo = () => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((r) => r.slice(0, -1));
    setAnnotations(next);
  };

  const allShapes = draftShape ? [...annotations, draftShape] : annotations;

  return (
    <div className="fixed inset-0 z-50 bg-[#0F172A]/70 backdrop-blur-[3px] flex items-center justify-center p-4 md:p-6">
      <div className="bg-white border border-[#E2E8F0] rounded-2xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Top Toolbar */}
        <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <h3 className="text-sm font-display font-semibold text-[#0F172A]">
              استوديو التأشير على الصورة
            </h3>
            <span className="text-xs text-[#64748B] hidden sm:inline">· {defect.room}</span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onSaveAnnotations(annotations);
                onClose();
              }}
              className="px-4 py-2 rounded-xl bg-[#0F5C4D] text-white text-xs font-medium hover:bg-[#0B463B] transition-colors whitespace-nowrap"
            >
              حفظ التأشير
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl text-[#475569] hover:bg-[#F1F4F6]"
              aria-label="إغلاق"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Drawing Tools Bar */}
        <div className="px-5 py-2.5 border-b border-[#E2E8F0] bg-[#F8F9FA] flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-1.5">
              {(
                [
                  { id: 'arrow', icon: ArrowUpRight, label: 'سهم' },
                  { id: 'circle', icon: Circle, label: 'دائرة' },
                  { id: 'rect', icon: Square, label: 'مستطيل' },
                  { id: 'pin', icon: MapPin, label: 'دبوس مرقّم' },
                  { id: 'text', icon: Type, label: 'نص' },
                ] as const
              ).map((item) => {
                const Icon = item.icon;
                const active = tool === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTool(item.id)}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-[#0F172A] text-white'
                        : 'bg-white border border-[#E2E8F0] text-[#334155] hover:bg-[#F1F4F6]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-4">
              <div className="flex items-center gap-1.5">
                {COLORS.map((c) => (
                  <button
                    key={c.hex}
                    type="button"
                    onClick={() => setColor(c.hex)}
                    title={c.label}
                    className={`w-6 h-6 rounded-full border-2 transition-transform ${
                      color === c.hex ? 'border-[#0F172A] scale-110' : 'border-white'
                    }`}
                    style={{ backgroundColor: c.hex }}
                  />
                ))}
              </div>

              <div className="flex items-center gap-1 border-r border-[#E2E8F0] pr-3">
                {[2, 3, 5].map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => setStrokeWidth(w)}
                    className={`px-2 py-1 rounded text-[11px] font-mono ${
                      strokeWidth === w ? 'bg-[#0F172A] text-white' : 'text-[#475569] hover:bg-[#E2E8F0]'
                    }`}
                  >
                    {w}px
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1 border-r border-[#E2E8F0] pr-3">
                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={annotations.length === 0}
                  className="p-1.5 rounded-lg text-[#334155] hover:bg-[#E2E8F0] disabled:opacity-35"
                  title="تراجع"
                >
                  <Undo2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={handleRedo}
                  disabled={redoStack.length === 0}
                  className="p-1.5 rounded-lg text-[#334155] hover:bg-[#E2E8F0] disabled:opacity-35"
                  title="إعادة"
                >
                  <Redo2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (annotations.length > 0) {
                      setRedoStack((r) => [...r, annotations]);
                      setAnnotations([]);
                    }
                  }}
                  disabled={annotations.length === 0}
                  className="p-1.5 rounded-lg text-[#DC2626] hover:bg-[#FEF2F2] disabled:opacity-35"
                  title="مسح كل التأشيرات"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
        </div>

        {/* Main Interactive Viewport */}
        <div className="flex-1 overflow-auto p-6 bg-[#F1F4F6] flex flex-col items-center justify-center">
          <div className="w-full max-w-3xl">
              <div
                ref={stageRef}
                dir="ltr"
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                className="relative aspect-[4/3] w-full rounded-xl overflow-hidden border border-[#CBD5E1] bg-[#0F172A] cursor-crosshair select-none touch-none"
              >
                {resolvedUrl ? (
                  <img
                    src={resolvedUrl}
                    alt={defect.title}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover pointer-events-none"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-white/70 text-sm">
                    لا توجد صورة مرفقة لهذا العيب بعد
                  </div>
                )}

                <svg
                  viewBox="0 0 1000 1000"
                  preserveAspectRatio="none"
                  className="absolute inset-0 w-full h-full pointer-events-none"
                >
                  <defs>
                    {allShapes.map((ann) =>
                      ann.type === 'arrow' ? (
                        <marker
                          key={`em-${ann.id}`}
                          id={`edit-arrow-${ann.id}`}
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
                  {allShapes.map((ann) => {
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
                          markerEnd={`url(#edit-arrow-${ann.id})`}
                        />
                      );
                    }
                    if (ann.type === 'rect') {
                      return (
                        <rect
                          key={ann.id}
                          x={Math.min(x1, x2)}
                          y={Math.min(y1, y2)}
                          width={Math.abs(x2 - x1)}
                          height={Math.abs(y2 - y1)}
                          fill="none"
                          stroke={ann.color}
                          strokeWidth={sw}
                          rx="8"
                        />
                      );
                    }
                    if (ann.type === 'circle') {
                      return (
                        <ellipse
                          key={ann.id}
                          cx={(x1 + x2) / 2}
                          cy={(y1 + y2) / 2}
                          rx={Math.max(12, Math.abs(x2 - x1) / 2)}
                          ry={Math.max(12, Math.abs(y2 - y1) / 2)}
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

                {pendingTextPt && (
                  <div
                    dir="rtl"
                    className="absolute z-20 bg-white border border-[#CBD5E1] rounded-xl p-2 shadow-lg flex items-center gap-2"
                    style={{
                      left: `${Math.min(72, pendingTextPt.x * 100)}%`,
                      top: `${Math.min(82, pendingTextPt.y * 100)}%`,
                    }}
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    <input
                      autoFocus
                      type="text"
                      value={textInput}
                      onChange={(e) => setTextInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleConfirmText();
                        if (e.key === 'Escape') setPendingTextPt(null);
                      }}
                      placeholder="اكتب ملاحظة قصيرة..."
                      className="text-xs px-2.5 py-1.5 border border-[#CBD5E1] rounded-lg w-44 focus:outline-none focus:border-[#0F5C4D]"
                    />
                    <button
                      type="button"
                      onClick={handleConfirmText}
                      className="px-2.5 py-1.5 rounded-lg bg-[#0F5C4D] text-white text-xs font-medium"
                    >
                      إدراج
                    </button>
                  </div>
                )}
              </div>
              <p className="text-xs text-[#475569] text-center mt-3">
                اسحب فوق الصورة للرسم بدقة متجهة غير متلفة — تبقى التأشيرات قابلة للتعديل في أي وقت وتُطبع بوضوح كامل.
              </p>
            </div>
        </div>
      </div>
    </div>
  );
};
