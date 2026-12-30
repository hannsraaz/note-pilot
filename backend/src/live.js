import { verifyUserToken } from "./firebase.js";
import { isOriginAllowed, parseAllowedOrigins } from "./cors.js";

function hub(env) {
  return env.LIVE.get(env.LIVE.idFromName("library-v1"));
}

export function connect(request, env) {
  if (!isOriginAllowed(request.headers.get("Origin"), parseAllowedOrigins(env.ALLOWED_ORIGIN)))
    return new Response(null, { status: 403 });
  if (!env.LIVE || request.headers.get("Upgrade")?.toLowerCase() !== "websocket")
    return new Response(null, { status: 426 });
  return hub(env).fetch("https://internal/connect", { headers: { Upgrade: "websocket" } });
}

// Never make a committed operation fail just because notification delivery failed.
export function publish(env, ctx, event) {
  if (!env.LIVE) return;
  ctx.waitUntil(Promise.resolve().then(() => hub(env).fetch("https://internal/change", {
    method: "POST", body: JSON.stringify(event)
  })).catch(() => console.warn("Live notification failed")));
}

export function visibleEvent(event, subscription, now) {
  const { uid, saved, liked, ...change } = event;
  const own = uid && subscription.uid === uid && subscription.until > now;
  if (own && saved !== undefined) change.saved = saved;
  if (own && liked !== undefined) change.liked = liked;
  if ((change.comment || change.removed) && subscription.note !== change.id) return null;
  if (!change.type && subscription.note !== change.id && !own) {
    if (!subscription.cards && !subscription.ids?.includes(change.id)) return null;
    if (change.bookmarkCount != null) return null;
  }
  return change;
}

// No persisted feed. Hibernation attachments contain a verified identity, never a bearer.
export class LiveNotes {
  constructor(state, env) { this.state = state; this.env = env; }
  async fetch(request) {
    if (request.method === "POST") {
      const event = await request.json();
      for (const socket of this.state.getWebSockets()) {
        try {
          const sub = socket.deserializeAttachment();
          const data = sub?.ready && visibleEvent(event, sub, Date.now());
          if (data) socket.send(JSON.stringify(data));
        } catch { /* Disconnected during fanout. */ }
      }
      return new Response(null, {status:204});
    }
    const [client, socket] = Object.values(new WebSocketPair());
    this.state.acceptWebSocket(socket);
    return new Response(null, {status:101, webSocket:client});
  }
  async webSocketMessage(socket, input) {
    const previous = socket.deserializeAttachment();
    if (typeof input !== "string" || input.length > 16384)
      return socket.close(1008, "Invalid subscription");
    try {
      const { token, note, cards, ids } = JSON.parse(input);
      const watch = [];
      let budget = 1350;
      for (const id of Array.isArray(ids) ? ids : []) {
        if (typeof id !== "string" || !/^[\w.-]{1,128}$/.test(id)) continue;
        budget -= id.length + 4;
        if (budget < 0 || watch.length === 50) break;
        watch.push(id);
      }
      if (previous) {
        if (!previous.ready || !Array.isArray(ids) || token) return socket.close(1008, "Invalid subscription");
        socket.serializeAttachment({...previous, ids:watch});
        return;
      }
      socket.serializeAttachment({ready:false});
      const user = token ? await verifyUserToken(token, this.env) : null;
      if (token && !user) return socket.close(4001, "Sign in again");
      let until = 0;
      if (user) {
        const payload = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
        until = JSON.parse(atob(payload)).exp * 1000;
        if (!(until > Date.now())) return socket.close(4001, "Expired");
      }
      socket.serializeAttachment({ready:true, uid:user?.uid, until, cards:cards === true, ids:watch,
        note:typeof note === "string" && /^[\w.-]{1,128}$/.test(note) ? note : null});
      socket.send(JSON.stringify({type:"ready", until}));
    } catch { socket.close(1011, "Could not subscribe"); }
  }
  webSocketClose(socket, code) { socket.close(code === 1000 ? 1000 : 1001); }
  webSocketError(socket) { socket.close(1011); }
}
