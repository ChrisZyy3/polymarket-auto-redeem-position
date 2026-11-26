import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {getPortfolioChartViewport,formatPortfolioAxisMoney} from "../lib/portfolio-chart-layout";
test("responsive chart geometry preserves readable mobile labels",()=>{
 const mobile=getPortfolioChartViewport(312,200),desktop=getPortfolioChartViewport(860,260);
 assert.equal(mobile.width,312);assert.equal(mobile.height,200);assert.equal(mobile.compact,true);
 assert.equal(desktop.compact,false);assert.ok(mobile.width-mobile.padding.left-mobile.padding.right>100);
 assert.equal(getPortfolioChartViewport(0,0).width,800);
 assert.match(formatPortfolioAxisMoney(123456,true),/123.*K/);
 assert.equal(formatPortfolioAxisMoney(123456,false),"$123,456.00");
});
test("overview emphasizes value and APR; sticky table stays one table",()=>{
 const page=readFileSync("app/page.tsx","utf8"),css=readFileSync("app/globals.css","utf8");
 const kpi=page.slice(page.indexOf('<section className="ui-kpi-grid"'),page.indexOf('<section className="ui-history-grid"'));
 assert.equal((kpi.match(/\n\s+primary\n/g)??[]).length,2);
 assert.deepEqual([...kpi.matchAll(/label=\{isEnglish \? "([^"]+)"/g)].map(match=>match[1]), ["Total portfolio value","Available balance","Position value","Weighted combined hold APR"]);
 assert.match(page,/ui-table-viewport/);assert.match(css,/position:sticky; top:0/);
 assert.equal((page.match(/<table\b/g)??[]).length,1);
});
test("estimated proceeds never bypass SELL safety",()=>{
 const review=readFileSync("app/components/manual-sell-review.tsx","utf8");
 assert.match(review,/ui-ticket-proceeds/);assert.match(review,/按限价全部成交估算，未扣费用/);
 assert.match(review,/disabled=\{!signReady\}/);assert.match(review,/fresh.checks.ordersCoverageVerified/);
 assert.match(review,/final.checks.settlementDateVerified/);
 assert.doesNotMatch(review,/type="checkbox"|setCoverage|setSettlementDates/);
 assert.equal((review.match(/onClick=\{\(\)=>void execute\(\)\}/g)??[]).length,1);
 assert.equal((review.match(/client\.sign\(/g)??[]).length,1);
 assert.equal((review.match(/client\.post\(/g)??[]).length,1);
});
