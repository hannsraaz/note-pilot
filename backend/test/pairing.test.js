import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import {GooglePair} from '../src/pairing.js';

function fixture() {
  const objects = new Map();
  const env = {
    FIREBASE_API_KEY: 'fixture', GOOGLE_AUTH_CLIENT_ID: 'client',
    FIREBASE_PROJECT_ID: 'demo',
    GOOGLE_PAIR: {
      idFromName: code => code,
      get(code) {
        if (!objects.has(code)) objects.set(code,new GooglePair({},env));
        return {fetch: (url,init) => objects.get(code).fetch(new Request(url,init))};
      }
    }
  };
  return async (action,body={}) => {
    const req = new Request('https://test.invalid/api/auth/windows/'+action, {
      method:'POST', headers:{'cf-connecting-ip':'test-'+action}, body: JSON.stringify(body)
    });
    const res = await worker.fetch(req,env,{});
    assert.equal(res.headers.get("Cache-Control"),"no-store");
    return [res.status,await res.json()];
  };
}

function assertion(nonce) {
  const payload = {nonce,iss:"https://accounts.google.com",aud:"client",exp:Date.now()/1000+90};
  return "fixture."+Buffer.from(JSON.stringify(payload)).toString("base64url")+".fixture";
}

test("Windows approval requires Firebase verification and is redeemed only once by the initiating PC", async t=>{
  const call=fixture();
  const [,start]=await call("start");
  const {code}=start;
  assert.match(code,/^[A-HJ-NP-Z2-9]{10}$/);
  assert.equal((await call("poll",{code}))[0],410);
  const [,challenge]=await call("challenge",{code});
  assert.deepEqual(Object.keys(challenge),["nonce"]);
  let verified=false, count=0;
  t.mock.method(globalThis,"fetch",async (url,init)=>{
    if(String(url).includes("signInWithIdp")){
      count++;
      assert.equal(new URLSearchParams(JSON.parse(init.body).postBody).get("id_token"),assertionValue);
      if(!verified)return Response.json({error:{message:"denied"}},{status:400});
      return Response.json({idToken:"session",refreshToken:"refresh",localId:"uid",email:"test@example.invalid"});
    }
    return Response.json({}, {status:404});
  });
  const assertionValue=assertion(challenge.nonce);
  assert.equal((await call("approve",{code,idToken:assertion("unrelated")}))[0],401);
  assert.equal(count,0);
  const approval={code,idToken:assertionValue};
  assert.equal((await call("approve",approval))[0],401);
  assert.equal((await call("poll",start))[1].status,"pending");
  verified=true;
  const approvals=await Promise.all([call("approve",approval),call("approve",approval)]);
  assert.deepEqual(approvals.map(x=>x[0]).sort(),[200,410]);
  assert.deepEqual(approvals.find(x=>x[0]===200)[1],{status:"approved"});
  assert.equal((await call("poll",{code,device:"wrong"}))[0],410);
  const results=await Promise.all([call("poll",start),call("poll",start)]);
  assert.deepEqual(results.map(x=>x[0]).sort(),[200,410]);
  assert.equal(results.find(x=>x[0]===200)[1].session.token,"session");
  assert.equal((await call("approve",approval))[0],410);
});

test("Cancellation and expiration invalidate a Windows challenge",async t=>{
  const call=fixture();
  const [,first]=await call("start");
  assert.equal((await call("cancel",{code:first.code}))[0],410);
  assert.equal((await call("cancel",first))[0],200);
  assert.equal((await call("challenge",first))[0],410);
  const [,next]=await call("start");
  const later=Date.now()+181000;
  t.mock.method(Date,"now",()=>later);
  assert.equal((await call("challenge",next))[0],410);
  assert.equal((await call("poll",next))[0],410);
});
