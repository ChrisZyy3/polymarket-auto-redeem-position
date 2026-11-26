import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read=(path:string)=>readFileSync(path,"utf8");
test("dashboard themes share semantic tokens and the shell has no hardcoded dark mode",()=>{
 const css=read("app/globals.css"),layout=read("app/layout.tsx"),page=read("app/page.tsx"),toggle=read("app/components/theme-switch.tsx");
 assert.match(css,/:root\[data-theme="light"\]/);
 assert.match(css,/:root\[data-theme="dark"\]/);
 for (const token of ["canvas","surface","foreground","muted","line","primary","on-primary","chart","overlay"])
   assert.ok((css.match(new RegExp("--ui-"+token+":","g"))??[]).length>=2,token);
 assert.match(layout,/suppressHydrationWarning/);
 assert.match(layout,/poly:dashboard:theme:v1/);
 assert.match(toggle,/poly:dashboard:theme:v1/);
 assert.match(toggle,/localStorage.setItem\(KEY, next\)/);
 assert.match(page,/<ThemeSwitch language=\{language\}/);
 assert.doesNotMatch(page,/bg-clip-text text-\[/);
});
test("review checkboxes are replaced by verified status without removing signature guards",()=>{
 const review=read("app/components/manual-sell-review.tsx");
 assert.doesNotMatch(review,/type="checkbox"|setCoverage|setSettlementDates/);
 assert.match(review,/自动安全核验 · 无需勾选/);
 assert.match(review,/fresh.checks.ordersCoverageVerified/);
 assert.match(review,/final.checks.settlementDateVerified/);
 assert.match(review,/client.sign\(/);
 assert.match(review,/client.post\(signed\)/);
 assert.match(review,/disabled=\{!signReady\}/);
});
