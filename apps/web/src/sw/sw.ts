/// <reference lib="webworker" />
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';

declare const self: ServiceWorkerGlobalScope;
type Payload = { title: string; message: string; path: string; actions: { label: string; url: string }[] };

precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();
if (!import.meta.env.DEV) {
  registerRoute(new NavigationRoute(createHandlerBoundToURL('/index.html'), { denylist: [/^\/api\//, /^\/healthz/] }));
}
self.addEventListener('install', () => { void self.skipWaiting(); });
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  const n = e.data?.json() as Payload | undefined;
  if (!n) return;
  e.waitUntil(self.registration.showNotification(n.title, {
    body: n.message, icon: '/icon-192.png', data: n,
    actions: n.actions.map((a, i) => ({ action: String(i), title: a.label })),
  } as NotificationOptions));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const n = e.notification.data as Payload;
  e.waitUntil((async () => {
    const action = e.action === '' ? undefined : n.actions[Number(e.action)];
    if (action) {
      const res = await fetch(new URL(action.url).pathname, { method: 'POST' }).catch(() => null);
      if (res?.ok) return;
    }
    // Plain click, or the button failed: open the app so the task can be finished there
    const [open] = await self.clients.matchAll({ type: 'window' });
    if (open) {
      open.postMessage({ open: n.path });
      await open.focus();
    }
    else await self.clients.openWindow(n.path);
  })());
});
