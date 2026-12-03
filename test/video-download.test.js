import test from "node:test";
import assert from "node:assert/strict";
import {watermarkArgs} from "../src/video-download.js";
test("watermark preserves optional audio and exports H.264 MP4",()=>{
 const args=watermarkArgs("input.mp4","output.mp4");
 assert.ok(args.includes("0:a:0?"));
 assert.ok(args.includes("libx264"));
 assert.ok(args.includes("+faststart"));
 const filter=args[args.indexOf("-filter_complex")+1];
 assert.match(filter,/scale2ref/);
 assert.match(filter,/overlay=x=/);
 assert.equal(args.at(-1),"output.mp4");
});
