/* RuaMakesMoney Publishing Console — configuration
 *
 * TODO: fill in the real values after the TikTok app is created in the
 * TikTok for Developers portal (developers.tiktok.com). Do NOT commit
 * any secret to this file or to this repository.
 *
 * SECURITY: The TikTok client_secret must NEVER appear in this file,
 * in this repository, or in any client-side code. The authorization-code
 * exchange (code -> access token) must run on a server-side endpoint
 * (for example a small serverless function) that holds the client_secret.
 * Set TOKEN_EXCHANGE_URL below to that endpoint once it exists. Until
 * then, the console will show the authorization code and explain that
 * the exchange must be done server-side.
 */

const TIKTOK_CONFIG = {
  // TikTok app client key, from the Developer Portal (My Apps > RuaMakesMoney).
  // App ID 7713051434862675975, created 2026-11-28. Client key is public (not a secret).
  client_key: "aw68lk4n39c03vdb",

  // Redirect URI registered for the app in the Developer Portal (Login Kit).
  // Must match EXACTLY, including the path.
  redirect_uri: "https://ruamakesmoney.github.io/oauth/callback",

  // Scopes requested. Request only these three:
  // - user.info.basic : identify the connected creator (granted by default)
  // - video.upload    : send a video to the creator's inbox as a draft (fallback path)
  // - video.publish   : Direct Post to the creator's profile after review (needs audit)
  scopes: ["user.info.basic", "video.upload", "video.publish"],

  // TODO: server-side token-exchange endpoint (POST { code, redirect_uri }
  // -> { access_token, refresh_token, open_id, expires_in }).
  // The endpoint must hold the client_secret server-side. Leave empty until built.
  token_exchange_url: "",

  // "sandbox" or "production". Keep "sandbox" until the app passes review.
  // In sandbox mode every post is private (SELF_ONLY) and the console
  // labels itself clearly as a test environment.
  environment: "sandbox",

  // Upload chunk size in bytes (TikTok allows 5-64 MB per chunk).
  chunk_size: 5 * 1024 * 1024,

  // Public website of the app (used in help text and the OAuth state).
  website_url: "https://ruamakesmoney.github.io/"
};
