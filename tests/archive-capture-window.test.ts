import assert from "node:assert/strict";
import test from "node:test";
import {archiveCapturePhase} from "../lib/archive-capture-window";
test("early delayed GitHub jobs do not capture or fall back",()=>{
 assert.equal(archiveCapturePhase(new Date("2026-12-05T23:59:59Z")),"not_due");
 assert.equal(archiveCapturePhase(new Date("2026-12-06T00:00:00Z")),"mirror_only");
 assert.equal(archiveCapturePhase(new Date("2026-12-06T01:29:59Z")),"mirror_only");
 assert.equal(archiveCapturePhase(new Date("2026-12-06T01:30:00Z")),"fallback");
});
