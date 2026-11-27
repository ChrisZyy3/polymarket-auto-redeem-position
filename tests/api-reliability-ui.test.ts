import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync,existsSync} from "node:fs";
test("API diagnostics stay server-side and passive; transaction paths do not use the reader",()=>{
 const read=(p:string)=>readFileSync(p,"utf8");
 const page=read("app/page.tsx"),route=read("app/api/api-health/route.ts"),positions=read("app/api/positions/route.ts");
 assert.equal(existsSync("app/components/api-read-status.tsx"),false);
 assert.doesNotMatch(page,/ApiReadStatus|API health & data freshness|API 健康与数据新鲜度/);
 assert.match(page,/部分奖励资格未核实/);
 assert.match(page,/持仓读取始于/);
 assert.doesNotMatch(positions,/apiHealth:|publicApiHealth/);
 assert.match(route,/publicApiHealth\(\)/);assert.doesNotMatch(route,/fetch\(|readPublicJson/);
 assert.match(positions,/fetchedAt:positionsReadStartedAt/);assert.match(positions,/rewardDeadline/);
 for(const path of ["lib/browser-clob.ts","lib/sell-snapshot.ts","lib/secure-sell-client.ts","app/components/manual-sell-review.tsx"])assert.doesNotMatch(read(path),/public-api-reader|readPublicJson/);
 const script=read("scripts/probe-api-user-agent.mjs");
 assert.match(script,/if\(await probe\("runtime-default",false\)\)/);assert.match(script,/limit:"1"/);assert.doesNotMatch(script,/Authorization|privateKey|postOrder/);
});
