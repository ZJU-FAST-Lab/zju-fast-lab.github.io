import { randomBytes, createHash } from 'node:crypto';
import { api, cookie, failure, security } from './api.js';
import { check } from './members.js';
import { githubRepo, githubUser, installationToken } from './github.js';
import { passwordAccounts } from './passwords.js';

const flowCookie = '__Host-fastlab-oauth';
const flowFlags = '; Path=/; Secure; HttpOnly; SameSite=Lax';
function redirect(url, ...cookies) {
  const headers = new Headers({ Location: url, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  for (const value of cookies) headers.append('Set-Cookie', value);
  return new Response(null, { status: 303, headers });
}

async function oauth(request, env, auth) {
  const url = new URL(request.url);
  const redirect_uri = url.origin + '/auth/callback';
  const client_id = env.CLIENT_ID;
  if (url.pathname === '/auth/login') {
    const state = crypto.randomUUID();
    const verifier = randomBytes(32).toString('base64url');
    const params = new URLSearchParams({
      client_id, redirect_uri, state, code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    });
    return redirect('https://github.com/login/oauth/authorize?' + params,
      flowCookie + '=' + state + '.' + verifier + '; Max-Age=600' + flowFlags);
  }
  const clear = flowCookie + '=; Max-Age=0' + flowFlags;
  const [state, code_verifier] = (cookie(request, flowCookie) || '').split('.');
  const code = url.searchParams.get('code');
  if (!code || !code_verifier || url.searchParams.get('state') !== state) return redirect('/?error=login', clear);
  try {
    const response = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, client_id, client_secret: env.CLIENT_SECRET, redirect_uri, code_verifier }),
    });
    const { access_token } = await response.json();
    check(response.ok && access_token, '登录授权失败。', 403);
    const user = await githubUser(access_token);
    return redirect('/', clear, await auth.login(user));
  } catch {
    return redirect('/?error=login', clear);
  }
}

export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      const mode = env.AUTH_MODE || 'github';
      check(['password', 'github'].includes(mode), '登录模式配置有误。', 503);
      const auth = mode === 'password'
        ? security(env.DB, [], false, passwordAccounts(env.DB))
        : security(env.DB, env.OWNER_IDS.split(',').map(id => id.trim()));
      if (mode === 'github' && ['/auth/login', '/auth/callback'].includes(url.pathname)) return await oauth(request, env, auth);
      if (url.pathname.startsWith('/api/')) {
        return await api(request, {
          auth,
          lookup: async login => githubUser(await installationToken(env), login),
          repository: async () => githubRepo(env, await installationToken(env)),
        });
      }
      return new Response('Not found', { status: 404 });
    } catch (error) {
      return failure(error);
    }
  },
};
