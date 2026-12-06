import test from "node:test";
import assert from "node:assert/strict";
import {loadRelease,parseModules,sameModules,verifyConfig,makeForm,deploy} from "./deploy-wallet-monitor.mjs";
const release=await loadRelease();
const sha="a".repeat(40),account="b".repeat(32),token="test-token";
const settings={compatibility_date:release.config.compatibility_date,compatibility_flags:[],observability:{enabled:true},usage_model:"standard",bindings:[
 ...Object.entries(release.config.vars).map(([name,text])=>({name,text,type:"plain_text"})),
 ...["MONITOR_SECRET","POSITION_READER_TOKEN","PUSH_URL"].map(name=>({name,type:"secret_text"})),
 {name:"MONITOR",type:"durable_object_namespace",class_name:"WalletMonitor",namespace_id:"existing-namespace"}
]};
const schedules=[{cron:"*/5 * * * *"}];
const encode=modules=>[...modules].map(([n,s])=>'--boundary\r\nContent-Disposition: form-data; name="'+n+'"\r\n\r\n'+s+'\r\n').join("")+"--boundary--\r\n";
const json=result=>Response.json({success:true,result});
test("release graph excludes tests and includes digest, ledger and entrypoint",()=>{
 assert.ok(release.modules.has("asset-digest.mjs"));assert.ok(release.modules.has("cash-flow-ledger.mjs"));
 assert.ok(release.modules.has("worker.mjs"));assert.ok([...release.modules.keys()].every(n=>!n.startsWith("test")));
 assert.ok(sameModules(parseModules(encode(release.modules)),release.modules));
});
test("configuration drift blocks deploy; multipart inherits bindings without migration or secrets",async()=>{
 verifyConfig(release.config,settings,schedules);
 assert.throws(()=>verifyConfig(release.config,settings,[{cron:"*/15 * * * *"}]),/Cron/);
 assert.throws(()=>verifyConfig(release.config,{...settings,bindings:settings.bindings.filter(b=>b.name!=="PUSH_URL")},schedules),/secret/);
 const changed=structuredClone(settings);changed.bindings.find(b=>b.name==="MIN_POSITION_USD").text="99";
 assert.throws(()=>verifyConfig(release.config,changed,schedules),/text variables/);
 const form=makeForm(settings,release.modules,sha);
 const meta=JSON.parse(await form.get("metadata").text());
 assert.equal(meta.migrations,undefined);assert.equal(meta.bindings.length,settings.bindings.length);
 assert.ok(meta.bindings.every(b=>b.type==="inherit"&&Object.keys(b).length===2));
 assert.equal(meta.annotations["workers/tag"],"git-"+sha);
});
function fixture({already=false,badHealth=false,drift=false,race=false}={}){
 let active="old",writes=0,reads=0,live=new Map(release.modules);
 if(!already)live.set("asset-digest.mjs","previous");
 const fetcher=async(url,init)=>{
  if(url.endsWith("/health"))return Response.json({ok:!badHealth,checked:3},{status:badHealth?503:200});
  if(url.includes("/deployments")){reads++;if(race&&reads>1)active="other";return json({deployments:[{versions:[{percentage:100,version_id:active}]}]})}
  if(url.includes("/versions?"))return json({items:[{id:active}]});
  if(url.endsWith("/settings"))return json(drift?{...settings,compatibility_date:"2020-01-01"}:settings);
  if(url.endsWith("/schedules"))return json({schedules});
  if(init.method==="PUT"){writes++;active="new";live=new Map(release.modules);return json({id:"worker"})}
  return new Response(encode(live));
 };
 return {fetcher,writes:()=>writes};
}
test("changed code is uploaded once, verified and health checked; unchanged skips upload",async()=>{
 for(const already of [false,true]){
  const f=fixture({already});
  assert.deepEqual(await deploy({release,account,token,sha,fetcher:f.fetcher,pause:async()=>{}}),{changed:!already,healthy:true});
  assert.equal(f.writes(),already?0:1);
 }
});
test("drift, race, missing credentials stop before upload; unhealthy does not retry uploads",async()=>{
 for(const options of [{drift:true},{race:true}]){
  const f=fixture(options);await assert.rejects(deploy({release,account,token,sha,fetcher:f.fetcher,pause:async()=>{}}));assert.equal(f.writes(),0);
 }
 const f=fixture({badHealth:true});
 await assert.rejects(deploy({release,account,token:"",sha,fetcher:f.fetcher}),/Configure/);assert.equal(f.writes(),0);
 await assert.rejects(deploy({release,account,token,sha,fetcher:f.fetcher,pause:async()=>{}}),/health check/);assert.equal(f.writes(),1);
});
