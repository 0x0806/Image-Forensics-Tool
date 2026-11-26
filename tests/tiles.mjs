import fs from 'fs'; import vm from 'vm';
for (const f of ['util.js','parsers.js','analyses.js']) vm.runInThisContext(fs.readFileSync('/home/bug/tools/Image-Forensics-Tool/js/'+f,'utf8'));
const b = fs.readFileSync(process.argv[2]); const w=b.readUInt32LE(0),h=b.readUInt32LE(4);
const img={width:w,height:h,data:new Uint8ClampedArray(b.buffer,b.byteOffset+8,w*h*4)}; const g=FX.toGray(img);
const [rx,ry,rw,rh]=JSON.parse(process.argv[3]); const T=64;
for (let ty=0;ty<Math.floor(h/T);ty++){ let line='';
 for(let tx=0;tx<Math.floor(w/T);tx++){ const ax=FX.gridAxis(g,w,tx*T,ty*T,T,T,false), ay=FX.gridAxis(g,w,tx*T,ty*T,T,T,true);
  const inside = tx*T>=rx && (tx+1)*T<=rx+rw && ty*T>=ry && (ty+1)*T<=ry+rh;
  line += (inside?'[':' ')+ax.best+ay.best+(ax.z>4&&ay.z>4?'+':'.')+(inside?']':' ');
  if(inside) console.error(`tile ${tx},${ty} x: best ${ax.best} z ${ax.z.toFixed(1)} prof ${ax.profile.map(v=>v.toFixed(2)).join(' ')} | y: best ${ay.best} z ${ay.z.toFixed(1)} prof ${ay.profile.map(v=>v.toFixed(2)).join(' ')}`);
 } console.log(line);}
