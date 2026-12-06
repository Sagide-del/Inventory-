import {createHash,randomBytes,timingSafeEqual} from 'node:crypto';

export function googleAuth(env,request = fetch) {
  const clientId = env.STOCKFOLIO_GOOGLE_CLIENT_ID?.trim();
  const secret = env.STOCKFOLIO_GOOGLE_CLIENT_SECRET?.trim();
  const allowed = new Set((env.STOCKFOLIO_GOOGLE_ALLOWED_EMAILS || '').split(',').map(email=>email.trim().toLowerCase()).filter(Boolean));
  if (!clientId || !secret || !allowed.size || !env.STOCKFOLIO_PUBLIC_ORIGIN) return null;
  const origin = new URL(env.STOCKFOLIO_PUBLIC_ORIGIN);
  if (origin.protocol !== 'https:' || origin.href !== origin.origin + '/') throw Error('Set STOCKFOLIO_PUBLIC_ORIGIN to the HTTPS website origin.');
  const redirectUri = new URL('/api/auth/google/callback',origin).href;
  const pending = new Map();
  const ttl = 10 * 60 * 1000;
  const stateCookie = (value,age) => 'stockfolio_google_state=' + value + '; Path=/api/auth/google/callback; HttpOnly; Secure; SameSite=Lax; Max-Age=' + age;

  function start() {
    const now = Date.now();
    for (const [state,entry] of pending) if (entry.expires < now) pending.delete(state);
    if (pending.size >= 500) return {location:'/?google_signin=retry'};
    const state = randomBytes(24).toString('base64url');
    const verifier = randomBytes(32).toString('base64url');
    pending.set(state,{verifier,expires:now+ttl});
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.search = new URLSearchParams({
      client_id:clientId,redirect_uri:redirectUri,response_type:'code',
      scope:'openid email',state,code_challenge:createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method:'S256',prompt:'select_account'
    });
    return {location:url.href,cookie:stateCookie(state,ttl/1000)};
  }

  async function complete(query,cookies) {
    const state = query.get('state') || '';
    const cookie = /(?:^|; *)stockfolio_google_state=([A-Za-z0-9_-]{32})(?:;|$)/.exec(cookies || '')?.[1];
    const entry = pending.get(state);
    if (!cookie || !entry || !timingSafeEqual(Buffer.from(state),Buffer.from(cookie)) || entry.expires < Date.now()) return 'retry';
    pending.delete(state);
    const code = query.get('code');
    if (!code) return 'retry';
    try {
      const token = await request('https://oauth2.googleapis.com/token',{
        method:'POST',signal:AbortSignal.timeout(8000),
        body:new URLSearchParams({code,client_id:clientId,client_secret:secret,redirect_uri:redirectUri,
          grant_type:'authorization_code',code_verifier:entry.verifier})
      });
      if (!token.ok) return 'retry';
      const {access_token:accessToken} = await token.json();
      if (typeof accessToken !== 'string' || !accessToken) return 'retry';
      const identity = await request('https://openidconnect.googleapis.com/v1/userinfo',{
        headers:{Authorization:'Bearer ' + accessToken},signal:AbortSignal.timeout(8000)
      });
      if (!identity.ok) return 'retry';
      const profile = await identity.json();
      return profile.email_verified === true && allowed.has(String(profile.email || '').toLowerCase()) ? 'ok' : 'denied';
    } catch {
      return 'retry';
    }
  }
  return {start,complete,clearCookie:stateCookie('',0)};
}
