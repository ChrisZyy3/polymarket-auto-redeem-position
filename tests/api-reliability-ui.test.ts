import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
test("API diagnostics are passive and foldable; transaction paths do not use the reader",()=>{
 const read=(p:string)=>readFileSync(p,"utf8");
 const card=read("app/components/api-read-status.tsx"),route=read("app/api/api-health/route.ts"),positions=read("app/api/positions/route.ts");
 assert.match(card,/cardId="portfolio.api-health"/);assert.match(card,/defaultExpanded=\{false\}/);
 assert.match(card,/并非全局统计/);assert.doesNotMatch(card,/fetch\(/);
 assert.match(route,/publicApiHealth\(\)/);assert.doesNotMatch(route,/fetch\(|readPublicJson/);
 assert.match(positions,/fetchedAt:positionsReadStartedAt/);assert.match(positions,/rewardDeadline/);
 for(const path of ["lib/browser-clob.ts","lib/sell-snapshot.ts","lib/secure-sell-client.ts","app/components/manual-sell-review.tsx"])assert.doesNotMatch(read(path),/public-api-reader|readPublicJson/);
 const script=read("scripts/probe-api-user-agent.mjs");
 assert.match(script,/if\(await probe\("runtime-default",false\)\)/);assert.match(script,/limit:"1"/);assert.doesNotMatch(script,/Authorization|privateKey|postOrder/);
});
