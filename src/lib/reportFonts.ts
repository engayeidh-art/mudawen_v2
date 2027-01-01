import f0 from '../assets/fonts/ibm-plex-sans-arabic-arabic-400.woff2?url';
import f1 from '../assets/fonts/ibm-plex-sans-arabic-latin-400.woff2?url';
import f2 from '../assets/fonts/ibm-plex-sans-arabic-arabic-500.woff2?url';
import f3 from '../assets/fonts/ibm-plex-sans-arabic-latin-500.woff2?url';
import f4 from '../assets/fonts/ibm-plex-sans-arabic-arabic-600.woff2?url';
import f5 from '../assets/fonts/ibm-plex-sans-arabic-latin-600.woff2?url';
import f6 from '../assets/fonts/ibm-plex-sans-arabic-arabic-700.woff2?url';
import f7 from '../assets/fonts/ibm-plex-sans-arabic-latin-700.woff2?url';
import f8 from '../assets/fonts/readex-pro-arabic-500.woff2?url';
import f9 from '../assets/fonts/readex-pro-latin-500.woff2?url';
import f10 from '../assets/fonts/readex-pro-arabic-600.woff2?url';
import f11 from '../assets/fonts/readex-pro-latin-600.woff2?url';
import f12 from '../assets/fonts/readex-pro-arabic-700.woff2?url';
import f13 from '../assets/fonts/readex-pro-latin-700.woff2?url';
import f14 from '../assets/fonts/ibm-plex-mono-latin-400.woff2?url';
import f15 from '../assets/fonts/ibm-plex-mono-latin-500.woff2?url';
import f16 from '../assets/fonts/ibm-plex-mono-latin-600.woff2?url';

// The PDF is drawn from an isolated copy of each page. That copy can't see the page's fonts, so they are
// embedded in it; without them the text falls back to a wider font and wraps over the lines below.
const ARABIC =
  'U+0600-06FF, U+0750-077F, U+0870-088E, U+0890-0891, U+0897-08E1, U+08E3-08FF, U+200C-200E, U+2010-2011, U+204F, U+2E41, U+FB50-FDFF, U+FE70-FE74, U+FE76-FEFC';
const LATIN =
  'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD';

const FACES: [family: string, weight: number, range: string, url: string][] = [
  ['IBM Plex Sans Arabic', 400, ARABIC, f0],
  ['IBM Plex Sans Arabic', 400, LATIN, f1],
  ['IBM Plex Sans Arabic', 500, ARABIC, f2],
  ['IBM Plex Sans Arabic', 500, LATIN, f3],
  ['IBM Plex Sans Arabic', 600, ARABIC, f4],
  ['IBM Plex Sans Arabic', 600, LATIN, f5],
  ['IBM Plex Sans Arabic', 700, ARABIC, f6],
  ['IBM Plex Sans Arabic', 700, LATIN, f7],
  ['Readex Pro', 500, ARABIC, f8],
  ['Readex Pro', 500, LATIN, f9],
  ['Readex Pro', 600, ARABIC, f10],
  ['Readex Pro', 600, LATIN, f11],
  ['Readex Pro', 700, ARABIC, f12],
  ['Readex Pro', 700, LATIN, f13],
  ['IBM Plex Mono', 400, LATIN, f14],
  ['IBM Plex Mono', 500, LATIN, f15],
  ['IBM Plex Mono', 600, LATIN, f16],
];

let cached: Promise<string> | null = null;

async function toDataUrl(url: string): Promise<string> {
  if (url.startsWith('data:')) return url;
  const res = await fetch(url);
  if (!res.ok) throw new Error('تعذر تحميل خط التقرير، تأكد من الاتصال وحاول مرة أخرى');
  const blob = await res.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** The report's fonts as CSS with the files inside it. */
export function getReportFontCss(): Promise<string> {
  if (!cached) {
    cached = Promise.all(
      FACES.map(
        async ([family, weight, range, url]) =>
          `@font-face{font-family:'${family}';font-style:normal;font-weight:${weight};src:url(${await toDataUrl(url)}) format('woff2');unicode-range:${range};}`
      )
    ).then((parts) => parts.join('\n'));
    cached.catch(() => {
      cached = null;
    });
  }
  return cached;
}

/** Loads every weight in the page too, so the layout is measured with the right font. */
export async function loadReportFonts(): Promise<void> {
  if (!('fonts' in document)) return;
  const wanted = FACES.map(([family, weight, range]) =>
    document.fonts.load(`${weight} 12px "${family}"`, range === ARABIC ? 'مدوّن' : 'SBC 401')
  );
  await Promise.allSettled(wanted);
}
