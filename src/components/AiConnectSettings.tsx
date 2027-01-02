import React, { useCallback, useEffect, useState } from 'react';
import { Bot, Copy, RotateCcw, Unplug } from 'lucide-react';
import { AiChange, AiConnection, aiErrorText, disconnectAi, isAiNotEnabled, loadAiConnections, undoAiChange } from '../lib/aiConnect';
import { useProOpen } from '../lib/subscription';
import { ProLock } from './ProLock';

const SMALL = 'shrink-0 inline-flex items-center gap-1.5 h-9 px-3 rounded-xl border border-[#CBD5E1] text-xs font-medium text-[#0F172A] hover:bg-[#F8F9FA] disabled:opacity-50';
const when = (ms: number) => new Date(ms).toLocaleString('ar-SA-u-nu-latn-ca-gregory', { dateStyle: 'medium', timeStyle: 'short' });

const STEPS = [
  { name: 'Claude', text: 'الإعدادات، ثم الموصلات (Connectors)، ثم إضافة موصل مخصص (Add custom connector)، والصق الرابط.' },
  { name: 'ChatGPT', text: 'من الإعدادات فعّل وضع المطوّر (Developer mode)، ثم أنشئ تطبيقًا جديدًا والصق الرابط.' },
];

/** The engineer connects his own AI assistant, sees what it changed, takes a change back, or ends the connection. */
export const AiConnectSettings: React.FC<{ onToast: (msg: string) => void; onOpenBilling?: () => void }> = ({ onToast, onOpenBilling }) => {
  const proOpen = useProOpen();
  const [url, setUrl] = useState('');
  const [connections, setConnections] = useState<AiConnection[]>([]);
  const [changes, setChanges] = useState<AiChange[]>([]);
  const [error, setError] = useState('');
  const [hidden, setHidden] = useState(false);
  const [busy, setBusy] = useState('');
  const [asking, setAsking] = useState(''); // the connection waiting for «تأكيد»

  const load = useCallback(async () => {
    try {
      const r = await loadAiConnections();
      setUrl(r.url);
      setConnections(r.connections);
      setChanges(r.changes);
      setError('');
    } catch (e) {
      if (isAiNotEnabled(e)) setHidden(true);
      else setError(aiErrorText(e));
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const run = async (id: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(id);
    try {
      await fn();
      onToast(ok);
      await load();
    } catch (e) {
      onToast(aiErrorText(e));
    } finally {
      setBusy('');
      setAsking('');
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      onToast('تم نسخ الرابط');
    } catch {
      onToast('تعذر النسخ. حدد الرابط وانسخه يدويًا.');
    }
  };

  if (hidden) return null;
  return (
    <section className="bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-5">
      <div className="flex items-center gap-2 pb-4 border-b border-[#E2E8F0]">
        <Bot className="w-4 h-4 text-[#0F5C4D] shrink-0" />
        <div>
          <h2 className="text-base font-display font-bold text-[#0F172A]">ربط الذكاء الاصطناعي</h2>
          <p className="text-xs text-[#64748B]">
            يقرأ مساعدك فحوصاتك وصورها ويجهّز المسودات. الاعتماد والإصدار لك وحدك.
          </p>
        </div>
      </div>

      {error && (
        <div className="flex items-center justify-between gap-3 text-xs text-[#B91C1C]">
          <span>{error}</span>
          <button type="button" onClick={load} className={SMALL}>إعادة المحاولة</button>
        </div>
      )}

      {url && (
        <>
          {!proOpen ? <ProLock text="ربط الذكاء الاصطناعي في باقة «محترف»." onOpenBilling={onOpenBilling} /> : <div className="space-y-3">
            <div className="flex items-center gap-2">
              <code dir="ltr" className="flex-1 min-w-0 truncate select-all px-3.5 h-9 leading-9 rounded-xl bg-[#F1F4F6] text-xs text-[#0F172A]">
                {url}
              </code>
              <button type="button" onClick={copy} className={SMALL}>
                <Copy className="w-3.5 h-3.5" />
                نسخ الرابط
              </button>
            </div>
            <dl className="space-y-1.5 text-xs leading-relaxed text-[#475569]">
              {STEPS.map((s) => (
                <div key={s.name}>
                  <dt className="inline font-semibold text-[#0F172A]">في {s.name}: </dt>
                  <dd className="inline">{s.text}</dd>
                </div>
              ))}
            </dl>
            <p className="text-xs text-[#475569]">
              بعد الربط اكتب له مثلاً: «جهّز تقرير فيلا النرجس للتدقيق».
            </p>
          </div>}

          {connections.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-sm font-semibold text-[#0F172A]">البرامج المرتبطة</h3>
              {connections.map((c) => (
                <div key={c.id} className="flex items-center justify-between gap-3 p-3.5 rounded-xl border border-[#E2E8F0]">
                  <div className="min-w-0">
                    <span className="block text-sm font-semibold text-[#0F172A] truncate">
                      <bdi>{c.name}</bdi>
                    </span>
                    <span className="text-xs text-[#64748B]">
                      {c.canWrite ? 'قراءة وتعديل المسودات' : 'قراءة فقط'} · آخر استخدام {when(c.lastUsedAt)}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={busy === c.id}
                    onClick={() => (asking === c.id ? run(c.id, () => disconnectAi(c.id), 'تم إلغاء الربط') : setAsking(c.id))}
                    className={`${SMALL} ${asking === c.id ? 'border-[#DC2626] text-[#DC2626]' : ''}`}
                  >
                    <Unplug className="w-3.5 h-3.5" />
                    {asking === c.id ? 'تأكيد الإلغاء' : 'إلغاء الربط'}
                  </button>
                </div>
              ))}
            </div>
          )}

          {changes.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-sm font-semibold text-[#0F172A]">آخر التعديلات</h3>
              <ul className="max-h-80 overflow-y-auto divide-y divide-[#E2E8F0] border border-[#E2E8F0] rounded-xl">
                {changes.map((c) => (
                  <li key={c.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                    <div className="min-w-0 text-xs">
                      <span className={`block font-medium ${c.undone ? 'line-through text-[#64748B]' : 'text-[#0F172A]'}`}>{c.summary}</span>
                      <span className="text-[#64748B]">
                        {c.reportTitle} · {when(c.at)}
                      </span>
                    </div>
                    {!c.undone && (
                      <button
                        type="button"
                        disabled={busy === c.id}
                        onClick={() => run(c.id, () => undoAiChange(c.id), 'تم التراجع عن التعديل')}
                        className={SMALL}
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        تراجع
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  );
};
