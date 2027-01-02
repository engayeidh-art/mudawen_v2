// «مدوّن» for iPhone: the same screens inside a native app (repo mudawen-ios). The app puts
// window.MUDAWEN_NATIVE in the page and answers the calls below; in a browser all of it is off.

interface NativeInfo {
  platform: 'ios';
  version: string;
  /** Bridge version: 2 = native camera, photo files, uploads and sign-in. */
  api?: number;
  /** Sign in with Apple works only in builds signed with an Apple developer account. */
  apple?: boolean;
}

interface ReplyHandler {
  postMessage: (message: Record<string, unknown>) => Promise<unknown>;
}

const w = (typeof window === 'undefined' ? undefined : window) as
  | (Window & { MUDAWEN_NATIVE?: NativeInfo; webkit?: { messageHandlers?: { native?: ReplyHandler } } })
  | undefined;

/** Inside the iPhone app (any version): no prices, no bank transfer, no «install» button. */
export const isIosApp = w?.MUDAWEN_NATIVE?.platform === 'ios';

/** The iPhone app sells nothing, so its messages say what is missing without «اشترك» or where to buy. */
export function withoutSelling(message: string): string {
  if (!isIosApp) return message;
  const kept = message.split(/(?<=[.؟])\s+/).filter((s) => !/اشترك|اشترِ|جدد الاشتراك|مع الاشتراك|شحن|الاشتراك والرصيد/.test(s));
  return kept.join(' ') || 'هذا غير متاح في حسابك حاليًا.';
}

export const hasNativeBridge = isIosApp && (w?.MUDAWEN_NATIVE?.api || 0) >= 2 && Boolean(w?.webkit?.messageHandlers?.native);
export const hasAppleSignIn = hasNativeBridge && w?.MUDAWEN_NATIVE?.apple === true;

async function call<T>(method: string, args: Record<string, unknown> = {}): Promise<T> {
  const handler = w?.webkit?.messageHandlers?.native;
  if (!handler) throw new Error('native_unavailable');
  return (await handler.postMessage({ method, ...args })) as T;
}

// ---- Camera: the live picture is drawn by the app BEHIND the page, so the page opens a hole for it ----

export interface NativeCameraInfo {
  torch: boolean;
  minZoom: number;
  maxZoom: number;
  /** iOS plays its own shutter sound and it can't be turned off on this phone. */
  systemSound: boolean;
}

export interface NativeCameraSession {
  info: NativeCameraInfo;
  stop: () => void;
}

/** Long side of a saved photo. */
const PHOTO_MAX_DIM = 2048;

const rectOf = (el: HTMLElement) => {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, width: r.width, height: r.height };
};

/** Makes everything behind `root` see-through or hidden; returns the undo. */
function openHole(root: HTMLElement): () => void {
  const marked: HTMLElement[] = [];
  const mark = (el: HTMLElement, value: string) => {
    el.setAttribute('data-native-cam', value);
    marked.push(el);
  };
  const z = (el: HTMLElement) => Number(getComputedStyle(el).zIndex) || 0;
  const rootZ = z(root);
  mark(root, 'clear');
  for (let el: HTMLElement = root; el.parentElement; el = el.parentElement) {
    for (const sib of Array.from(el.parentElement.children)) {
      if (sib !== el && sib instanceof HTMLElement && z(sib) <= rootZ) mark(sib, 'hidden');
    }
    mark(el.parentElement, 'clear');
  }
  return () => marked.forEach((el) => el.removeAttribute('data-native-cam'));
}

let cameraTurn = 0;

/** Starts the phone's camera in the place of `frame`. `root` is the full-screen camera screen around it. */
export async function startNativeCamera(
  root: HTMLElement,
  frame: HTMLElement,
  facing: 'environment' | 'user'
): Promise<NativeCameraSession> {
  const turn = ++cameraTurn;
  const info = await call<NativeCameraInfo>('camera.start', { facing, rect: rectOf(frame) });
  if (turn !== cameraTurn) throw new Error('camera_replaced');
  const closeHole = openHole(root);
  const place = () => void call('camera.place', { rect: rectOf(frame) }).catch(() => {});
  const ro = new ResizeObserver(place);
  ro.observe(frame);
  ro.observe(root);
  window.addEventListener('resize', place);
  place();
  let stopped = false;
  return {
    info,
    stop: () => {
      if (stopped) return;
      stopped = true;
      ro.disconnect();
      window.removeEventListener('resize', place);
      closeHole();
      // A newer start (other lens) already owns the camera
      if (turn === cameraTurn) void call('camera.stop').catch(() => {});
    },
  };
}

/** Gives up a start that hasn't answered yet. */
export function cancelNativeCamera(): void {
  cameraTurn += 1;
  void call('camera.stop').catch(() => {});
}

/** A full photo, cropped to what the frame shows. */
export async function shootNativePhoto(): Promise<string> {
  const res = await call<{ dataUrl: string }>('camera.shoot', { maxDim: PHOTO_MAX_DIM, quality: 0.82 });
  if (!res?.dataUrl?.startsWith('data:image/')) throw new Error('no_photo');
  return res.dataUrl;
}

export const setNativeZoom = (zoom: number) => call<void>('camera.zoom', { zoom });
export const setNativeTorch = (on: boolean) => call<void>('camera.torch', { on });

// ---- Photos: a file inside the app until the server has it, uploaded even while the phone is locked ----

export interface NativeMediaMeta {
  id: string;
  workspaceId: string;
  reportId: string;
  fileName: string;
  storagePath: string;
  createdAt: number;
  defectId?: string;
  slot?: 'before' | 'after' | 'gallery';
}

const uploadUrl = (m: { id: string; workspaceId: string; reportId: string; fileName: string }) =>
  `${window.location.origin}/m/${encodeURIComponent(m.workspaceId)}/${encodeURIComponent(m.reportId)}/${encodeURIComponent(m.id)}?name=${encodeURIComponent(m.fileName.slice(0, 160))}`;

/** Writes the file. With a token the upload starts at once, or as soon as there is a network. */
export const saveNativeMedia = (meta: NativeMediaMeta, dataUrl: string, token: string | null) =>
  call<void>('media.save', { meta, dataUrl, url: uploadUrl(meta), token });

/** Waits for the upload of a saved file. 'missing' = the app has no such file, send it from the page. */
export const uploadNativeMedia = (id: string, token: string) =>
  call<{ state: 'done' | 'missing' }>('media.upload', { id, token });

export const updateNativeMedia = (id: string, patch: { defectId: string; slot: string }) =>
  call<void>('media.update', { id, patch });

export const listNativeMedia = () => call<NativeMediaMeta[]>('media.list');
export const readNativeMedia = async (id: string): Promise<string | null> =>
  (await call<{ dataUrl: string | null }>('media.read', { id })).dataUrl;
/** The server has them and the note points at them (or the report was deleted): the files can go. */
export const removeNativeMedia = (match: { ids?: string[]; reportId?: string; all?: true }) => call<void>('media.remove', match);

export function onNativeMediaUploaded(fn: () => void): () => void {
  window.addEventListener('mudawen-native-uploaded', fn);
  return () => window.removeEventListener('mudawen-native-uploaded', fn);
}

// ---- Sign-in: Google in the system's own browser sheet (it refuses pages inside apps), Apple natively ----

export interface NativeCredential {
  idToken: string;
  accessToken?: string;
  rawNonce?: string;
  /** Apple only: lets the account deletion cancel the app's access to the Apple ID. */
  authorizationCode?: string;
}

/** Null when the engineer closed the sheet. */
export const nativeSignIn = (provider: 'google' | 'apple') =>
  call<NativeCredential | null>('auth.signIn', { provider, page: `${window.location.origin}/app-login` });
