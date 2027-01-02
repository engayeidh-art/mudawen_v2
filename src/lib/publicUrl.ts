const LIVE_URL = 'https://mudawen.app/';

/** Address of an engineer's public page. Same rule: never the demo's own address. */
export function engineerPageUrl(slug: string): string {
  return new URL(`/e/${slug}`, publicUrl('')).href;
}

/** Address given to clients (links and QR). The demo hands out the live address, never its own. */
export function publicUrl(hash: string): string {
  const { hostname, origin, pathname } = window.location;
  return `${hostname.endsWith('.workers.dev') || hostname === 'demo.mudawen.app' ? LIVE_URL : `${origin}${pathname}`}#${hash}`;
}
