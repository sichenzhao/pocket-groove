const assert=require("node:assert/strict");
const {parseMidi,writeMidi}=require("../web/midi.js");
const original=[{time:0,note:36,velocity:100},{time:0.123,note:42,velocity:45},{time:1.4,note:38,velocity:115},{time:1.4,note:47,velocity:95}];
const parsed=parseMidi(writeMidi(original));
assert.equal(parsed.notes.length,original.length);
for(let i=0;i<parsed.notes.length;i++){
 assert.equal(parsed.notes[i].note,original[i].note);
 assert.equal(parsed.notes[i].velocity,original[i].velocity);
 assert.ok(Math.abs(parsed.notes[i].time-original[i].time)<=.001);
}
assert.throws(()=>parseMidi(new Uint8Array([1,2,3])));
console.log("MIDI import/export round trip passed");
