/**
 * «صفحة المهندس»: the public page at /e/<name>, written as plain HTML without scripts.
 * The server answers with it (worker/engineerPage.js) and the settings screen shows the same thing as a preview,
 * so what the engineer sees before publishing is what people open.
 */

export interface EngineerPageShow {
  /** Membership number of the Saudi Council of Engineers. */
  sce: boolean;
  /** How many reports were issued. */
  count: boolean;
  whatsapp: boolean;
  /** A link to the page inside the client's report. */
  inReports: boolean;
}

/** One finding of the sample report. Only these fields: no place, client, deed or report code. */
export interface SampleItem {
  defectId: string;
  title: string;
  section: string;
  actionType: string;
  description: string;
  recommendation: string;
  photoId: string;
}

export interface SampleReport {
  reportId: string;
  propertyType: string;
  city: string;
  total: number;
  items: SampleItem[];
}

/** What the engineer writes and chooses. */
export interface EngineerPage {
  slug: string;
  published: boolean;
  imageKind: 'photo' | 'logo';
  imageDataUrl: string;
  bio: string;
  city: string;
  services: string[];
  whatsapp: string;
  show: EngineerPageShow;
  sample: SampleReport | null;
}

/** What comes from the account itself and can't be typed on the page. */
export interface EngineerPageOwner {
  fullName: string;
  specialty: string;
  companyName: string;
  sceNumber: string;
  issuedCount: number;
}

export const PAGE_LIMITS = { bio: 600, city: 80, services: 8, service: 70, sample: 6 };
export const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,28})[a-z0-9]$/;

/** 05xxxxxxxx and +966… both become what wa.me takes. Empty when it isn't a number. */
export function whatsappDigits(value: string): string {
  let d = String(value || '')
    .replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660))
    .replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (/^05\d{8}$/.test(d)) d = `966${d.slice(1)}`;
  else if (/^5\d{8}$/.test(d)) d = `966${d}`;
  return /^[1-9]\d{9,14}$/.test(d) ? d : '';
}

const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
const lines = (v: string) => esc(v).replace(/\r?\n/g, '<br>');

const ACTION_COLOR: Record<string, string> = { طارئ: '#DC2626', لازم: '#C2410C', تكميلي: '#475569' };

const face = (family: string, file: string, weight: number, range: string) =>
  `@font-face{font-family:'${family}';font-weight:${weight};font-display:swap;src:url('/src/assets/fonts/${file}-${weight}.woff2') format('woff2');unicode-range:${range}}`;
const AR = 'U+0600-06FF,U+0750-077F,U+200C-200E,U+FB50-FDFF,U+FE70-FEFC';
const LA = 'U+0000-00FF,U+2000-206F';
const FONTS = [400, 600]
  .flatMap((w) => [face('Plex', 'ibm-plex-sans-arabic-arabic', w, AR), face('Plex', 'ibm-plex-sans-arabic-latin', w, LA)])
  .concat([face('Readex', 'readex-pro-arabic', 700, AR), face('Readex', 'readex-pro-latin', 700, LA)])
  .join('');

const CSS = `${FONTS}
*{box-sizing:border-box}
body{margin:0;background:#F8F9FA;color:#0F172A;font:400 16px/1.8 Plex,system-ui,sans-serif;-webkit-text-size-adjust:100%}
main{max-width:720px;margin:0 auto;padding:40px 20px 32px}
h1,h2{font-family:Readex,Plex,sans-serif;font-weight:700;margin:0;text-wrap:balance;overflow-wrap:anywhere}
h1{font-size:28px;line-height:1.4;margin-bottom:4px}
h2{font-size:19px;line-height:1.5;margin-bottom:12px}
h3{font-size:16px;line-height:1.6;font-weight:600;margin:2px 0 0}
p{margin:0;overflow-wrap:anywhere}
.who{display:flex;align-items:center;gap:20px}
.face{width:104px;height:104px;flex:none;border-radius:50%;object-fit:cover;background:#E2E8F0}
.logo{border-radius:16px;object-fit:contain;background:#fff;border:1px solid #E2E8F0;padding:8px}
.sub{color:#475569}
.facts{display:flex;flex-wrap:wrap;gap:12px 40px;margin:28px 0 0;padding:18px 0;border-block:1px solid #E2E8F0}
.facts div{min-width:0}
dt{font-size:13px;color:#64748B}
dd{margin:0;font-weight:600;font-size:18px;font-variant-numeric:tabular-nums}
.wa{display:flex;align-items:center;justify-content:center;gap:10px;margin-top:24px;min-height:52px;padding:10px 24px;border-radius:14px;background:#0F5C4D;color:#fff;font-weight:600;text-decoration:none}
.wa:hover{background:#0B463B}
a:focus-visible{outline:3px solid #0F5C4D;outline-offset:3px}
section{margin-top:36px}
ul{list-style:none;margin:0;padding:0;display:grid;gap:8px 24px;grid-template-columns:repeat(auto-fit,minmax(240px,1fr))}
li{display:flex;gap:10px;overflow-wrap:anywhere;min-width:0}
li:before{content:'';flex:none;width:7px;height:7px;margin-top:11px;border-radius:50%;background:#0F5C4D}
.note{font-size:14px;color:#64748B;margin-bottom:16px}
article{display:flex;gap:18px;padding:18px;margin-top:12px;background:#fff;border:1px solid #E2E8F0;border-radius:16px}
article img{width:168px;height:210px;flex:none;border-radius:10px;object-fit:cover;background:#F1F3F5}
article>div{min-width:0}
.tag{font-size:13px;color:#475569}
.tag b{font-weight:600}
.txt{font-size:15px;color:#334155;margin-top:6px}
.fix{font-size:14px;color:#334155;margin-top:10px;padding:10px 12px;border-radius:10px;background:#F1F4F6}
footer{max-width:720px;margin:0 auto;padding:20px;border-top:1px solid #E2E8F0;font-size:14px;color:#64748B}
footer a{color:#0F5C4D;font-weight:600}
.gone{text-align:center;padding-top:18vh}
@media(max-width:560px){main{padding-top:28px}.who{gap:16px}.face{width:84px;height:84px}h1{font-size:23px}article{flex-direction:column}article img{width:100%;height:auto;aspect-ratio:4/3}}`;

const WA_ICON =
  '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/></svg>';

function shell(title: string, head: string, body: string): string {
  return `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#0F5C4D"><title>${esc(title)}</title>${head}<link rel="icon" href="/icon.svg"><style>${CSS}</style></head><body>${body}<footer>صفحة مهندس على <a href="/" target="_blank" rel="noopener">مدوّن</a></footer></body></html>`;
}

export interface PageUrls {
  /** Address of the page itself; empty in the preview. */
  page: string;
  /** Picture or logo, '' without one. */
  image: string;
  photo: (item: SampleItem) => string;
}

export function renderEngineerPage(page: EngineerPage, owner: EngineerPageOwner, urls: PageUrls): string {
  const name = `م. ${owner.fullName}`;
  const sub = [owner.specialty, page.city].filter(Boolean).join('، ');
  const wa = page.show.whatsapp ? whatsappDigits(page.whatsapp) : '';
  const facts = [
    page.show.sce && owner.sceNumber ? ['عضوية الهيئة السعودية للمهندسين', owner.sceNumber] : null,
    page.show.count && owner.issuedCount > 0 ? ['تقارير صادرة عبر مدوّن', String(owner.issuedCount)] : null,
  ].filter((f): f is string[] => Boolean(f));
  const about = (page.bio || `فحص المباني السكنية${page.city ? ` في ${page.city}` : ''}`).replace(/\s+/g, ' ').slice(0, 160);
  const title = [name, owner.specialty].filter(Boolean).join(' | ');

  const head =
    `<meta name="description" content="${esc(about)}">` +
    `<meta property="og:type" content="profile"><meta property="og:locale" content="ar_SA"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(about)}">` +
    (urls.page ? `<link rel="canonical" href="${esc(urls.page)}"><meta property="og:url" content="${esc(urls.page)}">` : '') +
    (urls.page && urls.image ? `<meta property="og:image" content="${esc(new URL(urls.image, urls.page).href)}">` : '');

  const s = page.sample;
  const sample =
    s && s.items.length
      ? `<section><h2>نموذج من تقاريري</h2><p class="note">${esc(
          `من تقرير فحص ${[s.propertyType || 'مبنى سكني', s.city && `في ${s.city}`].filter(Boolean).join(' ')}، بدون بيانات العميل. عدد ملاحظات التقرير: ${s.total}.`
        )}</p>${s.items
          .map((it) => {
            const src = it.photoId ? urls.photo(it) : '';
            return `<article>${src ? `<img src="${esc(src)}" alt="${esc(it.title)}" loading="lazy">` : ''}<div><p class="tag"><b style="color:${ACTION_COLOR[it.actionType] || '#475569'}">${esc(it.actionType)}</b>${it.section ? ` · ${esc(it.section)}` : ''}</p><h3>${esc(it.title)}</h3>${it.description ? `<p class="txt">${lines(it.description)}</p>` : ''}${it.recommendation ? `<p class="fix"><b>التوصية:</b> ${lines(it.recommendation)}</p>` : ''}</div></article>`;
          })
          .join('')}</section>`
      : '';

  return shell(
    title,
    head,
    `<main><header class="who">${urls.image ? `<img class="face${page.imageKind === 'logo' ? ' logo' : ''}" src="${esc(urls.image)}" alt="">` : ''}<div><h1>${esc(name)}</h1>${sub ? `<p class="sub">${esc(sub)}</p>` : ''}${owner.companyName ? `<p class="sub">${esc(owner.companyName)}</p>` : ''}</div></header>` +
      (wa
        ? `<a class="wa" target="_blank" rel="noopener" href="https://wa.me/${wa}?text=${encodeURIComponent('السلام عليكم، اطلعت على صفحتك في مدوّن وأرغب في فحص مبنى.')}">${WA_ICON}<span>تواصل عبر واتساب</span></a>`
        : '') +
      (facts.length ? `<dl class="facts">${facts.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : '') +
      (page.bio ? `<section><h2>نبذة</h2><p>${lines(page.bio)}</p></section>` : '') +
      (page.services.length ? `<section><h2>الخدمات</h2><ul>${page.services.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></section>` : '') +
      `${sample}</main>`
  );
}

/** One answer for a name nobody has, a hidden page and an ended subscription. */
export function renderMissingPage(): string {
  return shell(
    'الصفحة غير متاحة | مدوّن',
    '<meta name="robots" content="noindex">',
    '<main class="gone"><h1>هذه الصفحة غير متاحة</h1><p class="sub">تأكد من الرابط، أو تواصل مع المهندس مباشرة.</p></main>'
  );
}
