import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=(p:string)=>readFileSync(p,"utf8");
test("grouped dashboard layout, font scale and view-only table density",()=>{
 const page=read("app/page.tsx"),css=read("app/globals.css");
 for(const name of ["ui-page-header","ui-account-grid","ui-kpi-grid","ui-history-grid","ui-position-workspace"]){assert.ok(page.includes(name));assert.ok(css.includes("."+name));}
 assert.match(page,/<WalletConnectPanel language=\{language\} embedded/);
 assert.match(page,/data-density=\{tableDensity\}/);
 assert.match(page,/poly:dashboard:density:v1/);
 assert.match(css,/font-variant-numeric: tabular-nums lining-nums/);
 assert.match(css,/ui-positions-table\[data-density="compact"\]/);
 assert.equal((page.match(/<table\b/g)??[]).length,1);
});
test("SELL uses full title and streamlined guarded order ticket",()=>{
 const row=read("app/components/sell-plan-row.tsx"),review=read("app/components/manual-sell-review.tsx");
 assert.match(row,/<MarketTitle/);assert.match(review,/ui-ticket-grid/);assert.match(review,/ui-ticket-diagnostics/);
 assert.match(review,/disabled=\{!signReady\}/);assert.match(review,/client.sign\(/);assert.match(review,/client.post\(signed\)/);
 assert.doesNotMatch(review,/type="checkbox"|setCoverage|setSettlementDates/);
});
