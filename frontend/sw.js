'use strict';

self.addEventListener('activate',event=>{
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch',event=>{
  const request = event.request;
  const url = new URL(request.url);
  if (request.mode !== 'navigate' || request.method !== 'GET' || url.origin !== self.location.origin || !['/','/staff'].includes(url.pathname)) return;
  event.respondWith(fetch(request).catch(()=>new Response(
    '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Medistra Therapeutics is offline</title>' +
    '<body style="font:1rem system-ui;background:#faf9f7;color:#242321;padding:24px"><h1>Medistra Therapeutics is offline</h1><p>Reconnect to the internet to access your workspace.</p><a href="">Try again</a></body></html>',
    {status:503,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}}
  )));
});
