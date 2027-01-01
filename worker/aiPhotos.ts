// مدوّن — photos for the connected AI assistant: read from storage, made small enough for one answer.

import type { DefectItem, DefectPhoto } from '../src/types/mudawwin';

/** Claude takes about 150,000 characters in one answer. */
export const ANSWER_CHARS = 140000;
/** Widths to try, largest first, until the photo fits. */
const WIDTHS = { small: [640, 480], large: [1280, 1024, 800] };
export type PhotoDetail = keyof typeof WIDTHS;

export interface PhotoBytes {
  data: string; // base64
  mimeType: string;
}

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(s);
}

/** Original bytes: R2 first, then the copy older reports keep in the database. Null while it is still on the phone. */
async function original(env: any, note: DefectItem, photo: DefectPhoto): Promise<{ buf: ArrayBuffer; type: string } | null> {
  const from = [[note.workspaceId, note.reportId]];
  // A note copied from another report of the same account still points at that report's photo
  const m = /^workspaces\/([\w-]+)\/reports\/([\w-]+)\//.exec(photo.storagePath || '');
  if (m && m[1] === note.workspaceId && m[2] !== note.reportId) from.push([m[1], m[2]]);
  if (/^[A-Za-z0-9_-]{1,128}$/.test(photo.id || '')) {
    for (const [ws, rep] of from) {
      const obj = await env.MEDIA?.get(`ws/${ws}/rep/${rep}/${photo.id}`);
      if (obj) return { buf: await obj.arrayBuffer(), type: obj.httpMetadata?.contentType || 'image/webp' };
      const row = await env.DB.prepare('SELECT data FROM docs WHERE path = ?')
        .bind(`workspaces/${ws}/reports/${rep}/media/${photo.id}`)
        .first();
      const url = row ? JSON.parse(row.data).dataUrl : '';
      const d = /^data:(image\/[\w+.-]+);base64,(.+)$/s.exec(url || '');
      if (d) return { buf: Uint8Array.from(atob(d[2]), (c) => c.charCodeAt(0)).buffer as ArrayBuffer, type: d[1] };
    }
  }
  return null;
}

export async function loadPhoto(env: any, note: DefectItem, photo: DefectPhoto, detail: PhotoDetail): Promise<PhotoBytes | null> {
  const src = await original(env, note, photo);
  if (!src) return null;
  if (env.IMAGES) {
    let last: PhotoBytes | null = null;
    try {
      for (const width of WIDTHS[detail]) {
        const out = await env.IMAGES.input(new Blob([src.buf]).stream())
          .transform({ width, height: width, fit: 'scale-down' })
          .output({ format: 'image/jpeg', quality: detail === 'large' ? 65 : 60 });
        last = { data: toBase64(await out.response().arrayBuffer()), mimeType: 'image/jpeg' };
        if (last.data.length <= ANSWER_CHARS) return last;
      }
    } catch (err) {
      // Over the month's free conversions, or a format it can't read: the original is still there
      console.warn('Photo was not made smaller:', String(err));
    }
    if (last) return last;
  }
  return { data: toBase64(src.buf), mimeType: src.type };
}
