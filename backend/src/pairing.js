import { signInWithGoogle } from "./firebase.js";

const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const lifetime = 180000;
const expired = () => reply({ error: "This code is invalid or expired. Request another on Windows." }, 410);
const reply = (body, status = 200) => Response.json(body, {
  status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }
});
function random(length) {
  return Array.from(crypto.getRandomValues(new Uint8Array(length)), b => alphabet[b & 31]).join("");
}

// Only the Worker chooses codes. The displayed code cannot retrieve the session.
export async function pair(request, env, action) {
  if (!env.GOOGLE_PAIR) return reply({ error: "Phone approval is unavailable." }, 503);
  if (Number(request.headers.get("Content-Length")) > 16384) return reply({error: "Request too large."}, 413);
  const body = action === "start" ? {} : await request.json().catch(() => null);
  const code = action === "start" ? random(10) : body?.code;
  if (typeof code !== "string" || !/^[A-HJ-NP-Z2-9]{10}$/.test(code)) return expired();
  const stub = env.GOOGLE_PAIR.get(env.GOOGLE_PAIR.idFromName(code));
  return stub.fetch("https://pair.internal/" + action, {
    method: "POST", body: JSON.stringify({ ...body, code })
  });
}

// One active attempt per object. No credentials, codes or tokens go to disk.
// Eviction, deploys and restarts invalidate an attempt and require a new code.
export class GooglePair {
  constructor(state, env) {
    this.env = env;
    this.attempt = null;
  }

  async fetch(request) {
    const action = new URL(request.url).pathname;
    const body = await request.json();
    const now = Date.now();
    if (action === "/start") {
      if (this.attempt) return reply({error:"Try again."},409);
      const device = random(52);
      this.attempt = { device, nonce: random(40), expires: now + lifetime };
      return reply({ code: body.code, device, expiresIn: lifetime / 1000 });
    }
    const attempt = this.attempt;
    if (!attempt || now >= attempt.expires) {
      this.attempt = null;
      return expired();
    }
    if (action === "/poll" || action === "/cancel") {
      if (body.device !== attempt.device) return expired();
      if (action === "/cancel") {
        this.attempt = null;
        return reply({status:"cancelled"});
      }
      if (!attempt.session) return reply({status:"pending"});
      this.attempt = null;
      return reply({status:"approved", session: attempt.session});
    }
    if (attempt.session || attempt.busy) return expired();
    if (action === "/challenge") return reply({nonce:attempt.nonce});
    if (action !== "/approve") return expired();

    // These checks bind the assertion to this request. Firebase must also
    // authenticate the original signed token before a session can be released.
    const invalid = () => reply({error:"Google could not verify this approval."},401);
    const token = body.idToken;
    if (typeof token !== "string" || token.length > 12000) return invalid();
    try {
      const claims = JSON.parse(atob(token.split(".")[1].replace(/-/g,"+").replace(/_/g,"/")));
      if (claims.nonce !== attempt.nonce || claims.aud !== this.env.GOOGLE_AUTH_CLIENT_ID ||
          !["accounts.google.com","https://accounts.google.com"].includes(claims.iss) ||
          !(claims.exp > now / 1000)) return invalid();
    } catch { return invalid(); }
    attempt.busy = true;
    try {
      const session = await signInWithGoogle(token, "https://hannsraaz.github.io", this.env, "id_token");
      if (attempt !== this.attempt || Date.now() >= attempt.expires) return expired();
      if (!session.token || !session.refreshToken || !session.user?.uid) return invalid();
      attempt.session = session;
      attempt.expires = Math.min(attempt.expires, Date.now() + 30000);
      return reply({status:"approved"});
    } catch {
      return invalid();
    } finally {
      attempt.busy = false;
    }
  }
}
