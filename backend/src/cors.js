/**
 * CORS handling and headers
 */

export function parseAllowedOrigins(allowedOriginSetting) {
  if (!allowedOriginSetting) {
    return [];
  }
  return allowedOriginSetting.split(",").map((s) => s.trim()).filter(Boolean);
}

export function isOriginAllowed(origin, allowedOrigins) {
  if (!origin) return true; // Direct/server-to-server or same-origin
  if (allowedOrigins.includes("*")) return true;
  if (allowedOrigins.includes(origin)) return true;

  return false;
}

export function getCorsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowed = parseAllowedOrigins(env.ALLOWED_ORIGIN);
  const allowOrigin = origin && isOriginAllowed(origin, allowed) ? origin : null;

  return {
    ...(allowOrigin ? { "Access-Control-Allow-Origin": allowOrigin } : {}),
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Requested-With, X-File-Name, X-Note",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
}

export function handleOptions(request, env) {
  return new Response(null, {
    status: isOriginAllowed(request.headers.get("Origin"), parseAllowedOrigins(env.ALLOWED_ORIGIN)) ? 204 : 403,
    headers: getCorsHeaders(request, env)
  });
}

export function jsonResponse(data, status = 200, request, env, extraHeaders = {}) {
  const corsHeaders = getCorsHeaders(request, env);
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...corsHeaders,
      ...extraHeaders
    }
  });
}
