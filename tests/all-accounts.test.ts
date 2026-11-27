import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import {aggregateCompleteHistory} from "../lib/aggregate-history";
import {trackedPortfolioAccounts} from "../lib/tracked-accounts";
import type {PortfolioSnapshot} from "../lib/portfolio-history";
const a="0x1111111111111111111111111111111111111111",b="0x2222222222222222222222222222222222222222";
const snap=(address:string,recordedAt:string,totalBalance:number):PortfolioSnapshot=>({address,recordedAt,totalBalance,positionsValue:totalBalance,availableBalance:0,positionCount:1});
test("aggregate history only uses common Beijing days and latest per account",()=>{
 const rows=[snap(a,"2026-11-25T16:15:00Z",10),snap(a,"2026-11-25T17:15:00Z",12),snap(b,"2026-11-26T04:00:00Z",20),snap(a,"2026-11-27T01:00:00Z",14)];
 const combined=aggregateCompleteHistory(rows,[a,b]);
 assert.equal(combined.length,1);assert.equal(combined[0].totalBalance,32);assert.equal(combined[0].recordedAt,"2026-11-26T04:00:00.000Z");
 assert.equal(trackedPortfolioAccounts("").length,3);
 assert.deepEqual(trackedPortfolioAccounts(a+","+a+","+b),[a,b]);
});
test("All Accounts never exposes signing or partial aggregate totals",()=>{
 const page=readFileSync("app/accounts/page.tsx","utf8");
 assert.match(page,/complete\?aggregatePortfolios/);
 assert.match(page,/for\(const \[index,address\] of list\.addresses\.entries\(\)\)/);
 assert.match(page,/p.proxyWallet.toLowerCase\(\)\+":"\+p.asset/);
 assert.doesNotMatch(page,/ManualSellReview|BrowserClobPanel|createSafeSellClient|client\.sign\(|client\.post\(/);
 const main=readFileSync("app/page.tsx","utf8");
 assert.match(main,/tradeMode==="yield"\?filterPortfolioPositions/);
 assert.match(main,/data: filteredPositions/);
 assert.match(main,/href="\/accounts"/);
});
