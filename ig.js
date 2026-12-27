#!/usr/bin/env node
/**
 * Fetch your Instagram professional account profile (Instagram API with Facebook Login).
 * Needs Node.js 20.6+. No npm packages.
 *
 * SETUP
 * 1. Instagram: switch to a Business or Creator account and link it to a Facebook Page you manage.
 * 2. developers.facebook.com > My Apps: create a Business type app.
 * 3. In the app, add the Instagram product ("API setup with Facebook login")
 *    and Facebook Login for Business.
 * 4. Permissions: instagram_basic, pages_show_list, pages_read_engagement
 *    (also business_management if your Page belongs to a business portfolio).
 * 5. App settings > Basic: copy the App ID and App Secret.
 * 6. Create a file named .env next to this script (never commit it):
 *        META_APP_ID=your_app_id
 *        META_APP_SECRET=your_app_secret
 * 7. Run:  node --env-file=.env instagram.js
 *
 * ACCESS TOKEN (two options)
 *  A) Do nothing: the script prints a login link and gets the token itself.
 *     While the app is in Development mode, localhost redirects are normally allowed.
 *  B) Tools > Graph API Explorer: select THIS app, add the permissions above,
 *     generate a User Token, and put it in .env as META_ACCESS_TOKEN=...
 *
 * Optional .env values: META_CONFIG_ID (Login for Business configuration ID),
 * GRAPH_VERSION (default v27.0), PORT (default 3000).
 */

const http = require('node:http');
const crypto = require('node:crypto');

const {
  META_APP_ID,
  META_APP_SECRET,
  META_ACCESS_TOKEN,
  META_CONFIG_ID,
  GRAPH_VERSION = 'v27.0',
  PORT = '3000',
} = process.env;

if (!META_APP_ID || !META_APP_SECRET) {
  console.error('Missing META_APP_ID or META_APP_SECRET. Add them to .env');
  process.exit(1);
}

const GRAPH = `https://graph.facebook.com/${GRAPH_VERSION}`;
const REDIRECT_URI = `http://localhost:${PORT}/callback`;
const SCOPES = 'instagram_basic,pages_show_list,pages_read_engagement';

async function getJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(`Meta API: ${data.error?.message || `HTTP ${res.status}`}`);
  }
  return data;
}

// appsecret_proof shows the call comes from someone who holds the app secret
function graph(path, token, params = {}) {
  const proof = crypto.createHmac('sha256', META_APP_SECRET).update(token).digest('hex');
  const query = new URLSearchParams({ ...params, access_token: token, appsecret_proof: proof });
  return getJson(`${GRAPH}/${path}?${query}`);
}

function loginAndGetCode() {
  const state = crypto.randomBytes(16).toString('hex');
  const params = new URLSearchParams({
    client_id: META_APP_ID,
    redirect_uri: REDIRECT_URI,
    state,
    response_type: 'code',
  });
  if (META_CONFIG_ID) params.set('config_id', META_CONFIG_ID);
  else params.set('scope', SCOPES);

  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, REDIRECT_URI);
      if (url.pathname !== '/callback') return res.writeHead(404).end();
      // Reject requests with the wrong state (CSRF protection)
      if (url.searchParams.get('state') !== state) return res.writeHead(400).end('Invalid state');

      const code = url.searchParams.get('code');
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end(code ? 'Logged in. Return to the terminal.' : 'Login cancelled.');
      server.close();
      if (code) resolve(code);
      else reject(new Error(url.searchParams.get('error_description') || 'Login cancelled'));
    });

    server.on('error', reject);
    server.listen(Number(PORT), '127.0.0.1', () => {
      console.log('Open this link in your browser:\n');
      console.log(`https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth?${params}\n`);
    });
  });
}

async function getUserToken() {
  if (META_ACCESS_TOKEN) return META_ACCESS_TOKEN;

  const code = await loginAndGetCode();
  const app = { client_id: META_APP_ID, client_secret: META_APP_SECRET };
  const exchange = (extra) =>
    getJson(`${GRAPH}/oauth/access_token?${new URLSearchParams({ ...app, ...extra })}`);

  const short = await exchange({ redirect_uri: REDIRECT_URI, code });
  // Swap for a long-lived token (about 60 days)
  const long = await exchange({
    grant_type: 'fb_exchange_token',
    fb_exchange_token: short.access_token,
  });
  return long.access_token;
}

async function main() {
  const token = await getUserToken();

  const pages = await graph('me/accounts', token, { fields: 'name,instagram_business_account' });
  const page = pages.data.find((p) => p.instagram_business_account);
  if (!page) throw new Error('No Facebook Page with a linked Instagram professional account found.');

  const profile = await graph(page.instagram_business_account.id, token, {
    fields: 'id,username,name,biography,website,followers_count,follows_count,media_count,profile_picture_url',
  });

  console.log(JSON.stringify(profile, null, 2));
}

main().catch((err) => {
  console.error('Error:', err.message);
  process.exitCode = 1;
});
