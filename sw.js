// Service Worker: מקבל קבלות ששותפו מאפליקציות אחרות (וואטסאפ, ג'ימייל, גלריה)
// ושומר אותן זמנית עד שהאפליקציה נפתחת ומעבדת אותן.
const SHARE_CACHE = 'shared-receipts';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method === 'POST' && url.pathname.endsWith('/share-target')) {
    event.respondWith((async () => {
      try {
        const form = await event.request.formData();
        const files = form.getAll('receipts').filter(f => f && typeof f !== 'string');
        const cache = await caches.open(SHARE_CACHE);
        let i = 0;
        for (const f of files) {
          await cache.put(`./shared/${Date.now()}-${i++}`, new Response(f, {
            headers: { 'content-type': f.type || 'application/octet-stream', 'x-name': encodeURIComponent(f.name || 'receipt') }
          }));
        }
      } catch (e) { /* נמשיך לאפליקציה גם אם משהו נכשל */ }
      return Response.redirect('./?shared=1', 303);
    })());
  }
  // כל שאר הבקשות עוברות כרגיל לרשת
});
