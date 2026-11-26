import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
test("diagnostics remain read-only and use wallet-scoped snapshots",()=>{
 const panel=readFileSync("app/components/order-intelligence-panel.tsx","utf8"),clob=readFileSync("app/components/browser-clob-panel.tsx","utf8");
 assert.doesNotMatch(panel,/client\.sign|client\.post|cancelOrder|createSafeSellClient/);
 assert.match(clob,/positionsAsOf,positionsWallet,wallet:profileAddress/);
 assert.match(clob,/orderCenterOpen\?analyzeOrders/);
 assert.match(clob,/snapshotIdentity===identity/);
 assert.match(clob,/orders:snapshotMatches\?orders:null/);
 assert.match(readFileSync("app/components/open-orders-table.tsx","utf8"),/\},\[orphanKey\]\)/);
 assert.match(clob,/intelligence\?\.ready\?currentOrders.length:"—"/);
 assert.match(panel,/不触发撤单或重新挂单/);
 assert.match(panel,/未覆盖份额/);
});
