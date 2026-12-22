import handler from 'vinext/server/fetch-handler';
import { EmailMessage } from 'cloudflare:email';
import { handleApi, type EdgeEnv } from './server/api';
import { refreshLiveData } from './server/live';
import { pruneMetrics } from './server/metrics';
// The opening sky is useful for every visitor, including reduced motion.
// It is the AVIF (57 KB against the 357 KB JPEG the stylesheet falls back
// to); the type lets a browser without AVIF skip the hint. The near cloud
// over it is the opening's largest paint, so it is hinted too rather than
// found late in the stylesheet. Aircraft assets are fetched by the scene
// once it decides to run.
const EARLY_HINTS = [
  '</images/cruise-sky.avif>; rel=preload; as=image; type=image/avif',
  '</images/cloud-sprite.avif>; rel=preload; as=image; type=image/avif',
].join(', ');
// Static assets take their headers from public/_headers; the document is
// rendered here, so its transport and embedding policy is set here.
const PAGE_HEADERS: [string, string][] = [
  // The framework marks a rendered page no-store, which also keeps it out
  // of the browser's back/forward cache: coming back from a project link
  // reloaded the page and restarted the tour. The page holds nothing
  // private, so it only needs to be checked again on a fresh visit.
  ['Cache-Control', 'private, no-cache'],
  ['Strict-Transport-Security', 'max-age=31536000; includeSubDomains'],
  ['X-Content-Type-Options', 'nosniff'],
  ['X-Frame-Options', 'DENY'],
  ['Referrer-Policy', 'strict-origin-when-cross-origin'],
  [
    'Permissions-Policy',
    'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  ],
  [
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob: https://challenges.cloudflare.com https://static.cloudflareinsights.com",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self' data:",
      "media-src 'self' blob:",
      "connect-src 'self' blob: data: https://challenges.cloudflare.com https://cloudflareinsights.com",
      'frame-src https://challenges.cloudflare.com',
      "worker-src 'self' blob:",
      "object-src 'none'",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      'upgrade-insecure-requests',
    ].join('; '),
  ],
];

interface Env extends EdgeEnv {
  CONTACT_EMAIL?: SendEmail;
}
function encodedBody(text: string) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return (btoa(binary).match(/.{1,76}/g) ?? []).join('\r\n');
}
const worker = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    try {
      const api = await handleApi(request, env, {
        sendEmail:
          env.CONTACT_EMAIL && env.CONTACT_TO
            ? async (replyTo, body) => {
                const from = 'tower@henokabraham.com';
                const to = env.CONTACT_TO!;
                const raw = [
                  `From: Personal Airspace <${from}>`,
                  `To: ${to}`,
                  `Reply-To: ${replyTo}`,
                  'Subject: Contact the tower | Henok Abraham',
                  `Date: ${new Date().toUTCString()}`,
                  `Message-ID: <${crypto.randomUUID()}@henokabraham.com>`,
                  'MIME-Version: 1.0',
                  'Content-Type: text/plain; charset=UTF-8',
                  'Content-Transfer-Encoding: base64',
                  '',
                  encodedBody(body),
                  '',
                ].join('\r\n');
                await env.CONTACT_EMAIL!.send(new EmailMessage(from, to, raw));
              }
            : undefined,
      });
      if (api) return api;
      const url = new URL(request.url);
      const queryKeys = [...url.searchParams.keys()];
      const isHtmlNav =
        (request.method === 'GET' || request.method === 'HEAD') &&
        !request.headers.has('RSC') &&
        !request.headers.has('Next-Router-Prefetch') &&
        !request.headers.has('Next-Router-State-Tree') &&
        !request.headers.has('Cookie');
      const isEligible =
        isHtmlNav &&
        url.pathname === '/' &&
        (queryKeys.length === 0 ||
          (queryKeys.length === 1 && queryKeys[0] === 'project'));
      const edgeCache =
        isEligible && typeof caches !== 'undefined'
          ? (caches as CacheStorage & { default?: Cache }).default
          : undefined;
      let cacheKey: Request | undefined;
      if (edgeCache) {
        const cacheUrl = new URL(url.origin + url.pathname);
        const project = url.searchParams.get('project');
        if (project) cacheUrl.searchParams.set('project', project);
        cacheKey = new Request(cacheUrl.toString(), { method: 'GET' });
        const cached = await edgeCache.match(cacheKey);
        if (cached) {
          const hitHeaders = new Headers(cached.headers);
          for (const [name, value] of PAGE_HEADERS) hitHeaders.set(name, value);
          hitHeaders.set('X-Edge-Cache', 'HIT');
          return new Response(request.method === 'HEAD' ? null : cached.body, {
            status: cached.status,
            headers: hitHeaders,
          });
        }
      }
      const page = await handler.fetch(request, env, ctx);
      // HEAD must describe the same response GET would send, policy included.
      if (
        !['GET', 'HEAD'].includes(request.method) ||
        !page.headers.get('content-type')?.includes('text/html')
      )
        return page;
      const hinted = new Response(page.body, page);
      hinted.headers.append('Link', EARLY_HINTS);
      for (const [name, value] of PAGE_HEADERS) hinted.headers.set(name, value);
      if (
        edgeCache &&
        cacheKey &&
        page.status === 200 &&
        request.method === 'GET'
      ) {
        const toCache = hinted.clone();
        toCache.headers.set('Vary', 'Accept-Encoding');
        toCache.headers.set('Cache-Control', 'public, max-age=300');
        toCache.headers.delete('X-Edge-Cache');
        ctx.waitUntil(edgeCache.put(cacheKey, toCache));
        hinted.headers.set('X-Edge-Cache', 'MISS');
      }
      return hinted;
    } catch {
      console.error('edge_request_failed');
      return Response.json(
        { error: 'Temporarily unavailable' },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      );
    }
  },
  async scheduled(
    _controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext,
  ) {
    if (env.LIVE_DATA)
      ctx.waitUntil(refreshLiveData(env.LIVE_DATA, env.GITHUB_TOKEN));
    if (
      env.FLIGHT_STATS &&
      new Date(_controller.scheduledTime).getUTCMinutes() === 0
    )
      ctx.waitUntil(pruneMetrics(env.FLIGHT_STATS));
  },
};

export default worker;
