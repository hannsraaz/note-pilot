import test from "node:test";
import assert from "node:assert/strict";
import { setEngagement, addComment, deleteComment, recordDownload, toFirestoreFields } from "../src/firebase.js";

// Only sends synthetic identities to the loopback emulator.
test("emulator: concurrent memberships, comments, download transforms and rules", {
  skip: process.env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:8794"
}, async t => {
  const env = { FIREBASE_PROJECT_ID: "demo-pilot", FIREBASE_API_KEY: "demo" };
  const local = "http://127.0.0.1:8794";
  const base = local + "/v1/projects/demo-pilot/databases/(default)/documents/";
  const id = crypto.randomUUID();
  const token = sub => [ { alg: "none" }, { sub, user_id: sub, aud: "demo-pilot",
    exp: Math.floor(Date.now()/1000)+3600, iat: Math.floor(Date.now()/1000), firebase: { sign_in_provider: "custom" } }
  ].map(x => Buffer.from(JSON.stringify(x)).toString("base64url")).join(".") + ".";
  const send = globalThis.fetch;
  t.mock.method(globalThis, "fetch", (url, opts) => {
    assert.ok(url.startsWith("https://firestore.googleapis.com/"));
    return send(url.replace("https://firestore.googleapis.com", local), opts);
  });
  const patch = (path, fields) => send(base + path, {method:"PATCH",headers:{
    Authorization:"Bearer "+token("alice"), "Content-Type":"application/json"
  }, body: JSON.stringify({fields:toFirestoreFields(fields)})});
  const fields = { uploaderId:"alice", title:"Fixture", likeCount:0, bookmarkCount:0, downloadCount:0, commentCount:0 };
  const path = "notes/"+id;
  const create = await patch(path,fields);
  assert.equal(create.status,200,await create.text());
  assert.equal((await patch(path,{...fields,likeCount:1})).status,403);
  assert.equal((await patch("users/alice/likedNotes/"+id,{noteId:id})).status,403);
  const change = (uid, add, key="liked") => setEngagement(id,uid,env,token(uid),key,add);
  const read = async field => Number((await (await send(base+path)).json()).fields[field].integerValue);
  await Promise.all(["alice","bob","alice","eve"].map(uid=>change(uid,true)));
  assert.equal(await read("likeCount"),3);
  await Promise.all([change("bob",false),change("bob",false),change("alice",true,"saved")]);
  assert.equal(await read("likeCount"),2);
  assert.equal(await read("bookmarkCount"),1);
  await change("alice",false,"saved");
  await change("alice",false,"saved");
  assert.equal(await read("bookmarkCount"),0);
  const times=[];
  for(let i=0;i<10;i++) {
    const started=performance.now();
    const update=await change("timing",i%2===0);
    assert.equal(update.changed,true);
    times.push(performance.now()-started);
  }
  times.sort((a,b)=>a-b);
  t.diagnostic("10 loopback Firestore changes excluding Auth: median " +
    ((times[4]+times[5])/2).toFixed(1)+" ms, max "+times[9].toFixed(1)+" ms");
  const cid = crypto.randomUUID();
  const post = () => addComment(id,"hello",{uid:"bob"},env,token("bob"),cid);
  await Promise.all([post(),post()]);
  assert.equal(await read("commentCount"),1);
  await assert.rejects(deleteComment(id,cid,"eve",env,false,token("eve")),{status:403});
  await deleteComment(id,cid,"alice",env,false,token("alice"));
  assert.equal(await read("commentCount"),0);
  await Promise.all([recordDownload(id,env),recordDownload(id,env)]);
  assert.equal(await read("downloadCount"),2);
});
