import { sectionLabel } from '../data/notesLibraryV5';
import { toJpeg } from 'html-to-image';
import { jsPDF } from 'jspdf';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import { RESOLUTION_META } from '../data/sbcCatalog';
import { defectLocationLabel, defectLocations } from './defectLocations';
import { getReportFontCss, loadReportFonts } from './reportFonts';
import { BuiltReportDocument, sanitizeZipSegment } from './reportDocumentBuilder';
import { groupByItem } from './reportItems';

async function waitForImagesInContainer(container: HTMLElement): Promise<void> {
  if ('fonts' in document) {
    try {
      await document.fonts.ready;
    } catch {
      // ignore font loading timeout
    }
  }
  const imgs = Array.from(container.querySelectorAll('img'));
  await Promise.all(
    imgs.map(
      (img) =>
        new Promise<void>((resolve) => {
          if (img.complete && img.naturalWidth > 0) {
            resolve();
            return;
          }
          const done = () => resolve();
          img.addEventListener('load', done, { once: true });
          img.addEventListener('error', done, { once: true });
          setTimeout(done, 4000);
        })
    )
  );
  // Allow one animation frame for layout paint
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
}

/**
 * Generates a real multi-page A4 PDF (210mm x 297mm) directly from mounted [data-pdf-page="true"] nodes
 * with exact Arabic RTL shaping, fixed 2-defects-per-page layout, and zero browser print dialog.
 */
export async function exportReportPagesToPdf(
  containerEl: HTMLElement,
  fileName: string,
  onProgress?: (currentPage: number, totalPages: number) => void
): Promise<void> {
  const [fontEmbedCSS] = await Promise.all([getReportFontCss(), loadReportFonts()]);
  await waitForImagesInContainer(containerEl);

  const pageNodes = Array.from(containerEl.querySelectorAll<HTMLElement>('[data-pdf-page="true"]'));
  if (pageNodes.length === 0) {
    throw new Error('لم يتم العثور على صفحات التقرير لتصديرها');
  }

  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const total = pageNodes.length;
  const isSafari = /^((?!chrome|android|crios|fxios).)*safari/i.test(navigator.userAgent) || /iP(hone|ad|od)/.test(navigator.userAgent);
  for (let i = 0; i < total; i += 1) {
    if (onProgress) onProgress(i + 1, total);
    const node = pageNodes[i];

    // Temporarily ensure crisp rendering without scale transforms or drop shadows
    const options = {
      width: 794,
      height: 1123,
      pixelRatio: 2,
      quality: 0.9,
      backgroundColor: '#FFFFFF',
      cacheBust: false,
      fontEmbedCSS,
      style: {
        transform: 'none',
        boxShadow: 'none',
        margin: '0',
      },
    };
    // Safari draws the first copy before its fonts and photos are ready; the second one is complete
    if (isSafari) await toJpeg(node, options);
    const imgData = await toJpeg(node, options);

    if (i > 0) {
      pdf.addPage('a4', 'portrait');
    }
    pdf.addImage(imgData, 'JPEG', 0, 0, 210, 297, undefined, 'FAST');
  }

  const safeName = fileName.endsWith('.pdf') ? fileName : `${fileName}.pdf`;
  pdf.save(safeName);
}

export function dataUrlToUint8Array(dataUrl: string): Uint8Array | null {
  const parts = dataUrl.split(',');
  if (parts.length < 2) return null;
  try {
    const binary = atob(parts[1]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

export async function ensureJpegDataUrl(dataUrl: string): Promise<string> {
  if (dataUrl.startsWith('data:image/jpeg') || dataUrl.startsWith('data:image/jpg')) {
    return dataUrl;
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth || img.width || 1;
        canvas.height = img.naturalHeight || img.height || 1;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0);
        resolve(canvas.toDataURL('image/jpeg', 0.92));
      } catch {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

/**
 * The report's ZIP, one folder per library item:
 * 1) `01 الأرضيات/3.1.jpg` (note number . photo number, markup baked in)
 * 2) `01 الأرضيات/الملاحظات.txt`: the item's notes, ready to copy
 * 3) `تقرير_الملاحظات.xlsx`: every note, in the same order
 */
export async function exportPlatformZipBundle(
  docModel: BuiltReportDocument,
  photoDataMap: Map<string, string>,
  onProgress?: (stage: string) => void
): Promise<void> {
  const zip = new JSZip();

  if (onProgress) onProgress('تنظيم الصور حسب البنود...');

  const excelRows: Record<string, string | number>[] = [];
  const groups = groupByItem(docModel.numberedDefects);

  for (const [index, { item: itemName, notes }] of groups.entries()) {
    const dir = `${String(index + 1).padStart(2, '0')} ${sanitizeZipSegment(itemName)}`;
    const texts: string[] = [];

    for (const item of notes) {
      const saved: string[] = [];
      const missing: string[] = [];
      for (let photoIdx = 0; photoIdx < item.allPhotos.length; photoIdx += 1) {
        const rawDataUrl = photoDataMap.get(item.allPhotos[photoIdx].id);
        const name = `${item.defectNumber}.${photoIdx + 1}`;
        const bytes = rawDataUrl ? dataUrlToUint8Array(await ensureJpegDataUrl(rawDataUrl)) : null;
        if (bytes) {
          zip.file(`${dir}/${name}.jpg`, bytes);
          saved.push(name);
        } else {
          missing.push(name);
        }
      }

      texts.push(
        [
          `${item.defectNumber}. ${item.defect.title}`,
          `المكان: ${defectLocationLabel(item.defect)}`,
          `نوع الإجراء: ${item.actionType}`,
          item.defect.description && `الوصف: ${item.defect.description.trim()}`,
          item.defect.recommendation && `التوصية: ${item.defect.recommendation.trim()}`,
          saved.length > 0 && `الصور: ${saved.join('، ')}`,
          missing.length > 0 && `صور تعذر تحميلها: ${missing.join('، ')}`,
        ]
          .filter(Boolean)
          .join('\r\n')
      );

      excelRows.push({
        'رقم الملاحظة': item.defectNumber,
        البند: itemName,
        الدور: [...new Set(defectLocations(item.defect).map((l) => l.floor))].join('، ') || item.floor,
        الفراغ: [...new Set(defectLocations(item.defect).map((l) => l.room))].join('، ') || item.room,
        القسم: sectionLabel(item.section),
        'نوع الإجراء': item.actionType,
        'نوع الملاحظة': item.findingType,
        العنوان: item.defect.title,
        'الوصف الفني': item.defect.description || '',
        'التوصية والمعالجة': item.defect.recommendation || '',
        المرجع: item.reference || '',
        'حالة المتابعة': RESOLUTION_META[item.defect.resolutionStatus]?.label || 'مفتوح',
        'عدد الصور': item.allPhotos.length,
        'ملفات الصور': saved.map((n) => `${dir}/${n}.jpg`).join(' | '),
      });
    }
    // The mark at the start lets older Windows editors read the Arabic
    zip.file(`${dir}/الملاحظات.txt`, `\uFEFF${texts.join('\r\n\r\n')}\r\n`);
  }

  if (onProgress) onProgress('تجهيز ملف Excel للملاحظات...');

  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };

  const wsDefects = XLSX.utils.json_to_sheet(
    excelRows.length > 0
      ? excelRows
      : [
          {
            'رقم الملاحظة': '',
            البند: '',
            الدور: '',
            الفراغ: '',
            القسم: '',
            'نوع الإجراء': '',
            'نوع الملاحظة': '',
            العنوان: 'لا توجد ملاحظات مسجلة',
            'الوصف الفني': '',
            'التوصية والمعالجة': '',
            المرجع: '',
            'حالة المتابعة': '',
            'عدد الصور': 0,
            'ملفات الصور': '',
          },
        ]
  );
  wsDefects['!cols'] = [
    { wch: 13 },
    { wch: 24 },
    { wch: 16 },
    { wch: 18 },
    { wch: 18 },
    { wch: 12 },
    { wch: 12 },
    { wch: 30 },
    { wch: 44 },
    { wch: 42 },
    { wch: 18 },
    { wch: 14 },
    { wch: 10 },
    { wch: 42 },
  ];
  XLSX.utils.book_append_sheet(wb, wsDefects, 'الملاحظات');

  const metaRows = [
    { الحقل: 'رمز التحقق', القيمة: docModel.meta.verifyCode || '—' },
    { الحقل: 'عنوان التقرير', القيمة: docModel.meta.title },
    { الحقل: 'نوع العقار', القيمة: docModel.meta.propertyType || '—' },
    { الحقل: 'المدينة', القيمة: docModel.meta.city || '—' },
    { الحقل: 'الحي', القيمة: docModel.meta.district || '—' },
    { الحقل: 'رقم الصك', القيمة: docModel.meta.deedNumber || '—' },
    { الحقل: 'المساحة (م²)', القيمة: docModel.meta.areaSqm ? String(docModel.meta.areaSqm) : '—' },
    { الحقل: 'عمر المبنى (سنوات)', القيمة: docModel.meta.buildingAgeYears ? String(docModel.meta.buildingAgeYears) : '—' },
    { الحقل: 'العميل', القيمة: docModel.meta.clientName || '—' },
    { الحقل: 'تاريخ الفحص', القيمة: docModel.meta.inspectionDate || '—' },
    { الحقل: 'المهندس الفاحص', القيمة: docModel.meta.engineerName },
    { الحقل: 'رقم العضوية الهندسية', القيمة: docModel.meta.engineerSceNumber },
    { الحقل: 'إجمالي الملاحظات', القيمة: String(docModel.counts.total) },
    { الحقل: 'طارئ', القيمة: String(docModel.counts.urgent) },
    { الحقل: 'لازم', القيمة: String(docModel.counts.required) },
    { الحقل: 'تكميلي', القيمة: String(docModel.counts.complementary) },
    { الحقل: 'فراغات فُحصت بدون ملاحظات', القيمة: String(docModel.counts.cleanRooms) },
  ];
  const wsMeta = XLSX.utils.json_to_sheet(metaRows);
  wsMeta['!cols'] = [{ wch: 26 }, { wch: 44 }];
  XLSX.utils.book_append_sheet(wb, wsMeta, 'بيانات التقرير');

  if (docModel.cleanRoomGroups.length > 0) {
    const cleanRows: Record<string, string>[] = [];
    for (const grp of docModel.cleanRoomGroups) {
      for (const rm of grp.rooms) {
        cleanRows.push({
          الدور: grp.floor,
          الفراغ: rm,
          الحالة: 'فُحص بدون ملاحظات ✓',
        });
      }
    }
    const wsClean = XLSX.utils.json_to_sheet(cleanRows);
    wsClean['!cols'] = [{ wch: 20 }, { wch: 24 }, { wch: 24 }];
    XLSX.utils.book_append_sheet(wb, wsClean, 'فراغات بدون ملاحظات');
  }

  const xlsxBuffer = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  zip.file('تقرير_الملاحظات.xlsx', xlsxBuffer);

  if (onProgress) onProgress('ضغط حزمة المنصة (ZIP)...');
  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  const codePart = sanitizeZipSegment(docModel.meta.verifyCode || docModel.meta.id, 'report');
  const draftPart = docModel.meta.verifyCode ? '' : 'مسودة_';
  const fileName = `حزمة_مدون_${draftPart}${codePart}.zip`;

  await deliverFiles([new File([blob], fileName, { type: 'application/zip' })]);
}

/** Saves files: the share sheet on phones (iOS PWA / app shell often ignore <a download> for blobs), a download elsewhere. */
export async function deliverFiles(files: File[]): Promise<void> {
  const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
  const isTouch = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
  if (isTouch && nav.share && nav.canShare && nav.canShare({ files })) {
    try {
      await nav.share({ files, title: files[0].name });
      return;
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
    }
  }

  for (const file of files) {
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = file.name;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    // Browsers drop downloads fired in the same instant
    if (files.length > 1) await new Promise((r) => setTimeout(r, 250));
  }
}
