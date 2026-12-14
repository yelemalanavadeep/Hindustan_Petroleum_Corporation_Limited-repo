// Builds and verifies the backup ZIP in the browser (no library, no paid service). Pure, so it is unit-tested.
const enc=new TextEncoder(),dec=new TextDecoder('utf-8',{ignoreBOM:true});
const TABLE=new Uint32Array(256).map((_,n)=>{let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0});
export const crc32=b=>{let c=~0;for(let i=0;i<b.length;i++)c=TABLE[(c^b[i])&255]^(c>>>8);return(~c)>>>0};
// text that a spreadsheet would run as a formula is prefixed with ' in the CSV (data.json keeps the exact value)
export const cell=v=>v===null||v===undefined?'':typeof v==='object'?JSON.stringify(v):typeof v==='string'&&/^[=+\-@\t\r]/.test(v)?"'"+v:String(v);
const q=s=>/[",\r\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;
const columns=rows=>[...new Set(rows.flatMap(r=>Object.keys(r)))];
export const toCSV=rows=>{const c=columns(rows);return c.length?[c,...rows.map(r=>c.map(k=>cell(r[k])))].map(l=>l.map(q).join(',')).join('\r\n')+'\r\n':''};
export function parseCSV(t){const out=[];let row=[],f='',inq=false;
 for(let i=0;i<t.length;i++){const ch=t[i];
  if(inq){if(ch!=='"')f+=ch;else if(t[i+1]==='"'){f+='"';i++}else inq=false}
  else if(ch==='"')inq=true;else if(ch===','){row.push(f);f=''}
  else if(ch==='\r'&&t[i+1]==='\n'){row.push(f);out.push(row);row=[];f='';i++}else f+=ch}
 return out}
export function zip(files){const parts=[],central=[];let off=0;
 for(const [name,text] of files){const n=enc.encode(name),d=enc.encode(text),crc=crc32(d);
  const h=new DataView(new ArrayBuffer(30));h.setUint32(0,0x04034b50,true);h.setUint16(4,20,true);h.setUint16(6,0x800,true);h.setUint16(12,33,true);h.setUint32(14,crc,true);h.setUint32(18,d.length,true);h.setUint32(22,d.length,true);h.setUint16(26,n.length,true);
  const c=new DataView(new ArrayBuffer(46));c.setUint32(0,0x02014b50,true);c.setUint16(4,20,true);c.setUint16(6,20,true);c.setUint16(8,0x800,true);c.setUint16(14,33,true);c.setUint32(16,crc,true);c.setUint32(20,d.length,true);c.setUint32(24,d.length,true);c.setUint16(28,n.length,true);c.setUint32(42,off,true);
  parts.push(new Uint8Array(h.buffer),n,d);central.push(new Uint8Array(c.buffer),n);off+=30+n.length+d.length}
 const size=central.reduce((s,a)=>s+a.length,0),e=new DataView(new ArrayBuffer(22));e.setUint32(0,0x06054b50,true);e.setUint16(8,files.length,true);e.setUint16(10,files.length,true);e.setUint32(12,size,true);e.setUint32(16,off,true);
 const all=[...parts,...central,new Uint8Array(e.buffer)],out=new Uint8Array(all.reduce((s,a)=>s+a.length,0));let p=0;for(const a of all){out.set(a,p);p+=a.length}return out}
export function unzip(b){const v=new DataView(b.buffer,b.byteOffset,b.byteLength),end=b.length-22;
 if(end<0||v.getUint32(end,true)!==0x06054b50)throw new Error('The backup file is damaged.');
 const files=new Map();let p=v.getUint32(end+16,true);
 for(let i=0;i<v.getUint16(end+10,true);i++){if(v.getUint32(p,true)!==0x02014b50)throw new Error('The backup file is damaged.');
  const crc=v.getUint32(p+16,true),len=v.getUint32(p+24,true),nl=v.getUint16(p+28,true),at=v.getUint32(p+42,true),name=dec.decode(b.subarray(p+46,p+46+nl));
  const start=at+30+v.getUint16(at+26,true)+v.getUint16(at+28,true),data=b.subarray(start,start+len);
  if(data.length!==len||crc32(data)!==crc)throw new Error('The backup file is damaged: '+name);
  files.set(name,dec.decode(data));p+=46+nl+v.getUint16(p+30,true)+v.getUint16(p+32,true)}
 return files}
const tables=r=>[...Object.entries(r.records),...Object.entries(r.reference)];
const json=r=>JSON.stringify({generatedAt:r.generatedAt,records:r.records,reference:r.reference});
export function buildBackup(r){
 const note='Backup created '+r.generatedAt+'\r\n\r\ncsv/ - one file per table, opens in Excel.\r\ndata.json - exact copy of every value, including receipt images.\r\n\r\n'+tables(r).map(([n,rows])=>n+': '+rows.length+' rows').join('\r\n')+'\r\n';
 return zip([['README.txt',note],['data.json',json(r)],...tables(r).map(([n,rows])=>['csv/'+n+'.csv','\ufeff'+toCSV(rows)])])}
/** Reads the finished file back and compares it with what the server sent. Throws if anything is missing or different. */
export function verifyBackup(bytes,r){
 const bad=w=>{throw new Error('Backup verification failed ('+w+'). Nothing was deleted.')};
 if(!r?.records||!r.reference||!r.counts)bad('incomplete response');
 for(const [n,c] of Object.entries(r.counts))if(r.records[n]?.length!==c)bad(n+' count');
 const files=unzip(bytes);if(files.get('data.json')!==json(r))bad('data.json');
 for(const [n,rows] of tables(r)){const t=files.get('csv/'+n+'.csv');if(t===undefined)bad(n+' missing');
  const got=parseCSV(t.slice(1)),cols=columns(rows);
  if(got.length!==(rows.length?rows.length+1:0))bad(n+' rows');
  rows.forEach((row,i)=>cols.forEach((k,j)=>{if(got[i+1][j]!==cell(row[k]))bad(n+' value')}))}
 return files.size}
