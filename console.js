/* RuaMakesMoney Publishing Console — client-side logic
 *
 * Implements TikTok's Content Posting API (Direct Post + Upload to Inbox)
 * as documented at https://developers.tiktok.com/docs/en/content-posting-api-get-started
 * and https://developers.tiktok.com/docs/en/content-posting-api-get-started-upload-content
 *
 * SECURITY NOTES
 * - The app client_secret is NEVER used here. The authorization-code
 *   exchange must happen on a server-side endpoint (see config.js
 *   TOKEN_EXCHANGE_URL). If that endpoint is not configured, the console
 *   shows the code and lets the operator paste an access token instead.
 * - The access token is kept only in sessionStorage (this browser tab)
 *   and is cleared when the tab closes or on Disconnect.
 * - If the browser blocks direct calls to open.tiktokapis.com (CORS),
 *   route the API calls through the operator's own server-side proxy and
 *   set API_BASE below to that proxy URL. No secrets may be added here.
 */

const API_BASE = "https://open.tiktokapis.com"; // TODO: point at your server-side proxy if CORS blocks direct calls
const AUTH_URL = "https://www.tiktok.com/v2/auth/authorize/";

const $ = (id) => document.getElementById(id);
const log = (el, msg) => {
  const now = new Date().toISOString().slice(11, 19);
  el.textContent += `[${now}] ${msg}\n`;
};

let mode = "direct"; // "direct" | "inbox"
let accessToken = sessionStorage.getItem("rmm_access_token") || "";
let openId = sessionStorage.getItem("rmm_open_id") || "";
let creatorInfo = null;
let selectedFile = null;

const PRIVACY_LABELS = {
  PUBLIC_TO_EVERYONE: "Public — everyone can watch",
  MUTUAL_FOLLOW_FRIENDS: "Friends — mutual followers only",
  SELF_ONLY: "Private — only me",
  FOLLOWER_OF_CREATOR: "Followers of the creator"
};

/* ---------------- setup / environment ---------------- */
function init() {
  const cfg = window.TIKTOK_CONFIG;
  const envBadge = $("envBadge");
  if (cfg.environment === "production") {
    envBadge.textContent = "PRODUCTION — live";
    envBadge.className = "green";
    $("envNote").textContent = "Live mode: posts go to the public profile. Only use this after the app passes review and the Content Posting API audit.";
  } else {
    envBadge.textContent = "SANDBOX — test environment";
    envBadge.className = "yellow";
    $("envNote").textContent = "Sandbox mode: every post is private (SELF_ONLY) until the app passes review and the audit. This is expected.";
  }

  const configured = Boolean(cfg.client_key && cfg.client_key.trim());
  $("setupStatus").textContent = configured
    ? "App configured. Connect the TikTok account to begin."
    : "Setup needed: the TikTok app client key is not set yet (config.js, client_key). Fill it in after the app is created in the TikTok Developer Portal. You can still walk through the whole posting form below.";

  $("connectBtn").disabled = !configured;

  // Handle return from TikTok OAuth: ?code=...&state=...
  const params = new URLSearchParams(window.location.search);
  const code = params.get("code");
  const state = params.get("state");
  if (code) {
    const savedState = sessionStorage.getItem("rmm_oauth_state");
    if (savedState && state && state !== savedState) {
      $("setupStatus").textContent = "Security warning: the OAuth state value does not match. The login was not completed. Please try connecting again.";
      return;
    }
    $("tokenArea").hidden = false;
    $("authCodeDisplay").textContent = code;
    if (cfg.token_exchange_url) {
      exchangeCode(code);
    } else {
      $("exchangeStatus").textContent = "No token-exchange endpoint is configured yet (config.js, token_exchange_url). The exchange needs the client_secret, which must stay server-side. Paste an access token below to continue, or configure the endpoint first.";
    }
    // Clean the code out of the address bar.
    window.history.replaceState({}, document.title, window.location.pathname);
  }

  if (accessToken) {
    showCreatorArea();
    fetchCreatorInfo();
  }

  updateModeNote();
  updateReview();
}

/* ---------------- OAuth ---------------- */
function randomState() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

$("connectBtn").addEventListener("click", () => {
  const cfg = window.TIKTOK_CONFIG;
  if (!cfg.client_key) return;
  const state = randomState();
  sessionStorage.setItem("rmm_oauth_state", state);
  const url = new URL(AUTH_URL);
  url.searchParams.set("client_key", cfg.client_key);
  url.searchParams.set("scope", cfg.scopes.join(","));
  url.searchParams.set("response_type", "code");
  url.searchParams.set("redirect_uri", cfg.redirect_uri);
  url.searchParams.set("state", state);
  window.location.href = url.toString();
});

async function exchangeCode(code) {
  const cfg = window.TIKTOK_CONFIG;
  $("exchangeStatus").textContent = "Exchanging the authorization code server-side…";
  try {
    const res = await fetch(cfg.token_exchange_url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, redirect_uri: cfg.redirect_uri })
    });
    if (!res.ok) throw new Error("Token exchange failed: HTTP " + res.status);
    const data = await res.json();
    if (!data.access_token) throw new Error("Token exchange returned no access token.");
    accessToken = data.access_token;
    openId = data.open_id || "";
    sessionStorage.setItem("rmm_access_token", accessToken);
    sessionStorage.setItem("rmm_open_id", openId);
    $("tokenArea").hidden = true;
    $("exchangeStatus").textContent = "Connected.";
    showCreatorArea();
    fetchCreatorInfo();
  } catch (err) {
    $("exchangeStatus").textContent = "Token exchange failed: " + err.message + " You can paste an access token below instead.";
  }
}

$("useTokenBtn").addEventListener("click", () => {
  const token = $("accessTokenInput").value.trim();
  if (!token) return;
  accessToken = token;
  sessionStorage.setItem("rmm_access_token", accessToken);
  $("tokenArea").hidden = true;
  showCreatorArea();
  fetchCreatorInfo();
});

$("disconnectBtn").addEventListener("click", () => {
  accessToken = "";
  openId = "";
  creatorInfo = null;
  sessionStorage.removeItem("rmm_access_token");
  sessionStorage.removeItem("rmm_open_id");
  $("creatorArea").hidden = true;
  $("connectArea").hidden = false;
  $("privacySelect").innerHTML = '<option value="" selected>— Select privacy level —</option>';
  updateReview();
});

function showCreatorArea() {
  $("connectArea").hidden = true;
  $("creatorArea").hidden = false;
}

/* ---------------- creator info ---------------- */
async function fetchCreatorInfo() {
  if (!accessToken) return;
  $("setupStatus").textContent = "Fetching creator info from TikTok…";
  try {
    const res = await fetch(API_BASE + "/v2/post/publish/creator_info/", {
      method: "POST",
      headers: { "Authorization": "Bearer " + accessToken, "Content-Type": "application/json; charset=UTF-8" },
      body: JSON.stringify({})
    });
    const data = await res.json();
    if (data.error && data.error.code && data.error.code !== "ok") {
      throw new Error(data.error.message || data.error.code);
    }
    creatorInfo = data.data;
    $("creatorNickname").textContent = creatorInfo.creator_nickname || "—";
    $("creatorUsername").textContent = creatorInfo.creator_username ? "@" + creatorInfo.creator_username : "—";
    $("creatorOpenId").textContent = creatorInfo.creator_open_id || openId || "—";
    $("setupStatus").textContent = "Connected as " + (creatorInfo.creator_nickname || "the creator") + ".";

    // Privacy options come from the connected account — no default is selected.
    const select = $("privacySelect");
    select.innerHTML = '<option value="" selected>— Select privacy level —</option>';
    (creatorInfo.privacy_level_options || []).forEach((opt) => {
      const o = document.createElement("option");
      o.value = opt;
      o.textContent = PRIVACY_LABELS[opt] || opt;
      select.appendChild(o);
    });
    if (!creatorInfo.privacy_level_options || creatorInfo.privacy_level_options.length === 0) {
      $("setupStatus").textContent += " Warning: TikTok returned no privacy options for this account.";
    }

    // Creator-level disables (from TikTok settings) grey out the matching boxes.
    if (creatorInfo.comment_disabled) { $("disableComment").disabled = true; $("disableComment").checked = true; }
    if (creatorInfo.duet_disabled) { $("disableDuet").disabled = true; $("disableDuet").checked = true; }
    if (creatorInfo.stitch_disabled) { $("disableStitch").disabled = true; $("disableStitch").checked = true; }
  } catch (err) {
    $("setupStatus").textContent = "Could not fetch creator info: " + err.message + " Check the access token and try again.";
  }
  updateReview();
}

/* ---------------- posting mode ---------------- */
function setMode(next) {
  mode = next;
  $("modeDirect").classList.toggle("selected", mode === "direct");
  $("modeInbox").classList.toggle("selected", mode === "inbox");
  $("modeDirect").setAttribute("aria-pressed", String(mode === "direct"));
  $("modeInbox").setAttribute("aria-pressed", String(mode === "inbox"));
  updateModeNote();
  updateReview();
}
$("modeDirect").addEventListener("click", () => setMode("direct"));
$("modeInbox").addEventListener("click", () => setMode("inbox"));

function updateModeNote() {
  $("modeNote").textContent = mode === "direct"
    ? "Direct Post publishes straight to the profile with the privacy level you choose. It needs the Content Posting API audit approval; before the audit, TikTok limits posts to private (SELF_ONLY)."
    : "Upload to Inbox sends the video to the creator's TikTok inbox as a draft. The title and privacy level are set in the TikTok app when the creator finishes the post — one tap to publish publicly. No audit is needed for this mode.";
}

/* ---------------- video input ---------------- */
$("videoFile").addEventListener("change", (e) => {
  selectedFile = e.target.files && e.target.files[0] ? e.target.files[0] : null;
  $("videoUrl").value = "";
  const area = $("previewArea");
  if (!selectedFile) { area.hidden = true; updateReview(); return; }
  const url = URL.createObjectURL(selectedFile);
  const video = $("videoPreview");
  video.src = url;
  area.hidden = false;
  video.onloadedmetadata = () => {
    $("videoMeta").textContent = "File: " + selectedFile.name + " — " +
      (selectedFile.size / 1024 / 1024).toFixed(1) + " MB — " +
      video.videoWidth + "×" + video.videoHeight + " px — " +
      Math.round(video.duration) + " s";
  };
  updateReview();
});
$("videoUrl").addEventListener("input", () => {
  if ($("videoUrl").value.trim()) { selectedFile = null; $("videoFile").value = ""; $("previewArea").hidden = true; }
  updateReview();
});

/* ---------------- title / disclosure / validation ---------------- */
$("postTitle").addEventListener("input", () => {
  $("titleCount").textContent = String($("postTitle").value.length);
  updateReview();
});
$("privacySelect").addEventListener("change", updateReview);
["disableComment", "disableDuet", "disableStitch"].forEach((id) =>
  $(id).addEventListener("change", updateReview));

$("commercialToggle").addEventListener("change", () => {
  $("commercialOptions").hidden = !$("commercialToggle").checked;
  if (!$("commercialToggle").checked) {
    document.querySelectorAll('input[name="commercialType"]').forEach((r) => { r.checked = false; });
    $("brandedConsent").hidden = true;
  }
  updateReview();
});
document.querySelectorAll('input[name="commercialType"]').forEach((r) =>
  r.addEventListener("change", () => {
    $("brandedConsent").hidden = document.getElementById("commercialBranded").checked !== true;
    updateReview();
  }));

function commercialChoice() {
  if (!$("commercialToggle").checked) return null;
  const picked = document.querySelector('input[name="commercialType"]:checked');
  return picked ? picked.value : null;
}

function validationErrors() {
  const errors = [];
  if (!accessToken) errors.push("Connect the TikTok account first.");
  if (!selectedFile && !$("videoUrl").value.trim()) errors.push("Select a video file or enter a public video URL.");
  if (mode === "direct" && !$("postTitle").value.trim()) errors.push("Write a title.");
  if (mode === "direct" && !$("privacySelect").value) errors.push("Choose a privacy level (none is pre-selected).");
  if ($("commercialToggle").checked && !commercialChoice()) {
    errors.push("Commercial content is on: pick “Your brand” or “Branded content” before publishing.");
  }
  if (commercialChoice() === "branded" && $("privacySelect").value === "SELF_ONLY") {
    errors.push("Branded content cannot be posted as private. Choose a public or friends privacy level, or turn the disclosure off.");
  }
  return errors;
}

function updateReview() {
  const errors = validationErrors();
  const lines = [];
  lines.push("Mode: " + (mode === "direct" ? "Direct Post" : "Upload to Inbox (draft)"));
  lines.push("Creator: " + (creatorInfo && creatorInfo.creator_nickname ? creatorInfo.creator_nickname : "not connected"));
  lines.push("Video: " + (selectedFile ? selectedFile.name : ($("videoUrl").value.trim() || "not selected")));
  if (mode === "direct") {
    lines.push("Title: " + ($("postTitle").value.trim() || "(empty)"));
    lines.push("Privacy: " + ($("privacySelect").value ? ($("privacySelect").selectedOptions[0].textContent) : "(not selected — required)"));
    lines.push("Comments: " + ($("disableComment").checked ? "disabled" : "enabled"));
    lines.push("Duet: " + ($("disableDuet").checked ? "disabled" : "enabled"));
    lines.push("Stitch: " + ($("disableStitch").checked ? "disabled" : "enabled"));
  }
  lines.push("Commercial content: " + (!$("commercialToggle").checked ? "no" : commercialChoice() === "own" ? "yes — Your brand (label: “Promotional content”)" : commercialChoice() === "branded" ? "yes — Branded content (label: “Paid partnership”)" : "on — no type picked yet"));
  $("reviewSummary").textContent = lines.join("\n");

  const btn = $("publishBtn");
  btn.disabled = errors.length > 0;
  $("publishHint").textContent = errors.length === 0
    ? "Ready. Clicking Publish sends the video to TikTok after your express consent below."
    : "To enable publishing: " + errors.join(" ");
}

/* ---------------- publish flow ---------------- */
$("publishBtn").addEventListener("click", async () => {
  const errors = validationErrors();
  if (errors.length) return;
  const btn = $("publishBtn");
  btn.disabled = true;
  $("progressArea").hidden = false;
  $("resultArea").hidden = true;
  const progress = $("progressLog");
  progress.textContent = "";
  const result = $("resultLog");

  try {
    const isUrl = !$("videoUrl").value.trim() ? false : true;
    const sourceInfo = isUrl
      ? { source: "PULL_FROM_URL", video_url: $("videoUrl").value.trim() }
      : { source: "FILE_UPLOAD", video_size: selectedFile.size, chunk_size: window.TIKTOK_CONFIG.chunk_size, total_chunk_count: Math.ceil(selectedFile.size / window.TIKTOK_CONFIG.chunk_size) };

    const initEndpoint = mode === "direct"
      ? "/v2/post/publish/video/init/"
      : "/v2/post/publish/inbox/video/init/";
    const initBody = mode === "direct"
      ? { post_info: buildPostInfo(), source_info: sourceInfo }
      : { source_info: sourceInfo };

    log(progress, "Initializing upload (" + (mode === "direct" ? "Direct Post" : "Upload to Inbox") + ")…");
    const init = await tiktokPost(initEndpoint, initBody);
    const publishId = init.data.publish_id;
    const uploadUrl = init.data.upload_url;
    log(progress, "Upload initialized. publish_id: " + publishId);

    if (!isUrl) {
      await uploadChunks(uploadUrl, selectedFile, progress);
      log(progress, "All chunks uploaded.");
    } else {
      log(progress, "TikTok is pulling the video from the URL…");
    }

    if (mode === "inbox") {
      const status = await pollStatus(publishId, progress);
      showResult("Draft created in the creator's TikTok inbox.\n\n" + status +
        "\n\nOpen the TikTok app, go to your inbox, and tap the draft to review it and publish it publicly. The title, privacy level, and hashtags are set in the app.");
      return;
    }

    log(progress, "Publishing the video…");
    await tiktokPost("/v2/post/publish/video/publish/", { publish_id: publishId });
    const status = await pollStatus(publishId, progress);
    showResult("Published.\n\n" + status);
  } catch (err) {
    log(progress, "ERROR: " + err.message);
    showResult("Publishing failed: " + err.message + "\n\nNothing was posted. Check the error, fix it, and try again. In sandbox mode, posts are limited to private (SELF_ONLY) until the app passes review and the Content Posting API audit.");
  } finally {
    btn.disabled = false;
    updateReview();
  }
});

function buildPostInfo() {
  const info = {
    title: $("postTitle").value.trim(),
    privacy_level: $("privacySelect").value,
    disable_comment: $("disableComment").checked,
    disable_duet: $("disableDuet").checked,
    disable_stitch: $("disableStitch").checked
  };
  const choice = commercialChoice();
  if (choice === "own") info.commercial_content = { is_commercial_content: true, brand_organic_type: "OWN_BRAND" };
  if (choice === "branded") info.commercial_content = { is_commercial_content: true, brand_organic_type: "BRANDED_CONTENT" };
  return info;
}

async function tiktokPost(path, body) {
  const res = await fetch(API_BASE + path, {
    method: "POST",
    headers: { "Authorization": "Bearer " + accessToken, "Content-Type": "application/json; charset=UTF-8" },
    body: JSON.stringify(body)
  });
  const data = await res.json();
  if (data.error && data.error.code && data.error.code !== "ok") {
    throw new Error("TikTok API error (" + path + "): " + (data.error.message || data.error.code));
  }
  return data;
}

async function uploadChunks(uploadUrl, file, progress) {
  const chunkSize = window.TIKTOK_CONFIG.chunk_size;
  const totalChunks = Math.ceil(file.size / chunkSize);
  for (let i = 0; i < totalChunks; i++) {
    const start = i * chunkSize;
    const end = Math.min(start + chunkSize, file.size);
    const chunk = file.slice(start, end);
    const res = await fetch(uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": "video/mp4", "Content-Range": "bytes " + start + "-" + (end - 1) + "/" + file.size },
      body: chunk
    });
    if (!res.ok) throw new Error("Chunk upload failed at chunk " + (i + 1) + " of " + totalChunks + ": HTTP " + res.status);
    log(progress, "Uploaded chunk " + (i + 1) + " of " + totalChunks + " (" + Math.round((end / file.size) * 100) + "%).");
  }
}

async function pollStatus(publishId, progress) {
  for (let attempt = 1; attempt <= 60; attempt++) {
    await new Promise((r) => setTimeout(r, 5000));
    const data = await tiktokPost("/v2/post/publish/status/fetch/", { publish_id: publishId });
    const status = data.data && data.data.status ? data.data.status : "UNKNOWN";
    log(progress, "Status check " + attempt + ": " + status);
    if (status === "PUBLISH_COMPLETE") return "Status: PUBLISH_COMPLETE — the video is live on the profile.";
    if (status === "FAILED") {
      const reason = data.data.fail_reason ? " (" + data.data.fail_reason + ")" : "";
      throw new Error("TikTok reported the publish as FAILED" + reason + ".");
    }
  }
  return "Status: still processing after 5 minutes. The video may still appear shortly — check the TikTok profile and inbox.";
}

function showResult(text) {
  $("resultArea").hidden = false;
  $("resultLog").textContent = text;
}

init();
