import fs from 'fs'; import vm from 'vm';
for (const f of ['util.js','parsers.js','analyses.js']) vm.runInThisContext(fs.readFileSync('/home/bug/tools/Image-Forensics-Tool/js/'+f,'utf8'));
const truth = JSON.parse(fs.readFileSync('corpus2/truth.json'));
for (const f of fs.readdirSync('raw')) {
  const b = fs.readFileSync('raw/'+f); const w=b.readUInt32LE(0),h=b.readUInt32LE(4);
  const g=FX.toGray({width:w,height:h,data:new Uint8ClampedArray(b.buffer,b.byteOffset+8,w*h*4)});
  const bm=FX.blockMap(g,w,h,64); if(!bm) continue;
  const t=truth[f.replace('.rgba','')]; const r=t&&t.module==='splice'?t.rects[0]:null;
  const ins=[],outs=[]; for(const x of bm.tiles){ const inside=r&&x.tx*64>=r[0]&&(x.tx+1)*64<=r[0]+r[2]&&x.ty*64>=r[1]&&(x.ty+1)*64<=r[1]+r[3]; (inside?ins:outs).push(x.mismatch?1:0);}
  outs.sort((a,b)=>b-a);
  console.log(f.padEnd(34), 'present', bm.present, 'outside top5', outs.slice(0,5).map(v=>v).join(','), ins.length? 'INSIDE '+ins.map(v=>v).join(','):'' , 'mm', bm.mismatched.length, 'clu', bm.cluster, bm.clusterKey);
}
