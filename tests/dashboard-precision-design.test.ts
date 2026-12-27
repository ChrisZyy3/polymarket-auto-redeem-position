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

test("performance metrics span the page above the initially collapsed chart",()=>{
 const page=read("app/page.tsx"),css=read("app/globals.css"),chart=read("app/components/portfolio-history-chart.tsx");
 const start=page.indexOf('<section className="ui-history-grid"');
 const end=page.indexOf('</section>',start);
 const history=page.slice(start,end);
 assert.ok(start>=0&&end>start);
 assert.equal((history.match(/<HistoryMetric\b/g)??[]).length,4);
 assert.ok(history.indexOf('className="ui-history-metrics')<history.indexOf('<PortfolioHistoryChart'));
 assert.match(history,/id="performance-summary-title" className="sr-only"/);
 assert.match(css,/\.ui-history-grid \{ display: grid; grid-template-columns: minmax\(0,1fr\);/);
 assert.match(css,/\.ui-history-metrics \{ display: grid; grid-template-columns: repeat\(4,minmax\(0,1fr\)\);/);
 assert.match(css,/@media \(max-width: 1023px\) \{\s*\.ui-history-metrics \{ grid-template-columns: repeat\(2,minmax\(0,1fr\)\);/);
 assert.match(css,/@media \(max-width: 379px\) \{\s*\.ui-history-metrics \{ grid-template-columns: minmax\(0,1fr\);/);
 assert.match(history,/firstDayLabel/);assert.match(history,/较昨日变化/);assert.match(history,/metrics.change1d/);
 assert.match(chart,/\[isExpanded, setIsExpanded\] = useCardExpanded\(cardId,false\)/);
});

test("KPI descriptions remain closed initially and cannot overlay the amount in their own card",()=>{
 const page=read("app/page.tsx"),css=read("app/globals.css");
 const card=read("app/components/summary-card.tsx");
 assert.match(card,/<details className="ui-kpi-info shrink-0"/);
 assert.doesNotMatch(card,/<details[^>]*\sopen(?:\s|=|>)/);
 assert.match(card,/onBlur=/);assert.match(card,/event.key === "Escape"/);
 assert.match(card,/className="ui-number ui-kpi-value">\{value\}/);
 assert.match(page,/formatUsd\(data\?\.summary.availableBalance\)/);
 assert.match(css,/\.ui-kpi-info:not\(\[open\]\) > \.ui-kpi-tooltip \{ display: none; \}/);
 assert.match(css,/\.ui-kpi-tooltip \{[^}]*bottom: calc\(100% \+ 6px\); top: auto;/);
});

test("portfolio hierarchy emphasizes total value and APR while other workspaces retain shared metrics",()=>{
 const page=read("app/page.tsx"),css=read("app/globals.css");
 assert.doesNotMatch(page,/AutoFitValue|const baseSize = primary/);
 assert.match(css,/\.ui-kpi-value \{[^}]*font-size: var\(--ui-kpi-font-size\); font-weight: 600;/);
 assert.match(css,/\.ui-portfolio-dashboard \.ui-kpi-cell\[data-primary="true"\] \.ui-kpi-value \{[^}]*font-size: clamp/);
 assert.match(page,/ui-portfolio-dashboard/);
 assert.match(read("app/accounts/page.tsx"),/ui-portfolio-dashboard/);
 assert.match(page,/className="ui-setting-details"/);
 assert.doesNotMatch(page,/className="ui-eyebrow mb-2"/);
 assert.match(css,/--ui-kpi-font-size: clamp\(20px, 2\.2vw, 28px\)/);
 assert.match(css,/--ui-kpi-font-size: clamp\(18px, 5\.5vw, 24px\)/);
 assert.match(css,/\.ui-kpi-cell \{[^}]*justify-content:space-between/);
 assert.match(page,/const positionWeight = totalAssetValue !== null[^\n]*: null;/);
 assert.match(page,/cashBalanceUnavailable &&/);
 assert.match(page,/链上余额暂不可用/);
});
