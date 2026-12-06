// Code-only production deploy. No credentials are read until the deploy job.
import {readFile,readdir} from "node:fs/promises";
import {fileURLToPath,pathToFileURL} from "node:url";
import {resolve} from "node:path";
const root=fileURLToPath(new URL("../workers/wallet-monitor/",import.meta.url));
const WORKER="polymarket-wallet-monitor", HEALTH="https://polymarket-wallet-monitor.chriszyy3.workers.dev/health";
const requiredSecrets=["MONITOR_SECRET","POSITION_READER_TOKEN","PUSH_URL"];
const fail=message=>{throw new Error(message)};
const sorted=a=>[...a].sort();
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==="object"?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;

export async function loadRelease(dir=root){
 const config=JSON.parse(await readFile(resolve(dir,"wrangler.json"),"utf8"));
 if(config.name!==WORKER||config.main!=="worker.mjs")fail("Unexpected Worker or entry point");
 const names=(await readdir(dir)).filter(n=>/^[a-z0-9-]+\.mjs$/.test(n)&&!/^test(?:-|\.mjs$)/.test(n));
 const available=new Set(names),modules=new Map();
 // Match static relative imports and exports, plus literal dynamic imports.
 async function visit(name){
  if(modules.has(name))return;
  if(!available.has(name))fail("Missing runtime module: "+name);
  const source=await readFile(resolve(dir,name),"utf8");
  modules.set(name,source);
  for(const m of source.matchAll(/(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)(["'])(\.\/[a-z0-9-]+\.mjs)\1/g))await visit(m[2].slice(2));
 }
 await visit(config.main);
 return {config,modules};
}
export function parseModules(raw){
 const match=/^--([^\r\n]+)\r\n/.exec(raw);
 if(!match)fail("Unexpected Worker download format");
 const result=new Map(),boundary="--"+match[1];
 for(const part of raw.split(boundary)){
  if(!part.includes("Content-Disposition:"))continue;
  const i=part.indexOf("\r\n\r\n"),name=/\bname="([^"]+)"/.exec(part.slice(0,i))?.[1];
  if(i<0||!name||result.has(name))fail("Invalid downloaded module");
  result.set(name,part.slice(i+4).replace(/\r\n$/,""));
 }
 if(!result.has("worker.mjs"))fail("Missing downloaded entry point");
 return result;
}
export function sameModules(a,b){return a.size===b.size&&[...a].every(([n,s])=>b.get(n)===s)}
export function verifyConfig(config,settings,schedules){
 if(!equal(sorted(schedules.map(x=>x.cron)),sorted(config.triggers?.crons??[])))fail("Cron configuration drift");
 if(settings.compatibility_date!==config.compatibility_date||!equal(sorted(settings.compatibility_flags??[]),sorted(config.compatibility_flags??[])))fail("Compatibility configuration drift");
 if(settings.observability?.enabled!==config.observability?.enabled)fail("Observability configuration drift");
 const b=settings.bindings??[], names=b.map(x=>x.name);
 if(new Set(names).size!==names.length)fail("Duplicate production bindings");
 for(const name of requiredSecrets)if(!b.some(x=>x.name===name&&x.type==="secret_text"))fail("Required secret binding missing: "+name);
 const expected=config.durable_objects?.bindings??[],actual=b.filter(x=>x.type==="durable_object_namespace");
 if(expected.length!==actual.length||expected.some(x=>!actual.some(y=>x.name===y.name&&x.class_name===y.class_name&&y.namespace_id)))fail("Durable Object configuration drift");
 if(!equal(canonical(config.migrations),[{new_sqlite_classes:["WalletMonitor"],tag:"v1"}]))fail("Migration change requires operator review");
 const vars=Object.fromEntries(b.filter(x=>x.type==="plain_text").map(x=>[x.name,x.text]));
 if(!equal(canonical(vars),canonical(config.vars??{})))fail("Production text variables differ from repository; review manually");
 if(b.some(x=>!["plain_text","secret_text","durable_object_namespace"].includes(x.type)))fail("Unreviewed binding type");
}
export function makeForm(settings,modules,sha){
 if(!/^[a-f0-9]{40}$/.test(sha))fail("Expected a full Git commit SHA");
 const metadata={main_module:"worker.mjs",bindings:settings.bindings.map(b=>({name:b.name,type:"inherit"})),
  compatibility_date:settings.compatibility_date,compatibility_flags:settings.compatibility_flags,
  observability:settings.observability,usage_model:settings.usage_model,logpush:settings.logpush,
  tail_consumers:settings.tail_consumers,tags:settings.tags,
  annotations:{"workers/message":"GitHub main "+sha,"workers/tag":"git-"+sha}};
 const form=new FormData();form.append("metadata",new Blob([JSON.stringify(metadata)],{type:"application/json"}));
 for(const [name,source] of modules)form.append(name,new Blob([source],{type:"application/javascript+module"}),name);
 return form;
}
const fingerprint=s=>canonical({bindings:s.bindings.map(b=>({name:b.name,type:b.type,text:b.type==="plain_text"?b.text:undefined,class_name:b.class_name,namespace_id:b.namespace_id})).sort((a,b)=>a.name.localeCompare(b.name)),compatibility_date:s.compatibility_date,compatibility_flags:s.compatibility_flags,observability:s.observability,usage_model:s.usage_model,logpush:s.logpush,tail_consumers:s.tail_consumers,tags:s.tags,placement:s.placement});
export async function deploy({release,account,token,sha,fetcher=fetch,assertCurrent=async()=>{},pause=ms=>new Promise(r=>setTimeout(r,ms))}){
 if(!/^[a-f0-9]{32}$/.test(account??"")||!token||!/^[a-f0-9]{40}$/.test(sha??""))fail("Configure CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN before deployment");
 const base="https://api.cloudflare.com/client/v4/accounts/"+account+"/workers/scripts/"+WORKER;
 async function request(path="",method="GET",body){
  const r=await fetcher(base+path,{method,body,headers:{authorization:"Bearer "+token},redirect:"error",signal:AbortSignal.timeout(60000)});
  if(!r.ok)fail("Cloudflare "+method+" "+(path||"/script")+" HTTP "+r.status);
  if(method==="GET"&&!path)return parseModules(await r.text());
  const j=await r.json();if(j.success!==true)fail("Cloudflare API rejected "+method+" "+path);return j.result;
 }
 async function active(){
  const d=(await request("/deployments")).deployments?.[0],v=(await request("/versions?per_page=2&page=1")).items?.[0];
  if(!d||d.versions?.length!==1||d.versions[0].percentage!==100||d.versions[0].version_id!==v?.id)fail("Production/latest upload mismatch or gradual deployment; review manually");
  return v.id;
 }
 const old=await active(),settings=await request("/settings"),schedules=(await request("/schedules")).schedules;
 verifyConfig(release.config,settings,schedules);
 const live=await request();
 let changed=false;
 if(!sameModules(live,release.modules)){
  await assertCurrent();
  if(await active()!==old)fail("Production version changed during preflight");
  // The existing bindings are inherited; never send a migration or secret value.
  await request("","PUT",makeForm(settings,release.modules,sha));
  changed=true;
  const newVersion=await active();
  if(newVersion===old)fail("Cloudflare did not activate a new version");
  const after=await request("/settings");
  verifyConfig(release.config,after,(await request("/schedules")).schedules);
  if(!equal(fingerprint(settings),fingerprint(after)))fail("Production binding/settings changed; operator review required");
  if(!sameModules(await request(),release.modules))fail("Published source differs from tested commit");
  console.log("Production version verified: "+newVersion);
 }else console.log("Production source already matches tested commit; no upload needed");
 // No automatic rollback or poll/test endpoint: only the public read-only health check.
 for(let i=0;i<12;i++){
  try{
   const r=await fetcher(HEALTH,{redirect:"error",cache:"no-store",signal:AbortSignal.timeout(10000)});
   if(r.ok){const j=await r.json();if(j.ok===true&&j.checked===release.config.vars.WALLET_ADDRESSES.split(",").length){console.log("Health verified; wallets="+j.checked);return {changed,healthy:true}}}
  }catch{/* transient errors are retried without logging response contents */}
  if(i<11)await pause(30000);
 }
 fail("Production health check did not recover; inspect the prior version and logs");
}
async function main(){
 const release=await loadRelease();
 if(process.argv.includes("--check")){console.log("Release modules: "+sorted(release.modules.keys()).join(", "));return;}
 const sha=process.env.GITHUB_SHA;
 if(process.env.GITHUB_REF!=="refs/heads/main")fail("Only main may deploy");
 const assertCurrent=async()=>{
  const r=await fetch("https://api.github.com/repos/ChrisZyy3/polymarket-auto-redeem-position/git/ref/heads/main",{headers:{accept:"application/vnd.github+json"},redirect:"error",signal:AbortSignal.timeout(10000)});
  if(!r.ok||(await r.json()).object?.sha!==sha)fail("Main advanced or could not be verified; use newest tested run");
 };
 await assertCurrent();
 await deploy({release,account:process.env.CLOUDFLARE_ACCOUNT_ID,token:process.env.CLOUDFLARE_API_TOKEN,sha,assertCurrent});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(e=>{console.error("Deployment stopped: "+e.message);process.exitCode=1});
