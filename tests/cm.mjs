import fs from 'fs'; import vm from 'vm';
for (const f of ['util.js','parsers.js','analyses.js']) vm.runInThisContext(fs.readFileSync('/home/bug/tools/Image-Forensics-Tool/js/'+f,'utf8'));
const f=process.argv[2], fac=+(process.argv[3]||1);
const b = fs.readFileSync('raw/'+f); let w=b.readUInt32LE(0),h=b.readUInt32LE(4);
let g=FX.toGray({width:w,height:h,data:new Uint8ClampedArray(b.buffer,b.byteOffset+8,w*h*4)});
if (fac>1){ const nw=Math.floor(w/fac), nh=Math.floor(h/fac); g=FX.resizePlane(g.subarray(0), w, h, nw, nh); w=nw; h=nh; }
const t0=Date.now(); const r=FX.copyMove(g,w,h,{block:8,similarity:0.95});
console.log(f,`${w}x${h}`,'blocks',r.blocks,'pairs',r.pairs,'cov',(r.coverage*100).toFixed(2),'shifts',JSON.stringify(r.shifts.slice(0,4)),'top',JSON.stringify(r.topShift),Date.now()-t0,'ms');
