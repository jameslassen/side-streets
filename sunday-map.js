/* Sunday paper · a small, label-free basemap with one shared text layer.
   OpenFreeMap / OpenMapTiles / OpenStreetMap. Only load tiles for the visible map. */
window.SundayMap=function(map,notice){
 'use strict';
 const L=window.L,ink={paper:'#ede8dc',water:'#9acbe3',park:'#93c799',minor:'#fffcf4',major:'#fffef9'};
 const credit='<a href="https://openfreemap.org/">OpenFreeMap</a> · <a href="https://openmaptiles.org/">© OpenMapTiles</a> · <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a>';
 const ratio=()=>Math.min(window.devicePixelRatio||1,2);
 const base='https://tiles.openfreemap.org/planet';
 let source,frame,venues=[],origin;
 const cache=new Map(),visible=new Set();
 async function request(url,format){
  const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),15000);
  try{
   const r=await fetch(url,{credentials:'omit',referrerPolicy:'no-referrer',signal:ctl.signal});
   if(!r.ok)throw Error('Basemap unavailable');
   return await r[format]();
  }finally{clearTimeout(timer)}
 }
 function template(){
  // Read the current release rather than hard-coding a weekly snapshot.
  if(!source)source=request(base,'json').then(data=>{
   const url=data.tiles?.find(u=>typeof u==='string'&&/^https:\/\/tiles\.openfreemap\.org\/planet\/[\w.-]+\/\{z\}\/\{x\}\/\{y\}\.pbf$/.test(u));
   if(!url)throw Error('Unknown map source');
   return url;
  }).catch(e=>{source=null;throw e});
  return source;
 }
 function decode(raw){
  if(!raw.byteLength||raw.byteLength>8000000)throw Error('Check street data');
  const data=window.StreetVector.decode(new Uint8Array(raw)),paths={},streets=[];
  for(const key of ['park','water','pier','minor','main','artery'])paths[key]=new Path2D();
  function each(layer,visit){
   const list=data[layer];
   if(!list)return;
   for(let j=0;j<list.length;j++){
    const feature=list.feature(j);
    visit(feature,feature.properties,512/list.extent);
   }
  }
  function path(key,f,s){
   const p=paths[key];
   for(const points of f.loadGeometry()){
    if(points.length<2)continue;
    p.moveTo(points[0].x*s,points[0].y*s);
    for(let j=1;j<points.length;j++)p.lineTo(points[j].x*s,points[j].y*s);
    if(f.type===3)p.closePath();
   }
  }
  each('landcover',(f,p,s)=>{if(['grass','wood','forest'].includes(p.class))path('park',f,s)});
  each('landuse',(f,p,s)=>{if(['park','pitch','recreation_ground'].includes(p.class))path('park',f,s)});
  each('water',(f,p,s)=>{if(['lake','river','ocean','pond','reservoir'].includes(p.class))path('water',f,s)});
  const roads=new Map([['minor','minor'],['tertiary','minor'],['secondary','main'],['primary','artery'],['trunk','artery'],['motorway','artery']]);
  each('transportation',(f,p,s)=>{
   if(f.type===3&&p.class==='pier')path('pier',f,s);
   if(f.type===2&&roads.has(p.class)&&p.brunnel!=='tunnel'&&!p.ramp)path(roads.get(p.class),f,s);
  });
  each('transportation_name',(f,p,s)=>{
   const name=p['name:en']||p.name;
   if(f.type!==2||!['primary','secondary','tertiary','minor'].includes(p.class)||p.brunnel==='tunnel'||p.ramp||
      typeof name!=='string'||name.length>45||/highway|expressway|freeway|parkway|turnpike|interstate|tunnel|bridge|route |FDR|west side hwy|\b[IN]-\d/i.test(name))return;
   const text=name.replace(/^(West|East|North|South) (?=\d)/,v=>v[0]+' ').replace(/ Street$/,' St').replace(/ Avenue$/,' Ave').replace(/ Boulevard$/,' Blvd');
   for(const run of f.loadGeometry()){
    // Group near-collinear segments so intersections don't cut labels in half.
    let start=0,angle;
    for(let j=1;j<run.length;j++){
     const a=run[j-1],b=run[j],dir=Math.atan2(b.y-a.y,b.x-a.x);
     if(start===j-1)angle=dir;
     const turn=Math.cos(dir-angle)<.98;
     if(turn||j===run.length-1){
      const end=turn?a:b,first=run[start],dist=Math.hypot(end.x-first.x,end.y-first.y)*s;
      if(dist>=7)streets.push({text,minor:p.class==='minor',dist,x:(first.x+end.x)*s/2,y:(first.y+end.y)*s/2,angle:Math.atan((end.y-first.y)/(end.x-first.x))});
      start=j-1;angle=dir;
     }
    }
   }
  });
  return {paths,streets};
 }
 async function getTile(x,y,z){
  const url=L.Util.template(await template(),{x,y,z});
  if(cache.has(url)){
   const hit=cache.get(url);cache.delete(url);cache.set(url,hit);return hit;
  }
  const item=request(url,'arrayBuffer').then(decode).catch(err=>{cache.delete(url);throw err});
  cache.set(url,item);
  if(cache.size>18)cache.delete(cache.keys().next().value);
  return item;
 }
 const Sheet=L.GridLayer.extend({
  createTile(c,done){
   const el=document.createElement('canvas'),d=ratio(),z=Math.min(c.z-1,14),factor=2**(c.z-1-z);
   el.width=el.height=512*d;
   const ox=c.x%factor*512,oy=c.y%factor*512;
   el.street={c,ox,oy,factor};
   getTile(Math.floor(c.x/factor),Math.floor(c.y/factor),z).then(({paths,streets})=>{
    if(el.retired)return;
    const ctx=el.getContext('2d');
    ctx.scale(d,d);ctx.fillStyle=ink.paper;ctx.fillRect(0,0,512,512);
    ctx.translate(-ox,-oy);ctx.scale(factor,factor);
    ctx.lineJoin='round';ctx.lineCap='round';
    const fill=(id,color)=>{ctx.fillStyle=color;ctx.fill(paths[id])};
    const line=(id,color,width)=>{ctx.lineWidth=width/factor;ctx.strokeStyle=color;ctx.stroke(paths[id])};
    fill('park',ink.park);fill('water',ink.water);fill('pier',ink.paper);
    const k=Math.min(3,2**((c.z-14)*.41));
    if(c.z>=13)line('minor',ink.minor,c.z===13 ? .85:1.5*k);
    line('main',ink.major,Math.max(.85,3.15*k));
    line('artery',ink.major,Math.max(1.15,3.75*k));
    el.street.names=streets;done(null,el);schedule();
   }).catch(err=>{if(!el.retired){el.failed=true;done(err,el);schedule()}});
   return el;
  }
 });
 const sheet=new Sheet({tileSize:512,keepBuffer:1,updateWhenIdle:true,attribution:credit,noWrap:true});
 sheet.on('tileloadstart',e=>visible.add(e.tile));
 sheet.on('tileunload',e=>{e.tile.retired=true;visible.delete(e.tile)});
 sheet.on('load',()=>{
  const failed=[...visible].some(t=>t.failed&&t.street.c.z===map.getZoom());
  notice(failed?'Some streets could not load. Use the venue list for directions.':'');
  schedule();
 });
 sheet.addTo(map);
 // Anchor names at a consistent geographic point at every zoom, independent
 // of the selected venues or which street tiles have arrived.
 const areas=[
  [9,40.779,-73.973,'Manhattan'],[9,40.659,-73.954,'Brooklyn'],[9,40.735,-73.844,'Queens'],
  [9,40.842,-73.866,'The Bronx'],[9,40.581,-74.151,'Staten Island'],[9,40.721,-74.062,'Jersey City'],
  [11,40.809,-73.947,'Harlem'],[11,40.729,-73.989,'East Village'],[11,40.746,-74.001,'Chelsea'],
  [11,40.756,-73.984,'Midtown'],[11,40.715,-74.008,'Tribeca'],[11,40.715,-73.956,'Williamsburg'],
  [11,40.691,-73.989,'Downtown Brooklyn'],[11,40.744,-73.948,'Long Island City'],[11,40.764,-73.924,'Astoria'],
  [11,40.702,-73.917,'Bushwick'],[11,40.674,-73.981,'Park Slope'],[11,40.837,-73.94,'Washington Heights'],
  [11,40.786,-73.977,'Upper West Side'],[11,40.773,-73.957,'Upper East Side'],[11,40.68,-73.942,'Bed-Stuy'],
  [12,40.7343,-74.004,'West Village'],[12,40.723,-73.999,'SoHo'],[12,40.717,-73.987,'Lower East Side'],
  [12,40.706,-74.009,'Financial District'],[12,40.747,-73.99,'NoMad'],[12,40.686,-73.974,'Fort Greene'],
  [12,40.73,-73.952,'Greenpoint'],[12,40.7,-73.99,'DUMBO'],[12,40.695,-73.997,'Brooklyn Heights'],
  [12,40.676,-74.011,'Red Hook'],[12,40.674,-73.957,'Crown Heights'],[12,40.703,-73.904,'Ridgewood'],
  [12,40.797,-73.941,'East Harlem'],[12,40.812,-73.961,'Morningside Heights'],[12,40.866,-73.922,'Inwood'],
  [12,40.757,-73.997,'Hell’s Kitchen'],[12,40.734,-74.03,'Hoboken'],[12,40.644,-74.008,'Sunset Park'],
  [13,40.7319,-73.996,'Greenwich Village'],[13,40.743,-73.991,'Flatiron'],[13,40.74,-73.982,'Gramercy'],
  [13,40.752,-74.001,'Hudson Yards'],[13,40.714,-73.997,'Chinatown'],[13,40.727,-73.993,'NoHo'],
  [13,40.722,-73.995,'Nolita'],[13,40.748,-73.978,'Murray Hill'],[13,40.737,-73.978,'Stuyvesant Town'],
  [13,40.683,-73.966,'Clinton Hill'],[13,40.686,-73.996,'Cobble Hill'],[13,40.679,-73.997,'Carroll Gardens'],
  [13,40.679,-73.971,'Prospect Heights'],[13,40.681,-73.987,'Gowanus'],[13,40.654,-73.96,'Flatbush'],
  [13,40.746,-73.918,'Sunnyside'],[13,40.745,-73.903,'Woodside'],[13,40.751,-73.884,'Jackson Heights'],
  [14,40.74,-74.006,'Meatpacking District'],[14,40.726,-74.007,'Hudson Square'],[14,40.745,-73.98,'Kips Bay']
 ];
 const parks=[
  [10,40.7828,-73.9654,'Central Park'],[10,40.66,-73.969,'Prospect Park'],
  [11,40.864,-73.88,'Bronx Park'],[11,40.897,-73.884,'Van Cortlandt Park'],[11,40.743,-73.843,'Flushing Meadows'],
  [12,40.861,-73.932,'Fort Tryon Park'],[12,40.795,-73.977,'Riverside Park'],[12,40.682,-73.973,'Fort Greene Park'],
  [12,40.731,-73.9975,'Washington Sq'],[12,40.7359,-73.9904,'Union Sq'],[12,40.7422,-73.988,'Madison Sq'],
  [13,40.7536,-73.9836,'Bryant Park'],[13,40.7265,-73.9817,'Tompkins Sq'],[13,40.74,-74.0108,'Little Island'],
  [13,40.7218,-73.9915,'Sara D. Roosevelt Park'],[13,40.72,-73.9517,'McCarren Park'],
  [13,40.704,-73.991,'Brooklyn Bridge Park'],[13,40.65,-73.994,'Green-Wood'],[13,40.766,-73.935,'Socrates Sculpture Park']
 ];
 const rivers=[[40.740,-74.017,'Hudson River',-79],[40.790,-73.99,'Hudson River',-61],[40.714,-73.971,'East River',-38],[40.748,-73.963,'East River',-58],[40.683,-74.033,'Upper Bay',0]];
 const short=new Map(Object.entries({
  'Whitney Museum of American Art':'Whitney','The Metropolitan Museum of Art':'The Met','Museum of Modern Art':'MoMA',
  'Solomon R. Guggenheim Museum':'Guggenheim','The Morgan Library & Museum':'The Morgan',
  'Nitehawk Cinema Williamsburg':'Nitehawk','Nitehawk Cinema Prospect Park':'Nitehawk','The Brooklyn Museum':'Brooklyn Museum',
  'Village East by Angelika':'Village East','Angelika Film Center':'Angelika','The FLAG Art Foundation':'FLAG',
  'Brooklyn Public Library · Central Library':'Central Library','International Center of Photography':'ICP'
 }));
 const canvas=L.DomUtil.create('canvas','paperLabels',map.getPane('overlayPane'));
 canvas.setAttribute('aria-hidden','true');
 function schedule(){
  if(!frame)frame=requestAnimationFrame(paint);
 }
 function paint(){
  frame=null;
  const z=map.getZoom(),{x:w,y:h}=map.getSize();
  if(!z||!w||!h)return;
  L.DomUtil.setPosition(canvas,map.containerPointToLayerPoint([0,0]));
  canvas.width=w*ratio();canvas.height=h*ratio();canvas.style.width=w+'px';canvas.style.height=h+'px';
  const ctx=canvas.getContext('2d'),blocks=[[0,0,52,88],[w-81,0,w,56],[w-312,h-24,w,h]];
  ctx.scale(ratio(),ratio());ctx.textAlign='center';ctx.textBaseline='middle';ctx.lineJoin='round';
  const pos=(lat,lon)=>map.latLngToContainerPoint([lat,lon]);
  const block=(p,r)=>blocks.push([p.x-r,p.y-r,p.x+r,p.y+r]);
  const near=(x,y)=>x>2&&x<w-2&&y>2&&y<h-2;
  if(origin)block(map.latLngToContainerPoint(origin),17);
  const pins=venues.map(v=>({...v,...map.latLngToContainerPoint(v.point)})).filter(v=>near(v.x,v.y));
  for(const v of pins)block(v,v.name?13:19);
  function label(text,{x,y},font,color,halo,angle=0,pad=4){
   if(!near(x,y))return false;
   ctx.font=font;
   const a=ctx.measureText(text).width/2+pad,b=7+pad;
   const dx=Math.abs(Math.cos(angle))*a+Math.abs(Math.sin(angle))*b,dy=Math.abs(Math.sin(angle))*a+Math.abs(Math.cos(angle))*b;
   if(x<dx||x>w-dx||y<dy||y>h-dy||blocks.some(t=>x-dx<t[2]&&x+dx>t[0]&&y-dy<t[3]&&y+dy>t[1]))return false;
   blocks.push([x-dx,y-dy,x+dx,y+dy]);
   ctx.save();ctx.translate(x,y);ctx.rotate(angle);
   if(halo){ctx.strokeStyle=halo;ctx.lineWidth=3;ctx.strokeText(text,0,0)}
   ctx.fillStyle=color;ctx.fillText(text,0,0);ctx.restore();
   return true;
  }
  const shown=new Set();
  function name(v){
   if(!v.name||shown.has(v.name))return;
   const text=short.get(v.name)||v.name;
   const font='bold '+(z>=16?14:13)+'px Georgia,serif';
   for(const offset of [-24,24]){
    if(label(text,{x:v.x,y:v.y+offset},font,'#3e382f','#fbf8f0',0,2)){
     shown.add(v.name);break;
    }
   }
  }
  pins.filter(v=>v.selected).forEach(name);
  if(z<=16){
   for(const [min,lat,lon,txt] of areas){
    if(z<min||min===9&&z>=12&&txt!=='Jersey City')continue;
    const large=min===9&&z<12;
    const at=pos(lat,lon);
    // At city scale, leave room for borough names beside the densest clusters.
    const offsets=large?[[0,0],[0,27],[0,-27],[0,44],[0,-44]]:z>=13?[[0,0],[0,-14],[0,14]]:[[0,0]];
    for(const [dx,dy] of offsets){
     if(label(txt,{x:at.x+dx,y:at.y+dy},(large?18:z<13?14:w<430?15:17)+'px Georgia,serif','#534c40',ink.paper,0,large?4:z<13?8:5))break;
    }
   }
  }
  if(z>=11&&z<=15)for(const [lat,lon,txt,deg] of rivers)
   label(txt,pos(lat,lon),'italic 17px Georgia,serif','#326788',ink.water,deg*Math.PI/180);
  // Keep the park labels ahead of optional venue captions.
  for(const [min,lat,lon,txt] of parks)if(z>=min){
   const {x,y}=pos(lat,lon);
   for(const dx of (z>=14?[0,14,-14,21,-21]:[0])){
    if(label(txt,{x:x+dx,y},'italic '+(z>=14?13:12)+'px Georgia,serif','#234f36','#b1d6a9',0,3))break;
   }
  }
  if(z>=11){
   const room=z>=15?Infinity:z===11?2:Math.max(2,Math.floor(w*h/(z===14?56000:78000)));
   // Prefer single sites in the center of the viewport. Never label a cluster as one venue.
   const score=v=>Math.hypot(v.x-w/2,v.y-h/2)+(short.get(v.name)||v.name).length*8;
   const order=pins.filter(v=>v.name).sort((a,b)=>score(a)-score(b));
   const kinds=new Set(order.map(v=>v.kind));
   for(const v of order){
    if(shown.size>=room)break;
    if(kinds.has(v.kind))name(v);
    if(shown.has(v.name))kinds.delete(v.kind);
   }
   for(const v of order){
    if(shown.size>=room)break;
    name(v);
   }
  }
  if(z<13)return;
  const names=new Set(),candidates=[],offset=map.getPixelOrigin().add(map.containerPointToLayerPoint([0,0]));
  for(const tile of visible){
   const {names:lines,c,ox,oy,factor}=tile.street;
   if(!lines||c.z!==z)continue;
   for(const r of lines){
    if(r.minor&&z<16||r.dist*factor<r.text.length*6+12)continue;
    const x=r.x*factor-ox,y=r.y*factor-oy;
    if(x<0||y<0||x>=512||y>=512)continue;
    const at={x:512*c.x-offset.x+x,y:512*c.y-offset.y+y};
    if(near(at.x,at.y))candidates.push({...r,at});
   }
  }
  const max=Math.ceil(w*h/(z<14?70000:z<16?38000:17000));
  for(const r of candidates.sort((a,b)=>Number(a.minor)-Number(b.minor)||b.dist-a.dist)){
   if(names.size>=max)break;
   if(!names.has(r.text)&&label(r.text,r.at,(z>=16?12:11)+'px Arial,sans-serif','#6e6556','#faf7ee',r.angle,4))names.add(r.text);
  }
 }
 map.on('moveend resize',schedule);
 map.on('zoomstart',()=>canvas.style.visibility='hidden');
 map.on('zoomend',()=>{canvas.style.visibility='';schedule()});
 return {pins(list,here){venues=list;origin=here;schedule()}};
};
