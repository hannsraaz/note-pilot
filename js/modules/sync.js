// One serial writer per note and account. A later click replaces queued intent.
export function interaction({ initial, count, key, write, paint, failed, online = () => true }) {
  const field = key === "liked" ? "likeCount" : "bookmarkCount";
  let confirmed = initial, desired = initial, total = count || 0;
  let pending = false, sending = false, disposed = false, retry, failures = 0;
  let countVersion = "", stateVersion = "";
  let last;
  function draw() {
    if (disposed) return;
    const count = Math.max(0, total + Number(desired) - Number(confirmed));
    if (last && last.desired === desired && last.count === count && last.pending === pending) return;
    last = {desired, count, pending};
    paint(desired, count, pending);
  }
  function merge(change) {
    if (!(key in change) && !(field in change)) return;
    // Firestore timestamps have variable fractional precision.
    const version = (change.version || "").replace(/Z$/, "");
    if (field in change && version >= countVersion) {
      total = change[field];
      countVersion = version;
    }
    if (key in change && version >= stateVersion) {
      confirmed = change[key];
      stateVersion = version;
      if (!pending) desired = confirmed;
    }
    draw();
  }
  async function send() {
    if (disposed || sending || !pending || !online()) return;
    sending = true;
    clearTimeout(retry);
    const intent = desired;
    try {
      const result = await write(intent);
      if (disposed) return;
      if (typeof result?.[key] !== "boolean") throw new Error("Missing confirmation.");
      if (!(field in result)) result[field] = total + Number(result[key]) - Number(confirmed);
      merge(result);
      failures = 0;
      if (intent === desired) {
        pending = false;
        desired = confirmed;
      }
    } catch (error) {
      if (disposed) return;
      if ((!error.status || error.status >= 500 || error.status === 409) && failures++ < 3) {
        sending = false;
        retry = setTimeout(send, 300 * 2 ** failures);
        return;
      }
      pending = false;
      desired = confirmed;
      failed(error);
    }
    sending = false;
    draw();
    if (pending) void send();
  }
  return {
    merge, resume: send,
    set(value = !desired) {
      if (disposed || desired === value) return;
      desired = value;
      pending = true;
      draw();
      void send();
    },
    dispose() { disposed = true; clearTimeout(retry); }
  };
}

export function subscribe({ url, hello, receive, refresh, watch, host = window, page = document }) {
  let unwatch;
  let active, retry, expiry, stopped = false, attempts = 0, reconnect = false;
  function pause() {
    clearTimeout(retry);
    clearTimeout(expiry);
    unwatch?.();
    const old = active;
    active = null;
    old?.close();
  }
  function open() {
    if (stopped || active || page.hidden || host.navigator.onLine === false) return;
    clearTimeout(retry);
    let socket;
    try { socket = active = new host.WebSocket(url); }
    catch { return; }
    socket.onopen = () => { if (socket === active) socket.send(JSON.stringify(hello())); };
    socket.onmessage = ({data}) => {
      if (socket !== active) return;
      const event = JSON.parse(data);
      if (event.type === "ready") {
        attempts = 0;
        unwatch = watch?.(ids => {
          if (socket === active && socket.readyState === 1) socket.send(JSON.stringify({ids}));
        });
        if (event.until) expiry = setTimeout(() => socket.close(4001), Math.max(1000,event.until-Date.now()));
        if (reconnect) receive({type:"resume"});
        reconnect = true;
      } else receive(event);
    };
    socket.onclose = async ({code}) => {
      if (socket !== active) return;
      active = null;
      unwatch?.();
      clearTimeout(expiry);
      if (code === 4001) await refresh();
      if (!stopped && !page.hidden)
        retry = setTimeout(open, Math.min(60000, 800 * 2 ** attempts++) + Math.random()*500);
    };
  }
  const visibility = () => page.hidden ? pause() : open();
  const events = [[host,"online",open],[host,"offline",pause],[host,"pagehide",pause],
    [host,"pageshow",open],[page,"visibilitychange",visibility]];
  events.forEach(([target,name,fn]) => target.addEventListener(name,fn));
  open();
  return () => {
    stopped = true;
    pause();
    events.forEach(([target,name,fn]) => target.removeEventListener(name,fn));
  };
}
