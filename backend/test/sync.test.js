import test from "node:test";
import assert from "node:assert/strict";
import { interaction, subscribe } from "../../js/modules/sync.js";
import { visibleEvent, connect, LiveNotes } from "../src/live.js";

const frame = () => new Promise(resolve => setImmediate(resolve));
function setup(write, online) {
  const ui = {}, errors = [];
  const action = interaction({key:"liked",initial:false,count:4,write,online,
    paint:(liked,count,pending)=>Object.assign(ui,{liked,count,pending}),failed:e=>errors.push(e)});
  return {action,ui,errors};
}

test("optimistic update is synchronous, duplicate intent coalesces and rollback restores the last count",async () => {
  const requests = [];
  const {action,ui,errors} = setup(value => new Promise((resolve,reject)=>requests.push({value,resolve,reject})));
  action.set(true);
  action.set(true);
  assert.deepEqual(ui,{liked:true,count:5,pending:true});
  assert.equal(requests.length,1);
  action.set(false);
  assert.equal(ui.count,4);
  requests[0].resolve({liked:true,likeCount:7,version:"2026-01-01T01:01:01Z"});
  await frame();
  assert.equal(requests.length,2);
  assert.equal(requests[1].value,false);
  assert.equal(ui.count,6);
  requests[1].reject(Object.assign(new Error("denied"),{status:403}));
  await frame();
  assert.deepEqual(ui,{liked:true,count:7,pending:false});
  assert.equal(errors.length,1);
});

test("newer remote counts win over late responses and detached views are silent",async () => {
  let finish;
  const {action,ui} = setup(()=>new Promise(resolve=>{finish=resolve;}));
  action.set();
  action.merge({likeCount:9,version:"2026-01-01T00:00:00.010Z"});
  finish({liked:true,likeCount:5,version:"2026-01-01T00:00:00Z"});
  await frame();
  assert.deepEqual(ui,{liked:true,count:9,pending:false});
  action.dispose();
  action.merge({likeCount:20,version:"2027"});
  assert.equal(ui.count,9);
});

test("offline clicks keep only the last intent until online and failed transport retries with backoff",async t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  let connected=false, calls=0;
  const {action,ui}=setup(async liked=>{
    if (++calls===1) throw new TypeError("offline");
    return {liked,likeCount:5};
  },()=>connected);
  action.set(); action.set(); action.set();
  assert.equal(calls,0);
  assert.equal(ui.pending,true);
  connected=true;
  action.resume(); await frame();
  assert.equal(calls,1);
  t.mock.timers.tick(601); await frame();
  assert.equal(calls,2);
  assert.equal(ui.pending,false);
});

test("private membership reaches only verified unexpired sessions and comments only reach the open discussion",()=>{
  const change={id:"n",saved:true,uid:"a",bookmarkCount:2};
  assert.deepEqual(visibleEvent(change,{uid:"a",until:2},1),{id:"n",saved:true,bookmarkCount:2});
  for(const sub of [{uid:"b",until:3},{uid:"a",until:1},{}])
    assert.deepEqual(visibleEvent(change,{...sub,cards:true,note:"n"},1),{id:"n",bookmarkCount:2});
  assert.equal(visibleEvent({id:"n",likeCount:3},{ids:["b"]},0),null);
  assert.equal(visibleEvent({id:"n",likeCount:3},{ids:["n"]},0).likeCount,3);
  assert.equal(visibleEvent({id:"n",comment:{}},{cards:true,note:"m"},0),null);
  assert.equal(connect(new Request("https://example.test",{headers:{Origin:"https://evil.test"}}),
    {ALLOWED_ORIGIN:"https://good.test"}).status,403);
});

test("hub delivers a single change to two devices without disclosing bookmark state to a third",async()=>{
  const sockets=["a","a","b"].map(uid=>({events:[],deserializeAttachment:()=>({
    uid,ready:true,cards:true,until:Date.now()+60000
  }),send(msg){this.events.push(JSON.parse(msg));}}));
  const hub=new LiveNotes({getWebSockets:()=>sockets},{});
  await hub.fetch(new Request("https://internal/change",{method:"POST",body:JSON.stringify({uid:"a",saved:true,id:"n"})}));
  assert.deepEqual(sockets.map(s=>s.events[0].saved),[true,true,undefined]);
});

test("visibility and disconnects release the one subscription, resume once, and ignore old messages",()=>{
  const sockets=[], events=[], host=new EventTarget(),page=new EventTarget();
  host.navigator={onLine:true};
  host.WebSocket=class { constructor(){sockets.push(this);} close(){this.closed=true;} };
  const stop=subscribe({host,page,receive:e=>events.push(e.type)});
  const ready={data:'{"type":"ready"}'};
  sockets[0].onmessage(ready);
  page.hidden=true;page.dispatchEvent(new Event("visibilitychange"));
  assert.ok(sockets[0].closed);
  page.hidden=false;page.dispatchEvent(new Event("visibilitychange"));
  sockets[1].onmessage(ready);
  sockets[0].onmessage(ready);
  stop();host.dispatchEvent(new Event("online"));
  assert.ok(sockets[1].closed);
  assert.equal(sockets.length,2);
  assert.deepEqual(events,["resume"]);
});

test("in-flight GET sharing, user isolation and late cache invalidation",async t=>{
  const original=globalThis.localStorage;
  const storage=new Map();
  globalThis.localStorage={getItem:key=>storage.get(key),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)};
  t.after(()=>{globalThis.localStorage=original;delete globalThis.window;});
  globalThis.window={APP_CONFIG:{apiUrl:"https://local.test"}};
  const {apiRequest,invalidateReads,setStoredSession}=await import("../../js/modules/api.js");
  const replies=[];
  t.mock.method(globalThis,"fetch",()=>new Promise(resolve=>replies.push(data=>resolve(Response.json(data)))));
  const read=()=>apiRequest("/api/notes?limit=2");
  const a=read(),b=read();
  assert.equal(replies.length,1);
  invalidateReads();
  const c=read();
  replies[1]([2]);await c;
  replies[0]([1]);await Promise.all([a,b]);
  assert.deepEqual(await read(),[2]);
  setStoredSession("a");
  const x=read();setStoredSession("b");
  const y=read();assert.equal(replies.length,4);
  replies[2]([]);replies[3]([]);
  await Promise.all([x,y]);
});
