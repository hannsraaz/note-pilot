/**
 * NotePilot Central API Client
 * Connects frontend to the secure Cloudflare Worker backend.
 */

import { config } from "./config.js";

const TOKEN_KEY = "notepilot_id_token";
const REFRESH_TOKEN_KEY = "notepilot_refresh_token";
const USER_KEY = "notepilot_user_data";

export function getStoredToken() {
  return localStorage.getItem(TOKEN_KEY) || null;
}

export function getStoredRefreshToken() {
  return localStorage.getItem(REFRESH_TOKEN_KEY) || null;
}

export function getStoredUser() {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function setStoredSession(token, refreshToken, user) {
  invalidateReads();
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }

  if (refreshToken) {
    localStorage.setItem(REFRESH_TOKEN_KEY, refreshToken);
  } else if (refreshToken === null) {
    localStorage.removeItem(REFRESH_TOKEN_KEY);
  }

  if (user) {
    localStorage.setItem(USER_KEY, JSON.stringify(user));
  } else if (user === null) {
    localStorage.removeItem(USER_KEY);
  }
}

export function clearStoredSession() {
  invalidateReads();
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(REFRESH_TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

export function getApiBaseUrl() {
  // 1. Explicit window APP_CONFIG override
  if (config.apiUrl) {
    return config.apiUrl.replace(/\/+$/, "");
  }

  // 2. Check meta tag <meta name="api-base-url" content="...">
  const metaTag = document.querySelector('meta[name="api-base-url"]');
  if (metaTag?.content) {
    return metaTag.content.replace(/\/+$/, "");
  }

  // 3. In local development environment
  const host = window.location.hostname;
  if (host === "localhost" || host === "127.0.0.1") {
    return "http://localhost:8787";
  }

  // 4. Default production Cloudflare Worker fallback
  return "https://note-pilot-api.workers.dev";
}

const reads = new Map();
const refreshes = new Map();
const cache = new Map();
let generation = 0;
export function invalidateReads() {
  generation++;
  cache.clear();
  reads.clear();
}

export function refreshSession() {
  const session = getStoredRefreshToken();
  if (!refreshes.has(session)) {
    refreshes.set(session, tryRefreshToken().finally(() => refreshes.delete(session)));
  }
  return refreshes.get(session);
}

async function tryRefreshToken() {
  const refreshToken = getStoredRefreshToken();
  if (!refreshToken) return null;

  const baseUrl = getApiBaseUrl();
  try {
    const res = await fetch(`${baseUrl}/api/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken })
    });

    if (refreshToken !== getStoredRefreshToken()) return null;
    if (!res.ok) {
      if (res.status === 401 || res.status === 400) clearStoredSession();
      return null;
    }

    const data = await res.json();
    if (refreshToken !== getStoredRefreshToken()) return null;
    setStoredSession(data.token, data.refreshToken || refreshToken, getStoredUser());
    return data.token;
  } catch {
    return null;
  }
}

export async function apiRequest(endpoint, options = {}) {
  if (options.method && options.method !== "GET") {
    const result = await request(endpoint, options);
    invalidateReads();
    return result;
  }
  if (options.headers) return request(endpoint, options);
  const token = getStoredToken();
  const key = JSON.stringify([getApiBaseUrl(), endpoint, !!options.requiresAuth, token]);
  // Only anonymous public catalog data, only in this document.
  const publicRead = !token && !options.requiresAuth && /^\/api\/notes\?/.test(endpoint);
  const hit = publicRead && cache.get(key);
  if (hit && Date.now() - hit.time < 5000) return structuredClone(hit.data);
  const start = generation;
  if (!reads.has(key)) {
    const job = request(endpoint, options).then(data => {
      if (start === generation && publicRead) {
        if (cache.size >= 12) cache.delete(cache.keys().next().value);
        cache.set(key, {time:Date.now(), data});
      }
      return data;
    }).finally(() => { if (reads.get(key) === job) reads.delete(key); });
    reads.set(key, job);
  }
  return structuredClone(await reads.get(key));
}

async function request(endpoint, { method = "GET", body, headers = {}, requiresAuth = false } = {}) {
  const baseUrl = getApiBaseUrl();
  const cleanEndpoint = endpoint.startsWith("/") ? endpoint : `/${endpoint}`;
  const url = `${baseUrl}${cleanEndpoint}`;

  const requestHeaders = {
    ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    ...headers
  };

  const token = getStoredToken();
  const owner = getStoredUser()?.uid;
  if (token) {
    requestHeaders["Authorization"] = `Bearer ${token}`;
  } else if (requiresAuth) {
    throw new Error("You must be logged in to perform this action.");
  }

  const options = {
    method,
    headers: requestHeaders
  };

  if (body !== undefined && method !== "GET" && method !== "HEAD") {
    options.body = typeof body === "string" ? body : JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(url, options);
  } catch (netError) {
    console.error("Network error accessing API:", netError);
    throw new Error(`Unable to connect to the backend server (${baseUrl}). Verify the backend is running.`);
  }

  // Auto-refresh token if 401 Unauthorized received
  if (response.status === 401 && token && !cleanEndpoint.startsWith("/api/auth/login") && !cleanEndpoint.startsWith("/api/auth/google") && getStoredRefreshToken()) {
    const newToken = token === getStoredToken() ? await refreshSession()
      : owner && owner === getStoredUser()?.uid && getStoredToken();
    if (newToken) {
      requestHeaders.Authorization = "Bearer " + newToken;
      response = await fetch(url, options);
    }
  }

  if (owner && owner !== getStoredUser()?.uid && !cleanEndpoint.startsWith("/api/auth/"))
    throw Object.assign(new Error("Account changed. Please try again."), {status:401});
  let data = null;
  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    try {
      data = await response.json();
    } catch {
      data = null;
    }
  } else {
    data = await response.text();
  }

  if (!response.ok) {
    const message = (data && typeof data === "object" && data.error) ||
      (typeof data === "string" && data) ||
      `Request failed with status ${response.status}`;
    throw Object.assign(new Error(message), { status: response.status });
  }

  return data;
}
