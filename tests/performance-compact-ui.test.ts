import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
test("both wallet and aggregate share collapsed diagnostics with visible risk notice",()=>{
 const view=readFileSync("app/components/cash-flow-details.tsx","utf8");
 for(const p of ["app/page.tsx","app/accounts/page.tsx"])assert.match(readFileSync(p,"utf8"),/<CashFlowDetails /);
 assert.match(view,/<details className="ui-performance-details">/);
 assert.ok(!/<details[^>]*\bopen\b/.test(view));
 assert.match(view,/Latest valuation rejected; returns through/);
 assert.match(view,/Cash-flow discrepancy/);
 assert.match(view,/not independently reconciled/);
 assert.match(view,/\{alert&&<p role="status"/);
 assert.ok(view.indexOf('{alert&&')<view.indexOf('<details '));
});
