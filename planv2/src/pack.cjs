const fs=require('fs'),path=require('path'),z=require('zlib'),crypto=require('node:crypto');
const esbuild=require('../work/node_modules/esbuild');
const read=p=>fs.readFileSync(path.join(__dirname,p),'utf8');
const html=read('template.html')
  .replace('initial-scale=1"', 'initial-scale=1,viewport-fit=cover"')
  .replace('</style>',()=>read('mobile.css')+'\n'+read('instant.css')+'\n</style>')
  .replace('<!-- instant -->',()=>read('instant.html'));

const site=JSON.parse(read('site.json'));
const wayList=Object.values(site.ways||{});
const walls=wayList.filter(v=>v.tags?.building&&v.points?.length).map(v=>v.points);
const roads=wayList.filter(v=>v.tags?.highway&&v.points?.length).map(v=>v.points);
const waters=wayList.filter(v=>v.tags?.natural==='water'&&v.points?.length).map(v=>v.points);
const schoolWay=wayList.find(v=>v.tags?.amenity==='school'&&v.points?.length);
let border=schoolWay?.points;
if(!border?.length){
 let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity;
 for(const poly of walls)for(const [x,y] of poly){
    x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);
 }
 if(!Number.isFinite(x0)){x0=-320;x1=320;y0=-300;y1=220;}
 border=[[x0,y0],[x1,y0],[x1,y1],[x0,y1],[x0,y0]];
}
const plan={walls,roads,waters};

// Embed only the optional local voice clip. No requests to a third-party host.
const voiceFile=path.join(__dirname,'../local_assets/niulai/mama.mp3');
const voice=fs.existsSync(voiceFile)?fs.readFileSync(voiceFile,'base64'):'';
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const hash=b=>sha(b).slice(0,16);

const birdFiles={},animalData=new Map();
for(const level of ['mid','low']){
 const p=path.join(__dirname,'../assets/peacock/peacock_'+level+'.glb');
 if(!fs.existsSync(p))continue;
 const raw=fs.readFileSync(p);
 const name='campus-'+hash(raw)+'.glb';
 birdFiles[level]='/'+name;animalData.set(name,raw)
}
const tabbyPath=path.join(__dirname,'../assets/tabby/tabby.glb');
const catRoutesPath=path.join(__dirname,'../assets/tabby/cat_routes.json');
const catRoutes=fs.existsSync(catRoutesPath)?JSON.parse(fs.readFileSync(catRoutesPath,'utf8')):{};
const cats={routes:catRoutes,url:''};
if(fs.existsSync(tabbyPath)){
 const tabby=fs.readFileSync(tabbyPath);
 const tabbyFile='campus-'+hash(tabby)+'.glb';
 cats.url='/'+tabbyFile;
 animalData.set(tabbyFile,tabby);
}

const js=esbuild.buildSync({
 entryPoints:[path.join(__dirname,'viewer.js')],nodePaths:[path.join(__dirname,'../work/node_modules')],
 bundle:true,minify:true,write:false,charset:'utf8',legalComments:'inline',
 define:{
  campusCats:JSON.stringify(cats),
  campusBirdFiles:JSON.stringify(birdFiles),
  niulaiVoice:JSON.stringify(voice),
  campusPlan:JSON.stringify(plan),
  border:JSON.stringify(border)
 }
}).outputFiles[0].text;

const spec=JSON.parse(read('campus-spec.json'));
const outDir=path.join(__dirname,'../output');
const modelPath=path.join(outDir,spec.geometry);
const packedPath=path.join(outDir,'campus.glb.gz');
const model=fs.readFileSync(modelPath);
let packed;
const modelStat=fs.statSync(modelPath);
const needPack=!fs.existsSync(packedPath)||fs.statSync(packedPath).mtimeMs<modelStat.mtimeMs;
if(needPack){
 packed=z.gzipSync(model);
 fs.writeFileSync(packedPath,packed);
}else{
 packed=fs.readFileSync(packedPath);
}

const data=require('./map-export.cjs').mapExport(model);
console.log('Map revision',data.revision.slice(0,12),'sha256',data.sha256.slice(0,12));

const dir=path.join(outDir,'site');
fs.mkdirSync(dir,{recursive:true});
const license=read('../work/node_modules/three/LICENSE')+'\n'+read('../work/node_modules/three-mesh-bvh/LICENSE');
const script=Buffer.from(js+'\n/* '+license+' */\n');
const sceneFile='campus-'+hash(model)+'.glb',appFile='tour-'+hash(script)+'.js';
const page=html.replace('<script id="asset" type="application/octet-stream">__DATA__</script>','')
     .replace('</style>',()=>read('football.css')+'\n'+read('quality.css')+'\n</style>')
     .replace('<body>','<body data-start="frog" data-live="2" data-sport="local">')
     .replace('id="whole">全校步行','id="whole">校园漫游')
     .replace('<div id="cover">','<div id="cover" data-model="/'+sceneFile+'" data-bytes="'+model.length+'" data-crc="'+packed.readUInt32LE(packed.length-8)+'">')
     .replace('<script>__BUNDLE__</script>','<script defer src="/'+appFile+'"></script>');
for(const [name,raw] of animalData)fs.writeFileSync(path.join(dir,name+'.gz'),z.gzipSync(raw));
fs.writeFileSync(path.join(dir,sceneFile+'.gz'),packed);
fs.writeFileSync(path.join(dir,appFile+'.gz'),z.gzipSync(script));
fs.writeFileSync(path.join(dir,'index.html'),page);
console.log('Local build',sceneFile,appFile);
