// ZHHF Plan v2 campus presentation data and adapter for the navigator engine.
import * as walk from './walk.js';
import * as outside from './outdoors.js';
import {rooms,mapSpec} from './campus-data.js';

// 14 curated ZHHF viewpoints: [name, orthoDir, target([x,y,z]|null), width, height]
const presets=[
 ['全校',[.45,-.85,1.05],null],
 ['俯视',[0,-.0015,1],null],
 ['南门校门',[.22,-1,.48],[20.4,-277,7],160,110],
 ['教学楼1区',[.48,-1,.78],[-78,-182,8],220,165],
 ['教学楼2区',[-.42,-1,.76],[62,-180,8],220,165],
 ['图书馆',[.32,-1,.82],[-52,37,7],145,105],
 ['演艺中心',[.55,-.92,.72],[-222,-22,9],165,115],
 ['东操场',[.42,-.86,.95],[254,74,5],260,195],
 ['体育馆',[.46,-.95,.75],[249.5,-94.2,9],175,125],
 ['食堂区',[.35,-1,.88],[-62,132,6],210,145],
 ['学生宿舍区',[.48,-.96,.95],[-140,100,10],320,210],
 ['教工宿舍区',[-.45,-.92,.85],[131,82,10],195,145],
 ['东西区连桥',[.25,-1,.65],[140.3,-63.4,3],145,100],
 ['中心湖泊',[.38,-.95,.72],[129.2,-57.9,1],195,135]
];

const N=(u,v,h)=>[u,v,h];
const roomTitle=r=>r?.dorm?'寝室':r?.kind==='office'?'办公室':'教室';

// Matching fly landings [eyeXYZ, lookAtXYZ] in Z-up map coords.
const landings=[
 [[260,-390,260],[20,-20,8]],
 [[0,-5,680],[0,0,0]],
 [[20,-345,18],[20.4,-277,7]],
 [[-145,-285,56],[-78,-182,8]],
 [[135,-285,56],[62,-180,8]],
 [[-105,-58,42],[-52,37,7]],
 [[-295,-118,46],[-222,-22,9]],
 [[145,-62,72],[254,74,5]],
 [[165,-195,46],[249.5,-94.2,9]],
 [[-115,32,48],[-62,132,6]],
 [[-240,-45,86],[-135,98,10]],
 [[215,-22,58],[131,82,10]],
 [[90,-138,32],[140.3,-63.4,3]],
 [[68,-148,42],[129.2,-57.9,1]]
];

function heightAt(position){
 return outside.terrainAt(position.x,-position.z)
}

const isVenue=c=>c?.facility==='library'||c?.facility==='gym'||c?.facility==='observatory';
const towerStops=['window','east','south','west'];
const venueText={window:'北窗',east:'东窗',south:'南窗',west:'西窗',reading:'阅览区',desk:'服务台',shelves:'书架区',court:'球场',stage:'舞台前',stand:'看台上层',passage:'架空通道',wc:'卫生间',gate:'入口'};
const spotList=(c,i)=>c.destinations?.[i]||c.spots||{};
function lookAtStop(c,i,kind){
 const target=spotList(c,i)[kind]?.[1];
 if(target)return [...target,c.z+i*c.step+1.58];
 return walk.pt(c,-1,-4.36,c.z+i*c.step+1.92)
}
const shortTrips=new Map();
function shopNext(w){return shortTrips.get(String(w.place||'').replace(/^已到达/,''))}

export {presets,N,roomTitle,landings,heightAt,isVenue,towerStops,venueText,spotList,lookAtStop,shopNext};

function requireIndex(values,test,name){
 const index=values.findIndex(test);
 if(index<0)throw Error('Missing map anchor: '+name);
 return index
}

export function resolveStarts(spec,points,cores,bays,entrances){
 const starts=new Map();
 function put(id,desc){
   if(starts.has(id))throw Error('Duplicate start '+id);
   starts.set(id,desc)
 }
 const findPlace=name=>requireIndex(points,p=>p.name===name,name);
 const findCore=k=>requireIndex(cores,c=>c.k===k,k);
 for(const {id,label,look,north,target,spawnHeight} of spec.outdoor||[]){
    if(target?.building!=null)findCore(target.building);
    const dest=target?.place?'p'+findPlace(target.place):target?.building!=null?'b'+target.building:'';
    // Navigation stores unsigned heights; a sunken bridge needs its real deck elevation.
    const position=[...points[findPlace(label)].p];
    if(Number.isFinite(spawnHeight))position[2]=spawnHeight;
    put(id,{kind:'outside',label,position,look:north?N(...north):look,dest})
 }
 if(spec.dorm&&entrances?.[spec.dorm.building]){
    const d=spec.dorm,entry=entrances[d.building];
    put(d.id,{kind:'outside',gate:true,label:d.label,short:d.short,dest:'b'+d.building,
       position:[entry[0][0]+d.offset[0],entry[0][1]+d.offset[1],d.offset[2]],look:[...entry[1],5.01]});
 }
 for(const [id,k] of Object.entries(spec.stairs||{})){
    const preferred=cores.findIndex(c=>c.k===k&&c.primary);
    const core=preferred<0?findCore(k):preferred,c=cores[core];
    if(c.frontView){
       const [position,look]=c.frontView;
       put(id,{kind:'outside',label:c.name+' · 正门',position,look,dest:'b'+k});
       continue
    }
    put(id,{kind:'stair',core,label:c.flushGallery?c.name+' · '+c.desc:c.name,position:walk.pt(c,-1,1.59),look:walk.pt(c,-1,-4.1,c.z+2.18)})
 }
 for(const {id,building,shaft,level,label,position,look} of spec.towers||[]){
    const core=requireIndex(cores,c=>c.k===building&&c.desc===shaft&&level<=c.n,label);
    put(id,{kind:'tower',core,level,label,position,look})
 }
 for(const {id,building,shaft,level,label,position,look} of spec.landings||[]){
    const core=requireIndex(cores,c=>c.k===building&&c.desc===shaft&&level<c.n,label);
    put(id,{kind:'landing',core,level,label,position,look})
 }
 for(const {id,building,level,label,position,look} of spec.galleries||[]){
    const stair=cores.find(c=>c.k===building&&c.primary)||cores[findCore(building)];
    const core=cores.indexOf(stair);
    put(id,{kind:'gallery',core,level,label,position,look})
 }
 for(const {id,building,level,label} of spec.rooms||[]){
    const core=findCore(building);
    const room=bays.find(r=>r.block===building&&r.floor===level);
    if(!room||!room.aim)throw Error('Missing starting room '+id);
    const [x,y,z]=room.centre,office=room.kind==='office';
    const u=office?-.25*room.width+.074:1.13;
    put(id,{kind:'room',label,core,level,position:walk.pt({x,y,z,a:room.a,reverseU:room.reverseU},u,0),look:room.aim})
 }
 for(const id of [...(spec.quick||[]),spec.defaultSpawn]){
    if(id&&!starts.has(id))throw Error('Unknown start '+id);
 }
 return starts
}

export const starts=resolveStarts(mapSpec,outside.places,walk.cores,rooms,walk.entrances);
