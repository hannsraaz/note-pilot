import test from "node:test";
import assert from "node:assert/strict";
import {fileURLToPath} from "node:url";

test("local Worker upgrades sockets, verifies identity and pushes a committed save across devices", {
  skip:process.env.PILOT_LIVE_TEST !== "1", timeout:20000
}, async t => {
  const {Miniflare,Response:Reply}=await import("miniflare");
  const until=Math.floor(Date.now()/1000)+300;
  const ticket="fixture."+Buffer.from(JSON.stringify({exp:until})).toString("base64url")+".test";
  let commits=0;
  const mf=new Miniflare({
    modules:true, modulesRules:[{type:"ESModule",include:["**/*.js"]}], scriptPath:fileURLToPath(new URL("../src/index.js",import.meta.url)),
    compatibilityDate:"2024-04-03", durableObjects:{LIVE:{className:"LiveNotes",useSQLite:true}},
    bindings:{FIREBASE_API_KEY:"demo",FIREBASE_PROJECT_ID:"demo-pilot",ALLOWED_ORIGIN:"https://local.test"},
    outboundService:async req=>{
      const path=new URL(req.url).pathname;
      const reply=(data,status=200)=>new Reply(JSON.stringify(data),{status});
      if(path.endsWith("accounts:lookup"))return (await req.json()).idToken===ticket?
        reply({users:[{localId:"alice"}]}):reply({},401);
      if(path.endsWith("/notes/n"))return reply({updateTime:"v1",fields:{bookmarkCount:{integerValue:"0"}}});
      if(path.endsWith("/savedNotes/n"))return reply({},404);
      if(path.endsWith(":commit")){commits++;return reply({writeResults:[{},{updateTime:"v2"}]});}
      return reply({},500);
    }
  });
  t.after(()=>mf.dispose());
  const once=socket=>new Promise(resolve=>socket.addEventListener("message",e=>resolve(JSON.parse(e.data)),{once:true}));
  async function device(token){
    const {webSocket}=await mf.dispatchFetch("https://local.test/api/live",{headers:{Upgrade:"websocket"}});
    webSocket.accept();
    const hello=once(webSocket);
    webSocket.send(JSON.stringify({token,note:"n"}));
    assert.equal((await hello).type,"ready");
    return webSocket;
  }
  const devices=await Promise.all([device(ticket),device(ticket),device("")]);
  const messages=Promise.all(devices.map(once));
  const start=performance.now();
  const res=await mf.dispatchFetch("https://local.test/api/notes/n/save",{
    method:"POST",headers:{Authorization:"Bearer "+ticket},body:JSON.stringify({saved:true})
  });
  assert.equal(res.status,200,await res.text());
  const result=await messages;
  t.diagnostic("Local Worker request to 3 socket deliveries (mock Firestore): "+(performance.now()-start).toFixed(1)+" ms");
  assert.equal(commits,1);
  assert.deepEqual(result.map(event=>event.saved),[true,true,undefined]);
  assert.ok(result.every(event=>event.bookmarkCount===1 && !("uid" in event)));
  devices.forEach(socket=>socket.close(1000));
});
