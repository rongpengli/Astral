'use strict';

/* storage.js */
/**************************************************
*   by rongpengli
*   https://github.com/rongpengli/
**************************************************/
const ASTRAL_DEFAULTS = {
 config:{newTabOpen:true,title:'Astral New Tab',useBigImage:2,bingMaxHistory:8,weatherLatitude:39.9042,weatherLongitude:116.4074,weatherCity:'北京',weatherMode:'native',weatherLocationMode:'manual'},
 sites:[],css:{index:''}
};
const AstralStore=(()=>{
 const KEY='astral.web.settings', LEGACY_KEY='astral.web.settings.v1';
 // Deployment version is independent of the runtime cache schema.
 const CACHE_SCHEMA_VERSION='1', INITIALIZED_SCHEMA='astral.web.cache-schema-version';
 const CACHE_GENERATION='astral.cache.generation';
 const ICON_CACHE='astral.web.icons',ICON_TTL=7*86400000;
 const ICON_FAILURES='astral.web.icon-failures.v2',FAILURE_TTL=10*60000;

 const iconLookups=new Map();
 // Bounded favicon probe scheduler. Timeouts start only after a request gets a slot.
 const ICON_MAX_CONCURRENT=8, ICON_MAX_PER_HOST=3;
 const iconProbeQueue=[];
 let iconProbeActive=0;
 const iconProbeHosts=new Map();
 function scheduleIconProbe(url,start){
  let entry;
  const host=(()=>{try{return new URL(url).hostname}catch{return ''}})();
  let resolve,reject;
  const promise=new Promise((res,rej)=>{resolve=res;reject=rej});
  const pump=()=>{
   for(let i=0;i<iconProbeQueue.length&&iconProbeActive<ICON_MAX_CONCURRENT;){
    const item=iconProbeQueue[i],count=iconProbeHosts.get(item.host)||0;
    if(count>=ICON_MAX_PER_HOST){i++;continue}
    iconProbeQueue.splice(i,1);item.state='active';iconProbeActive++;
    iconProbeHosts.set(item.host,count+1);
    item.release=()=>{if(item.state==='settled')return;item.state='settled';iconProbeActive=Math.max(0,iconProbeActive-1);const n=(iconProbeHosts.get(item.host)||1)-1;if(n)iconProbeHosts.set(item.host,n);else iconProbeHosts.delete(item.host);pump()};
    try{item.stop=item.start(item.resolve,item.reject,item.release)}catch(error){item.reject(error);item.release()}
   }
  };
  entry={url,host,start,resolve,reject,state:'queued',stop:null,release:null};
  iconProbeQueue.push(entry);
  promise.cancel=()=>{
   if(entry.state==='settled')return;
   if(entry.state==='queued'){const i=iconProbeQueue.indexOf(entry);if(i>=0)iconProbeQueue.splice(i,1);entry.state='settled';reject(Error('cancelled'));return}
   try{entry.stop?.()}catch{}
   entry.release?.();
   reject(Error('cancelled'));
  };
  pump();
  return promise;
 }
 function probeAny(candidates,generation,minimum=1){
  const jobs=candidates.map(item=>probeIcon(item.url,item.timeout,generation,minimum));
  return Promise.any(jobs).then(value=>{jobs.forEach(job=>job.cancel?.());return value},error=>{jobs.forEach(job=>job.cancel?.());throw error});
 }
 // Normalize retired provider URLs left by older configuration exports.
 function retiredIconURL(value){
  if(typeof value!=='string'||!value.trim())return false;
  try{const host=new URL(value).hostname.toLowerCase();return host==='cravatar.com'||host.endsWith('.cravatar.com')}catch{return false}
 }
 // Public hostnames are eligible for third-party providers; private/local hosts
 // must only use their own declared or root favicon to avoid leaking them.
 function publicHost(source){
  try{const u=new URL(source);if(!['http:','https:'].includes(u.protocol)||privateIconURL(source))return null;return u.hostname}catch{return null}
 }
 function favicon(site,fallback){
  if(site&&site.iconMode==='custom'&&typeof site.icon==='string'&&site.icon.trim())return site.icon.trim();
  return siteFaviconURL(site)||fallback;
 }
 const cacheGeneration=()=>localStorage.getItem(CACHE_GENERATION)||'0';
 const iconRecords=()=>{try{return JSON.parse(localStorage.getItem(ICON_CACHE)||'{}')||{}}catch{return {}}};
 function saveIconRecord(url,icon){
  const records=iconRecords();delete records[url];records[url]={url:icon,updated:Date.now()};
  const entries=Object.entries(records).sort((a,b)=>(b[1].updated||0)-(a[1].updated||0)).slice(0,512);
  try{localStorage.setItem(ICON_CACHE,JSON.stringify(Object.fromEntries(entries)))}catch{}
 }
 function dropIconRecord(url){const records=iconRecords();if(url in records){delete records[url];try{localStorage.setItem(ICON_CACHE,JSON.stringify(records))}catch{}}}

 // Persist failed image URLs so a broken URL is not retried on every page load.

 const iconFailures=()=>{try{return JSON.parse(localStorage.getItem(ICON_FAILURES)||'{}')||{}}catch{return {}}};
 function failureState(url){
  const entry=iconFailures()[url];
  return entry&&typeof entry==='object'?entry:{count:0,until:0,updated:0};
 }
 function failedRecently(url){const state=failureState(url);return state.until>Date.now()&&Date.now()-state.updated<FAILURE_TTL}
 function markIconFailure(url){
  if(!url)return 0;
  const now=Date.now(),records=iconFailures(),prior=failureState(url);
  const count=Math.min(8,(now-prior.updated>ICON_TTL?0:prior.count)+1);
  const backoff=Math.min(10*60000,30000*Math.pow(2,Math.max(0,count-1)));
  records[url]={count,updated:now,until:now+backoff};
  const entries=Object.entries(records).filter(([,v])=>v&&now-(typeof v==='number'?v-FAILURE_TTL:v.updated||0)<ICON_TTL).sort((a,b)=>(b[1].updated||b[1])-(a[1].updated||a[1])).slice(0,512);
  try{localStorage.setItem(ICON_FAILURES,JSON.stringify(Object.fromEntries(entries)))}catch{}
  return count;
 }
 function clearIconFailure(url){const records=iconFailures();if(url in records){delete records[url];try{localStorage.setItem(ICON_FAILURES,JSON.stringify(records))}catch{}}}
 // Count concurrent visible loads of the same manual URL as one attempt.
 const manualIconAttempts=new Map();
 const MANUAL_ICON_TIMEOUT=12000;
 const INLINE_ICON_FALLBACK='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7" fill="#737373"/><circle cx="8" cy="8" r="3.5" fill="white"/></svg>');
 function probeIcon(url,timeout=4800,generation=cacheGeneration(),minimum=16){
  return scheduleIconProbe(url,(resolve,reject,release)=>{
   if(failedRecently(url)){release();reject(Error('图标地址处于失败冷却期'));return}
   const image=new Image();let done=false,timer;
   const finish=(ok,cancelled=false)=>{
    if(done)return;done=true;clearTimeout(timer);image.onload=image.onerror=null;
    try{image.removeAttribute('src')}catch{}
    release();
    if(cancelled||cacheGeneration()!==generation){reject(Error('图标任务已取消或失效'));return}
    if(ok){clearIconFailure(url);resolve(url)}
    else{markIconFailure(url);reject(Error('图标加载失败或超时'))}
   };
   timer=setTimeout(()=>finish(false),timeout);
   image.onload=()=>finish(image.naturalWidth>=minimum&&image.naturalHeight>=minimum);
   image.onerror=()=>finish(false);
   image.src=url;
   return ()=>finish(false,true);
  });
 }
 function beginManualIcon(url,generation){
  let attempt=manualIconAttempts.get(url);
  if(!attempt||attempt.generation!==generation){
   const state=failureState(url);
   if(state.count>=3&&state.until<=Date.now())clearIconFailure(url);
   attempt={generation,pending:0,failed:false,succeeded:false};
   manualIconAttempts.set(url,attempt);
  }
  attempt.pending++;
  let done=false;
  return ok=>{
   if(done)return;
   done=true;
   if(cacheGeneration()===generation){
    if(ok===true){attempt.succeeded=true;clearIconFailure(url)}
    else if(ok===false&&!attempt.failed&&!attempt.succeeded){
     attempt.failed=true;markIconFailure(url);
    }
   }
   if(--attempt.pending===0&&manualIconAttempts.get(url)===attempt)manualIconAttempts.delete(url);
  };
 }
 function siteFaviconURL(site){
  try{const u=new URL(site.url);return ['http:','https:'].includes(u.protocol)?u.origin+'/favicon.ico':null}catch{return null}
 }
 // No cross-origin HTML fetch: test the site's root favicon and both providers concurrently.
 function discoverIcon(site,generation=cacheGeneration()){
  let origin;
  try{origin=new URL(site.url).origin}catch{origin=site.url}
  const key=origin;
  if(!iconLookups.has(key)){
   const own=siteFaviconURL(site),host=publicHost(site.url),full=encodeURIComponent(site.url);
   const candidates=[];
   if(own){
    candidates.push({url:own,timeout:4200});
    candidates.push({url:origin+'/favicon.svg',timeout:4200});
    candidates.push({url:origin+'/apple-touch-icon.png',timeout:4200});
   }
   if(host){
    candidates.push({url:'https://www.google.com/s2/favicons?domain='+encodeURIComponent(host)+'&sz=64',timeout:5200});
    candidates.push({url:'https://api.xinac.net/icon/?url='+full,timeout:5200});
    candidates.push({url:'https://a.favicon.im/'+encodeURIComponent(host)+'?throw-error-on-404=true',timeout:5200});
   }
   const direct=candidates.filter(item=>item.url.startsWith(origin+'/')&&!failedRecently(item.url));
   const providers=candidates.filter(item=>!item.url.startsWith(origin+'/')&&!failedRecently(item.url));
   let task;
    task=probeAny(direct,generation,1)
    .catch(()=>probeAny(providers,generation,1))
    .catch(()=>null)
    .finally(()=>{if(iconLookups.get(key)===task)iconLookups.delete(key)});
   iconLookups.set(key,task);
  }
  return iconLookups.get(key);
 }
 const iconResolutions=new Map();
 function resolveIcon(site,generation=cacheGeneration()){
  const key=site.url;
  if(!iconResolutions.has(key)){
   let task;
   task=discoverIcon(site,generation).finally(()=>{if(iconResolutions.get(key)===task)iconResolutions.delete(key)});
   iconResolutions.set(key,task);
  }
  return iconResolutions.get(key);
 }
 // Store readable remote image bytes separately from discovered URL records.
 const MANUAL_CACHE='astral-manual-icons-v1',MANUAL_LIMIT=256,MANUAL_MAX_BYTES=256*1024;
 const manualCacheJobs=new Map(),iconDisplays=new WeakMap();
 function cacheableManualURL(url){
  try{const u=new URL(url);return ['http:','https:'].includes(u.protocol)&&!u.hash&&!u.username&&!u.password&&!privateIconURL(url)&&'caches' in globalThis}catch{return false}
 }
 async function readManualCache(url,generation){
  try{
   const cache=await caches.open(MANUAL_CACHE),response=await cache.match(url);
   if(!response||cacheGeneration()!==generation)return null;
   return {blob:await response.blob(),updated:Number(response.headers.get('x-astral-updated'))||0};
  }catch{return null}
 }
 async function fetchManualCache(url,generation,refresh=false){
  const key=generation+'\n'+url, retry='manual-cache:'+url;
  if(failedRecently(retry)||cacheGeneration()!==generation)return null;
  if(manualCacheJobs.has(key))return manualCacheJobs.get(key);
  let task;
  task=(async()=>{
   let cache;
   try{cache=await caches.open(MANUAL_CACHE)}catch{return null}
   const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),4500);
   let blob;
   try{
    const response=await fetch(url,{mode:'cors',credentials:'omit',cache:refresh?'no-cache':'default',signal:controller.signal});
    if(!response.ok||Number(response.headers.get('content-length'))>MANUAL_MAX_BYTES)throw Error('Invalid icon response');
    blob=await response.blob();
    if(!blob.type.startsWith('image/')||!blob.size||blob.size>MANUAL_MAX_BYTES)throw Error('Invalid icon size or type');
    const image=new Image(),objectURL=URL.createObjectURL(blob);
    try{
     image.src=objectURL;
     await image.decode();
     if(!image.naturalWidth||!image.naturalHeight)throw Error('Invalid image');
    }finally{URL.revokeObjectURL(objectURL)}
   }catch{
    if(cacheGeneration()===generation)markIconFailure(retry);
    return null;
   }finally{clearTimeout(timer)}
   if(cacheGeneration()!==generation)return null;
   clearIconFailure(retry);clearIconFailure(url);
   try{
    await cache.put(url,new Response(blob,{headers:{'Content-Type':blob.type,'x-astral-updated':String(Date.now())}}));
    const keys=await cache.keys();
    await Promise.all(keys.slice(0,Math.max(0,keys.length-MANUAL_LIMIT)).map(key=>cache.delete(key)));
   }catch{} // Quota or unavailable storage must not prevent display.
   return cacheGeneration()===generation?blob:null;
  })().finally(()=>{if(manualCacheJobs.get(key)===task)manualCacheJobs.delete(key)});
  manualCacheJobs.set(key,task);return task;
 }
 function setFavicon(img,site,fallback=INLINE_ICON_FALLBACK){
  const custom=site.iconMode==='custom'&&typeof site.icon==='string'&&!!site.icon.trim();
  const manual=custom?site.icon.trim():null;
  const saved=iconRecords()[site.url];
  const started=cacheGeneration();let serial=0,refreshing=false,displayTimer=null,finishManual=null,objectURL=null;
  // Never leave a newly-created navigation cell blank while cache/network work is pending.
  img.onload=img.onerror=null;img.src=INLINE_ICON_FALLBACK;
  function release(){
   clearTimeout(displayTimer);
   if(finishManual){finishManual(null);finishManual=null}
   if(objectURL){URL.revokeObjectURL(objectURL);objectURL=null}
  }
  iconDisplays.get(img)?.();
  const cancel=()=>{++serial;release();img.onload=img.onerror=null};
  iconDisplays.set(img,cancel);
  const active=()=>iconDisplays.get(img)===cancel&&cacheGeneration()===started;
  function display(src,fromDiscovery=false,blob=null){
   if(!active())return;
   release();
   if(src===fallback)src=INLINE_ICON_FALLBACK;
   const token=++serial;
   if(blob){objectURL=URL.createObjectURL(blob);src=objectURL}
   const settle=src===manual&&!fromDiscovery?beginManualIcon(src,started):null;
   finishManual=settle;
   const current=()=>token===serial&&active();
   function failed(){
    if(!current()){settle?.(null);if(token===serial)release();return}
    clearTimeout(displayTimer);
    if(src===fallback||src===INLINE_ICON_FALLBACK){
     ++serial;release();img.onload=img.onerror=null;img.src=INLINE_ICON_FALLBACK;return;
    }
    if(blob){
     // A corrupt local cache entry must not block the original URL.
     caches.open(MANUAL_CACHE).then(cache=>cache.delete(manual)).catch(()=>{});
     if(failedRecently(manual))showAutomatic();else display(manual);
     return;
    }
    if(src===manual&&!fromDiscovery){
     settle?.(false);
     if(failedRecently(manual))showAutomatic(true);else display(fallback);
     return;
    }
    markIconFailure(src);
    if(iconRecords()[site.url]?.url===src)dropIconRecord(site.url);
    display(fallback);
    if(!fromDiscovery)refreshFallback();
   }
   function loaded(){
    if(!current()){settle?.(null);if(token===serial)release();return}
    if(!img.naturalWidth||!img.naturalHeight){failed();return}
    clearTimeout(displayTimer);settle?.(true);
    if(objectURL){URL.revokeObjectURL(objectURL);objectURL=null}
    if(!blob&&src!==manual&&src!==fallback){
     clearIconFailure(src);
     if(fromDiscovery)saveIconRecord(site.url,src);
    }
   }
   img.onerror=failed;img.onload=loaded;img.src=src;
   if(src!==fallback&&src!==INLINE_ICON_FALLBACK){
    displayTimer=setTimeout(()=>{
     if(!current()){settle?.(null);if(token===serial)release();return}
     if(img.complete&&img.naturalWidth>0&&img.naturalHeight>0)loaded();else failed();
    },MANUAL_ICON_TIMEOUT);
   }
  }
  function refreshFallback(allowCustomFallback=false){
   if(refreshing||!active())return;
   refreshing=true;
   resolveIcon(site,started).then(found=>{
    if(!active()||!found||failedRecently(found))return;
    // Only fall back to automatic discovery after the custom URL fails.
    if(!allowCustomFallback){
     const latest=(read().sites||[]).some(group=>(group.list||[]).some(entry=>
      entry.url===site.url&&entry.title===site.title&&entry.iconMode==='custom'&&
      typeof entry.icon==='string'&&!!entry.icon.trim()));
     if(custom||latest||!active())return;
    }
    if(img.src===found&&img.complete&&img.naturalWidth>=16&&img.naturalHeight>=16)saveIconRecord(site.url,found);
    else display(found,true);
   }).catch(()=>{}).finally(()=>{refreshing=false});
  }
  function showAutomatic(allowCustomFallback=false){
   if(!active())return;
   const record=iconRecords()[site.url],cached=record?.url;
   if(cached&&!failedRecently(cached)&&cached!==manual){
    display(cached);
    if(Date.now()-(record.updated||0)>=ICON_TTL)refreshFallback(allowCustomFallback);
   }else{
    if(cached&&failedRecently(cached))dropIconRecord(site.url);
    display(fallback);refreshFallback(allowCustomFallback);
   }
  }
  async function showManual(){
   const record=await readManualCache(manual,started);
   if(!active())return;
   if(record?.blob?.size){
    display(manual,false,record.blob);
    const token=serial;
    if(Date.now()-record.updated>=ICON_TTL&&!failedRecently(manual)){
     const fresh=await fetchManualCache(manual,started,true);
     if(fresh&&active()&&token===serial)display(manual,false,fresh);
    }
    return;
   }
   if(failedRecently(manual)){showAutomatic();return}
   const fresh=await fetchManualCache(manual,started);
   if(!active())return;
   if(fresh)display(manual,false,fresh);
   else if(failedRecently(manual))showAutomatic(true);
   // Cache/CORS failure alone must not prevent the original <img> URL from loading.
  }
  if(custom){
   if(cacheableManualURL(manual)){
    display(manual);
    showManual().catch(()=>{if(active()){if(failedRecently(manual))showAutomatic();else display(manual)}});
   }else if(failedRecently(manual))showAutomatic();else display(manual);
  }else showAutomatic();
  return manual||(saved?.url||fallback);
 }
 // Embed actual image bytes in exported JSON. Cross-origin image display alone
 // does not grant permission to read its bytes; a CORS-enabled response is required.
 async function iconDataURL(url, timeout=4500){
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),timeout);
  try{
   const response=await fetch(url,{mode:'cors',credentials:'omit',signal:controller.signal});
   if(!response.ok)throw Error('HTTP '+response.status);
   const blob=await response.blob();
   if(!blob.type.startsWith('image/') || !blob.size || blob.size>1024*1024)throw Error('不是有效的图标文件');
   return await new Promise((resolve,reject)=>{
    const reader=new FileReader();reader.onload=()=>resolve(reader.result);
    reader.onerror=()=>reject(reader.error||Error('读取图标失败'));
    reader.readAsDataURL(blob);
   });
  }finally{clearTimeout(timer)}
 }

 // Only the exported snapshot is changed; local settings keep original icons.
 async function compactIcon(source){
  const img=new Image();let objectURL=null;
  try{
   if(/^data:image\//i.test(source))img.src=source;
   else{
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),4500);
    let blob;
    try{
     const res=await fetch(source,{mode:'cors',credentials:'omit',signal:controller.signal});
     if(!res.ok)throw Error('HTTP '+res.status);
     blob=await res.blob();
     if(!blob.type.startsWith('image/')||!blob.size||blob.size>1024*1024)throw Error('无效图标');
    }finally{clearTimeout(timer)}
    objectURL=URL.createObjectURL(blob);img.src=objectURL;
   }
   await img.decode();
   if(!img.naturalWidth||!img.naturalHeight)throw Error('无法解码图标');
   // Preserve aspect ratio and optical margins; trim only excess transparency.
   const sw=img.naturalWidth,sh=img.naturalHeight;
   const sampleScale=Math.min(1,256/Math.max(sw,sh));
   const scan=document.createElement('canvas');
   scan.width=Math.max(1,Math.round(sw*sampleScale));
   scan.height=Math.max(1,Math.round(sh*sampleScale));
   const sc=scan.getContext('2d',{willReadFrequently:true});
   if(!sc)throw Error('无法创建画布');
   sc.drawImage(img,0,0,scan.width,scan.height);
   const pixels=sc.getImageData(0,0,scan.width,scan.height).data;
   let l=scan.width,t=scan.height,r=-1,b=-1;
   for(let y=0;y<scan.height;y++)for(let x=0;x<scan.width;x++){
    if(pixels[(y*scan.width+x)*4+3]>16){
     l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y);
    }
   }
   if(r<l||b<t)throw Error('空白图标');
   let left=0,top=0,cropW=sw,cropH=sh;
   const visibleW=(r-l+1)/scan.width,visibleH=(b-t+1)/scan.height;
   if(visibleW<0.82||visibleH<0.82){
    const padX=Math.max(1,Math.round((r-l+1)*0.06));
    const padY=Math.max(1,Math.round((b-t+1)*0.06));
    const x0=Math.max(0,l-padX),y0=Math.max(0,t-padY);
    const x1=Math.min(scan.width,r+1+padX),y1=Math.min(scan.height,b+1+padY);
    left=x0*sw/scan.width;top=y0*sh/scan.height;
    cropW=(x1-x0)*sw/scan.width;cropH=(y1-y0)*sh/scan.height;
   }


   const canvas=document.createElement('canvas');canvas.width=32;canvas.height=32;
   const ctx=canvas.getContext('2d');if(!ctx)throw Error('无法创建画布');
   const scale=Math.min(32/cropW,32/cropH);
   const w=cropW*scale,h=cropH*scale;
   ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
   ctx.drawImage(img,left,top,cropW,cropH,(32-w)/2,(32-h)/2,w,h);
   // Prefer PNG when WebP saves little, preserving crisp icons.
   const png=canvas.toDataURL('image/png');
   const webp=canvas.toDataURL('image/webp',0.82);
   const result=webp.startsWith('data:image/webp;')&&webp.length<png.length*0.9?webp:png;
   if(result.length>120*1024)throw Error('图标压缩后仍然过大');
   return result;
  }finally{if(objectURL)URL.revokeObjectURL(objectURL)}
 }
 // Internal/private hosts are fragile across networks and devices. Try to
 // embed their icon bytes, but never treat a CORS failure as proof of outage.
 function privateIconURL(source){
  try{
   const u=new URL(source),h=u.hostname.toLowerCase().replace(/\.$/,'');
   if(!['http:','https:'].includes(u.protocol))return false;
   if(h==='localhost'||h.endsWith('.localhost')||h.endsWith('.local')||h.endsWith('.internal')||h.endsWith('.lan')||h.endsWith('.home')||h.endsWith('.test')||h.endsWith('.intranet'))return true;
   if(h.startsWith('['))return h==='[::1]'||h.startsWith('[fc')||h.startsWith('[fd')||h.startsWith('[fe8')||h.startsWith('[fe9')||h.startsWith('[fea')||h.startsWith('[feb');
   const octets=h.split('.');
   if(octets.length===4&&octets.every(v=>/^\d{1,3}$/.test(v)&&Number(v)<=255)){
    const x=octets.map(Number);
    return x[0]===10||x[0]===127||x[0]===0||x[0]===169&&x[1]===254||x[0]===172&&x[1]>=16&&x[1]<=31||x[0]===192&&x[1]===168||x[0]===100&&x[1]>=64&&x[1]<=127;
   }
   // Unqualified hostnames are commonly local DNS names.
   return !h.includes('.');
  }catch{return false}
 }
 function imageReachable(source,timeout=2800){
  return new Promise(resolve=>{
   const img=new Image();let finished=false;
   const finish=ok=>{if(finished)return;finished=true;clearTimeout(timer);img.onload=img.onerror=null;resolve(ok)};
   const timer=setTimeout(()=>finish(false),timeout);
   img.onload=()=>finish(true);img.onerror=()=>finish(false);img.src=source;
  });
 }
 async function exportSitesWithIcons(sites){
  const snapshot=structuredClone(sites),pending=new Map(),unresolved=[],jobs=[];
  for(const group of snapshot)for(const site of group.list){
   if(site.iconMode==='auto'){delete site.icon;delete site.iconMode;continue;}
   delete site.iconMode;
   const source=typeof site.icon==='string'?site.icon.trim():'';
   // Empty icon fields use the original lazy /favicon.ico behavior on import.
   if(!source)continue;
   const label=site.title||site.url||source;
   if(/^data:image\//i.test(source)){
    if(!pending.has(source))pending.set(source,compactIcon(source).then(value=>({value})).catch(()=>({value:null})));
    jobs.push({site,source,label,kind:'embedded'});
   }else if(/^https?:\/\//i.test(source)){
    const local=privateIconURL(source);
    if(!pending.has(source))pending.set(source,(async()=>{
     if(local){
      try{return {value:await compactIcon(source)}}catch{return {value:null}}
     }
     const reachable=await imageReachable(source);
     return {value:null,warning:reachable?null:'远程图标当前无法加载'};
    })());
    jobs.push({site,source,label,kind:local?'private':'remote'});
   }else unresolved.push(label+'：不支持的图标来源');
  }
  await Promise.all(pending.values());
  for(const {site,source,label,kind} of jobs){
   const result=await pending.get(source);
   if(result.value)site.icon=result.value;
   else if(result.warning)unresolved.push(label+'：'+result.warning);
   else if(kind==='embedded')unresolved.push(label+'：原始内嵌图标压缩失败，已保留原值');
  }
  return {sites:snapshot,unresolved};
 }
 function plain(x){return x!==null&&typeof x==='object'&&!Array.isArray(x)}
 function validate(input){
  if(!plain(input))throw Error('配置必须是 JSON 对象');
  if(input.config!==undefined&&!plain(input.config))throw Error('选项区格式错误');
  if(input.css!==undefined&&!plain(input.css))throw Error('css 格式错误');
  if(input.sites!==undefined&&!Array.isArray(input.sites))throw Error('导航区格式错误');
  // Older extension exports can omit icon or use null; normalize instead of rejecting the whole import.
  const sites=(input.sites||[]).map((g,i)=>{
   if(!plain(g))throw Error('第 '+(i+1)+' 个导航分组格式错误');
   const entries=Array.isArray(g.list)?g.list:(Array.isArray(g.sites)?g.sites:null);
   if(!entries)throw Error('第 '+(i+1)+' 个导航分组缺少 list 数组');
   return {...g,name:String(g.name??''),list:entries.map((item,j)=>{
    if(!plain(item))throw Error('导航条目格式错误：'+(i+1)+' / '+(j+1));
    const icon=typeof item.icon==='string'?item.icon:'';
    const obsolete=retiredIconURL(icon)&&item.iconMode!=='custom';
    return {...item,title:String(item.title??''),url:String(item.url??''),icon:obsolete||item.iconMode==='auto'||!icon.trim()?'':icon,iconMode:obsolete||item.iconMode==='auto'||!icon.trim()?'auto':'custom'};
   })};
  });
  const config={...ASTRAL_DEFAULTS.config,...(input.config||{})};
  if(Object.hasOwn(config,'syncEnabled') && typeof config.syncEnabled!=='boolean')throw Error('syncEnabled 必须为 true 或 false');
  for(const k of ['title','weatherCity'])if(typeof config[k]!=='string')throw Error(k+' 类型错误');
  for(const k of ['newTabOpen'])if(typeof config[k]!=='boolean')throw Error(k+' 类型错误');
  config.useBigImage=[0,1,2].includes(Number(config.useBigImage))?Number(config.useBigImage):2;

  config.bingMaxHistory=Number.isInteger(Number(config.bingMaxHistory))&&Number(config.bingMaxHistory)>=1&&Number(config.bingMaxHistory)<=8?Number(config.bingMaxHistory):8;
  delete config.wallpaperIntervalDays;
  config.weatherLatitude=Number(config.weatherLatitude);config.weatherLongitude=Number(config.weatherLongitude);
  if(!Number.isFinite(config.weatherLatitude)||Math.abs(config.weatherLatitude)>90||!Number.isFinite(config.weatherLongitude)||Math.abs(config.weatherLongitude)>180)throw Error('天气经纬度无效');
  config.weatherMode=config.weatherMode==='off'?'off':'native';
  config.weatherLocationMode=config.weatherLocationMode==='auto'?'auto':'manual';
  // Preserve extension-only preferences as opaque data for round-trip compatibility.
  const nested=config.extensionFeatures;
  if(nested&&typeof nested==='object'&&!Array.isArray(nested))for(const key of ['autoChange','autoDownload','downloadDir','userImage','userImageSrc'])if(!Object.prototype.hasOwnProperty.call(config,key)&&Object.prototype.hasOwnProperty.call(nested,key))config[key]=nested[key];
  for(const key of ['weatherSrc','weatherLegacySrc','_astralWeatherBridge','downloadDirEdited','wallpaperIndex','extensionFeatures'])delete config[key];
  const css={...ASTRAL_DEFAULTS.css,...(input.css||{})};
  if(typeof css.index!=='string')css.index='';delete css.weather;delete css.version;
  return {config,sites,css};
 }
 function safeGet(key){try{return localStorage.getItem(key)}catch(e){console.warn('存储不可读取',e);return null}}
 function safeSet(key,value){try{localStorage.setItem(key,value)}catch(e){throw Error('浏览器无法保存设置：'+(e.message||e))}}
 function read(){let data={};try{const s=safeGet(KEY)??safeGet(LEGACY_KEY);if(s)data=JSON.parse(s);else{for(const k of ['config','sites','css']){const v=safeGet(k);if(v!==null)data[k]=JSON.parse(v)}}}catch(e){console.warn('读取配置失败',e)}try{
  const normalized=validate(data);
  const hadRetired=Array.isArray(data.sites)&&data.sites.some(group=>Array.isArray(group.list)&&group.list.some(site=>retiredIconURL(site.icon)&&site.iconMode!=='custom'));
  if(hadRetired){try{safeSet(KEY,JSON.stringify(normalized))}catch(e){console.warn('旧图标配置迁移未能保存',e)}}
  return normalized;
 }catch(e){console.warn('配置校验失败',e);return validate({})}}
 // Resolve from this script so a nested deployment and every settings page use the same preset.
 const presetURL=new URL('../AstralNewTab.json',document.currentScript.src);
 const hasSettings=()=>[KEY,LEGACY_KEY,'config','sites','css'].some(key=>safeGet(key)!==null);
 // Only user settings need a one-time rename; all generated caches are disposable.
 function adoptLegacySettings(){
  const legacy=safeGet(LEGACY_KEY);
  if(legacy===null)return;
  const current=safeGet(KEY);
  if(current!==null){
   // A verified new copy is authoritative; an interrupted previous migration
   // may have left the old key behind.
   try{validate(JSON.parse(current));localStorage.removeItem(LEGACY_KEY);return}catch{}
  }
  const normalized=validate(JSON.parse(legacy));
  const value=JSON.stringify(normalized);
  safeSet(KEY,value);
  if(safeGet(KEY)!==value)throw Error('用户配置迁移校验失败');
  localStorage.removeItem(LEGACY_KEY);
 }
 async function refreshOnCacheSchemaChange(){
  const refresh=async()=>{
   if(safeGet(INITIALIZED_SCHEMA)===CACHE_SCHEMA_VERSION)return;
   const errors=await clearRuntimeCaches();
   if(errors.length){console.warn('缓存清理未完成；下次启动将重试',errors);return}
   safeSet(INITIALIZED_SCHEMA,CACHE_SCHEMA_VERSION);
   localStorage.removeItem('astral.web.initialized-build');
  };
  if(navigator.locks?.request)await navigator.locks.request('astral-web-cache-upgrade',refresh);
  else await refresh();
 }

 async function readPreset(){
  const response=await fetch(presetURL,{cache:'no-store',signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw Error('无法读取预设 AstralNewTab.json');
  const raw=await response.json();
  if(!raw?.config||!Array.isArray(raw.sites))throw Error('默认配置不完整，请检查选项和导航设置。');
  const preset=validate(raw);
  Object.assign(ASTRAL_DEFAULTS,preset);
  return preset;
 }
 let initializing=null;
 function initializeFromFile(){
  if(initializing)return initializing;
  const task=initializeLocal();
  initializing=task.finally(()=>{initializing=null});
  return initializing;
 }
 async function initializeLocal(){
  try{adoptLegacySettings()}catch(e){throw Error('原有用户配置迁移失败，已保留旧数据：'+String(e.message||e))}
  const saved=safeGet(KEY);
  if(saved){
   let complete=false;
   try{
    const data=JSON.parse(saved);
    if(data.config&&Array.isArray(data.sites)&&data.css&&
       Object.keys(ASTRAL_DEFAULTS.config).every(key=>Object.hasOwn(data.config,key))){
     const normalized=validate(data);
     if(Object.hasOwn(data.css,'version'))safeSet(KEY,JSON.stringify({...data,css:normalized.css}));
     complete=true;
    }
   }catch{/* Validate older settings after loading their missing defaults. */}
   if(complete){await refreshOnCacheSchemaChange();return false}
  }
  const preset=await readPreset();
  if(hasSettings()){
   // Re-read after awaiting the file so edits made during loading take priority.
   // Persist normalized legacy data once, retaining explicit false and empty lists.
   const current=safeGet(KEY);
   let data;
   try{
    if(current!==null)data=JSON.parse(current);
    else{
     data={};
     for(const key of ['config','sites','css']){
      const value=safeGet(key);
      if(value!==null)data[key]=JSON.parse(value);
     }
    }
    const normalized=validate(data);
    safeSet(KEY,JSON.stringify(normalized));
   }catch(error){
    // Invalid saved data must never silently turn into a new empty collection.
    throw Error('本机配置无法读取，请检查或重新导入。'+String(error.message||error));
   }
   await refreshOnCacheSchemaChange();
   return false;
  }
  safeSet(KEY,JSON.stringify(preset));
  await refreshOnCacheSchemaChange();
  return true;
 }
 // Reset only derived data, without touching configuration, uploads or custom URLs.
 async function clearRuntimeCaches(){
  localStorage.setItem(CACHE_GENERATION,String(Date.now())+'-'+Math.random());
  iconLookups.clear();iconResolutions.clear();manualIconAttempts.clear();manualCacheJobs.clear();
  const errors=[];
  try{
   for(const key of Object.keys(localStorage)){
    if(key.startsWith('astral.weather.')||key.startsWith('astral.bing.')||
       key.startsWith('astral.wallpaper.')||key.startsWith('astral.web.icons')||
       key.startsWith('astral.web.icon-failures')||key.startsWith('astral.web.custom-icon-failures')||
       key==='astral.cache.generation.v1')localStorage.removeItem(key);
   }
  }catch(e){errors.push('本地缓存：'+e.message)}
  if('indexedDB' in window){
   try{
    const database=await new Promise((resolve,reject)=>{
     const req=indexedDB.open('astral-wallpaper',1);
     req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains('images'))req.result.createObjectStore('images')};
     req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
    });
    try{if(database.objectStoreNames.contains('images'))await new Promise((resolve,reject)=>{
     const tx=database.transaction('images','readwrite');tx.objectStore('images').clear();
     tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error||Error('清理失败'));
    })}finally{database.close()}
   }catch(e){errors.push('壁纸图片：'+e.message)}
   // Old image database contains only generated Bing blobs. A blocked delete
   // is nonfatal because the new code never reads that database.
   try{
    await new Promise(resolve=>{
     const req=indexedDB.deleteDatabase('astral-wallpaper-v1');
     const timer=setTimeout(resolve,1500);
     req.onsuccess=req.onerror=req.onblocked=()=>{clearTimeout(timer);resolve()};
    });
   }catch{}
  }
  if('caches' in window)try{
   const names=await caches.keys();
   for(const name of names)if(name.startsWith('astral-'))await caches.delete(name);
  }catch(e){errors.push('Cache Storage：'+e.message)}
  return errors;
 }
 async function restorePreset(){
  const preset=await readPreset();
  const errors=await clearRuntimeCaches();
  safeSet(KEY,JSON.stringify(preset));
  if(errors.length)console.warn('部分缓存清理失败',errors);
  return preset;
 }
 function write(data){const merged=validate({...read(),...data});safeSet(KEY,JSON.stringify(merged));return merged}
 function replace(data){const normalized=validate(data);safeSet(KEY,JSON.stringify(normalized));return normalized}
 function notify(message,title='提示'){let box=document.getElementById('astral-toast');if(!box){box=document.createElement('div');box.id='astral-toast';Object.assign(box.style,{position:'fixed',bottom:'24px',left:'50%',transform:'translateX(-50%)',padding:'10px 18px',background:'var(--toast-bg,#20252ddd)',color:'var(--toast-text,white)',borderRadius:'8px',zIndex:'99999',maxWidth:'80vw',font:'14px sans-serif'});document.body.append(box)}box.textContent=(message==null||String(message)==='')?String(title||'提示'):(title?String(title)+'：':'')+String(message);box.hidden=false;clearTimeout(notify.timer);notify.timer=setTimeout(()=>box.hidden=true,4500)}
 function download(blob,name){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.style.display='none';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000)}
 return {read,write,replace,validate,safeGet,safeSet,initializeFromFile,restorePreset,clearRuntimeCaches,cacheGeneration,notify,download,favicon,setFavicon,discoverIcon,resolveIcon,exportSitesWithIcons,defaults:ASTRAL_DEFAULTS};
})();

/* wallpaper.js */
/**************************************************
*   by rongpengli
*   https://github.com/rongpengli/
**************************************************/
const AstralWallpaper=(()=>{
 const DB='astral-wallpaper', STORE='images', META='astral.bing.metadata', CURRENT='astral.wallpaper.current';
 const TTL=60*60*1000;
 let activeUrl=null,hasWallpaper=false;
 // iPadOS may advertise a desktop Mac user agent.
 const ua=navigator.userAgent;
 const mobileWebKit=/iPhone|iPad|iPod/i.test(ua)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
 // The options page shares cache configuration, not homepage scroll control.
 const isHomepage=!!document.querySelector('body > #navs')&&!!document.querySelector('body > #date');
 const edgeWallpaper=isHomepage&&/AppleWebKit/i.test(ua)&&(mobileWebKit||(!/Chrome|Chromium|Edg|OPR|Android/i.test(ua)&&/Safari/i.test(ua)));
 const root=document.documentElement;
 // Prefer native scroll-driven wallpaper painting on mobile WebKit.
 // Older versions retain the JavaScript compensation path.
 const nativeScrollPaint=edgeWallpaper&&mobileWebKit&&
  typeof CSS!=='undefined'&&CSS.supports('animation-timeline','scroll(root block)')&&
  CSS.supports('animation-duration','auto');
 let flow=null;
 if(edgeWallpaper){
  root.setAttribute('data-astral-webkit','');
  if(mobileWebKit)root.setAttribute('data-astral-mobile-webkit','');
  flow=document.createElement('div');
  flow.className='astral-content-flow';
  for(const el of document.querySelectorAll('body > header, body > #date, body > #navs, body > footer'))flow.append(el);
  document.body.prepend(flow);
 }
 let displayedSource=null, edgeFade=null, initialOffsetDone=false;
 let lastMin=null, layoutHeight=0, edgeFrame=0, desktopPriming=false;
 const MOBILE_SETTLE_MS=150, MOBILE_SETTLE_EPSILON=1;
 const mobileNativeScrollEnd=mobileWebKit&&('onscrollend' in document||'onscrollend' in window);
 let mobileBounds=null,mobileFrame=0,mobileIdle=0,mobileTouchActive=false,mobilePaintY=null;
 let nativePaintRange=null;
 // A root scroll timeline covers the entire physical scroll range, including
 // the technical reserves, rather than the restricted foreground range.
 const refreshNativePaintRange=()=>{
  if(!nativeScrollPaint)return;
  const scroller=document.scrollingElement||root;
  const range=Math.max(0,scroller.scrollHeight-scroller.clientHeight);
  if(range!==nativePaintRange){
   nativePaintRange=range;
   document.body.style.setProperty('--astral-native-scroll-range',`${range}px`);
  }
  root.toggleAttribute('data-astral-native-scroll-paint',range>0);
 };
 // Mobile scrolling is asynchronous: keep layout reads out of the scroll hot path.
 const mobileReadBounds=()=>{
  if(!mobileBounds)mobileBounds=edgeBounds();
  return mobileBounds;
 };
 const paintMobileScroll=()=>{
  if(nativeScrollPaint&&nativePaintRange>0)return;
  const y=window.scrollY;
  // Scope the mobile offset to the wallpaper owner. The temporary fade
  // overlay is a body child and inherits the same value.
  if(y!==mobilePaintY){mobilePaintY=y;document.body.style.setProperty('--astral-scroll-y',`${y}px`)}
 };
 const settleMobileScroll=()=>{
  if(mobileTouchActive)return;
  clearTimeout(mobileIdle);mobileIdle=0;
  // Re-measure at settlement: browser chrome can change the viewport during momentum.
  mobileBounds=null;
  refreshNativePaintRange();
  const {min,max}=mobileReadBounds();
  const y=Math.max(min,Math.min(max,window.scrollY+(lastMin===null?0:min-lastMin)));
  lastMin=min;
  if(initialOffsetDone&&Math.abs(window.scrollY-y)>MOBILE_SETTLE_EPSILON)window.scrollTo({top:y,left:0,behavior:'auto'});
  paintMobileScroll();
 };
 const queueMobileSettle=()=>{
  clearTimeout(mobileIdle);
  // Keep the watchdog armed even when scrollend is advertised. Safari may
  // omit scrollend during rubber-banding or a toolbar transition.
  mobileIdle=setTimeout(settleMobileScroll,MOBILE_SETTLE_MS);
 };
 const scheduleMobilePaint=()=>{
  if(!mobileFrame)mobileFrame=requestAnimationFrame(()=>{mobileFrame=0;refreshNativePaintRange();paintMobileScroll()});
 };
 // Paint directly from the passive scroll event instead of waiting for
 // an additional animation frame. Other lifecycle events still use rAF.
 const onMobileScroll=()=>{paintMobileScroll();queueMobileSettle()};
 const invalidateMobileBounds=()=>{
  mobileBounds=null;
  queueMobileSettle();
  scheduleMobilePaint();
 };
 // Technical reserves at both edges are excluded from the user scroll range.
 const edgeBounds=()=>{
  const scroller=document.scrollingElement||root;
  const style=getComputedStyle(document.body);
  const top=parseFloat(style.paddingTop)||0;
  const physicalMax=Math.max(0,scroller.scrollHeight-root.clientHeight);
  const min=Math.min(top,physicalMax);
  // On desktop the foreground height, not the overscan document height,
  // determines how much scrolling the user actually needs.
  const viewportHeight=mobileWebKit?root.clientHeight:(layoutHeight||root.clientHeight);
  const contentOverflow=Math.max(0,Math.ceil(flow.getBoundingClientRect().height)-viewportHeight);
  return {min,max:Math.min(physicalMax,min+contentOverflow)};
 };
 const syncDesktopScroll=()=>{
  const height=root.clientHeight;
  if(height>0&&height!==layoutHeight){
   layoutHeight=height;
   root.style.setProperty('--astral-layout-height',`${height}px`);
  }
  const {min,max}=edgeBounds();
  root.toggleAttribute('data-astral-scroll-locked',max-min<=1);
  // Preserve the logical foreground position when the technical top reserve changes.
  const desired=window.scrollY+(initialOffsetDone&&lastMin!==null?min-lastMin:0);
  lastMin=min;
  const y=Math.max(min,Math.min(max,desired));
  if(initialOffsetDone&&!desktopPriming&&Math.abs(window.scrollY-y)>.5)window.scrollTo({top:y,left:0,behavior:'auto'});
  root.style.setProperty('--astral-scroll-y',`${Math.max(0,window.scrollY)}px`);
  root.style.setProperty('--astral-foreground-compensation',`${Math.min(0,window.scrollY-min)}px`);
 };
 const scheduleEdgeScroll=()=>{
  if(mobileWebKit){invalidateMobileBounds();return}
  if(!edgeFrame)edgeFrame=requestAnimationFrame(()=>{edgeFrame=0;syncDesktopScroll()});
 };
 const blocksEdge=(delta)=>{
  if(!delta)return false;
  if(!mobileWebKit&&(!initialOffsetDone||desktopPriming||root.hasAttribute('data-astral-scroll-locked')))return true;
  if(!initialOffsetDone)return false;
  const {min,max}=mobileWebKit?mobileReadBounds():edgeBounds();
  if(mobileWebKit&&max-min<=1)return true;
  return (delta<0&&window.scrollY<=min+.5)||(delta>0&&window.scrollY>=max-.5);
 };
 if(edgeWallpaper){
  addEventListener('scroll',mobileWebKit?onMobileScroll:syncDesktopScroll,{passive:true});
  addEventListener('resize',scheduleEdgeScroll,{passive:true});
  addEventListener('pageshow',()=>{
   if(mobileWebKit){mobileTouchActive=false;invalidateMobileBounds()}
   else syncDesktopScroll();
  },{passive:true});
  window.visualViewport?.addEventListener('resize',scheduleEdgeScroll,{passive:true});
  if(typeof ResizeObserver!=='undefined')new ResizeObserver(scheduleEdgeScroll).observe(flow);
  addEventListener('wheel',e=>{
   if(e.ctrlKey)return;
   // A diagonal trackpad gesture can still scroll vertically on a locked page.
   if(!mobileWebKit&&root.hasAttribute('data-astral-scroll-locked')&&e.deltaY){
    if(e.cancelable)e.preventDefault();
    return;
   }
   if(Math.abs(e.deltaX)>Math.abs(e.deltaY))return;
   if(blocksEdge(e.deltaY)&&e.cancelable)e.preventDefault();
  },{passive:false});
  if(!mobileWebKit){
   addEventListener('keydown',e=>{
    if(e.defaultPrevented||e.ctrlKey||e.metaKey||e.altKey||e.target?.closest?.('input,textarea,select,button,[contenteditable],a'))return;
    const delta=({ArrowUp:-1,PageUp:-1,Home:-1,ArrowDown:1,PageDown:1,End:1,' ':e.shiftKey?-1:1})[e.key];
    if(delta&&blocksEdge(delta)&&e.cancelable)e.preventDefault();
   });
  }
  if(mobileWebKit){
   if(mobileNativeScrollEnd)document.addEventListener('scrollend',settleMobileScroll,{passive:true});
   let touch=null;
   addEventListener('touchstart',e=>{
    mobileTouchActive=true;
    touch=e.touches.length===1?{x:e.touches[0].clientX,y:e.touches[0].clientY}:null;
   },{passive:true});
   addEventListener('touchmove',e=>{
    if(!touch||e.touches.length!==1||Math.abs((window.visualViewport?.scale||1)-1)>.01){touch=null;return}
    const point=e.touches[0],dx=touch.x-point.clientX,dy=touch.y-point.clientY;
    touch={x:point.clientX,y:point.clientY};
    if(Math.abs(dy)>Math.abs(dx)&&blocksEdge(dy)&&e.cancelable)e.preventDefault();
   },{passive:false});
   const clearTouch=e=>{if(e.touches.length)return;touch=null;mobileTouchActive=false;queueMobileSettle()};
   addEventListener('touchend',clearTouch,{passive:true});
   addEventListener('touchcancel',clearTouch,{passive:true});
  }
  if(!mobileWebKit)initialEdgeOffset();
  requestAnimationFrame(initialEdgeOffset);
 }
 function initialEdgeOffset(){
  if(mobileWebKit){
   refreshNativePaintRange();
   if(!initialOffsetDone){
    initialOffsetDone=true;
    const {min}=mobileReadBounds();lastMin=min;
    window.scrollTo({top:min,left:0,behavior:'auto'});
   }
   scheduleMobilePaint();queueMobileSettle();return;
  }
  if(!initialOffsetDone)initialOffsetDone=true;
  syncDesktopScroll();
 }
 // Re-arm the desktop glass only after the first real wallpaper is committed.
 // Keep the initial foreground position, and never jump back after user scrolling.
 function primeDesktopGlass(){
  if(mobileWebKit||desktopPriming)return;
  const {min}=edgeBounds();
  if(window.scrollY>min+1)return;
  desktopPriming=true;
  requestAnimationFrame(()=>{
   const {min:target}=edgeBounds();
   if(window.scrollY>target+1){desktopPriming=false;syncDesktopScroll();return}
   // A no-op scrollTo(96) cannot generate a new scroll after early initialization.
   // Temporarily release the clamp and cross the native scroll origin once.
   window.scrollTo({top:0,left:0,behavior:'auto'});
   // Compensate the foreground during the one-frame technical reset.
   // syncDesktopScroll applies the temporary foreground compensation.
   syncDesktopScroll();
   requestAnimationFrame(()=>{
    desktopPriming=false;
    const {min:next}=edgeBounds();
    window.scrollTo({top:next,left:0,behavior:'auto'});
    syncDesktopScroll();
    scheduleEdgeScroll();
   });
  });
 }
 const MAX_CACHE_BYTES=80*1024*1024,MAX_IMAGE_BYTES=15*1024*1024;
 let databasePromise=null;
 function db(){
  if(!('indexedDB' in window))return Promise.reject(Error('IndexedDB unavailable'));
  if(!databasePromise)databasePromise=new Promise((resolve,reject)=>{
   const req=indexedDB.open(DB,1);
   req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains(STORE))req.result.createObjectStore(STORE)};
   req.onsuccess=()=>{
    const database=req.result;
    database.onversionchange=()=>{database.close();databasePromise=null};
    resolve(database);
   };
   req.onerror=()=>{databasePromise=null;reject(req.error)};
   req.onblocked=()=>{databasePromise=null;reject(Error('IndexedDB upgrade blocked'))};
  });
  return databasePromise;
 }
 async function get(key){
  const database=await db();
  return new Promise((resolve,reject)=>{
   const transaction=database.transaction(STORE,'readonly'),request=transaction.objectStore(STORE).get(key);
   request.onsuccess=()=>resolve(request.result?.blob||request.result);
   request.onerror=()=>reject(request.error);
   transaction.onabort=()=>reject(transaction.error||Error('壁纸缓存读取失败'));
  });
 }
 const POLICY='astral.wallpaper.cache-policy', APPLIED_POLICY='astral.wallpaper.cache-applied-policy';
 function cachePolicy(config){
  return JSON.stringify([Math.min(8,Math.max(1,Math.trunc(Number(config.bingMaxHistory))||1)),config.useBigImage,2]);
 }
 async function configure(config,reset=false){
  const policy=cachePolicy(config);
  if(!reset&&localStorage.getItem(APPLIED_POLICY)===policy)return;
  localStorage.setItem(POLICY,policy);
  const [limit]=JSON.parse(policy);
  const cached=cacheRead();
  if(cached){
   const images=cached.images.filter(entry=>validCacheDate(entry.enddate))
    .sort((a,b)=>String(b.enddate).localeCompare(String(a.enddate))).slice(0,limit);
   localStorage.setItem(META,JSON.stringify({updated:reset?0:cached.updated,images}));
   let current=null;try{current=JSON.parse(localStorage.getItem(CURRENT)||'null')}catch{}
   if(current?.enddate&&!images.some(entry=>entry.enddate===current.enddate))localStorage.removeItem(CURRENT);
  }
  if(reset)localStorage.removeItem('astral.wallpaper.selection');
  const complete=await pruneCache(policy);
  if(complete&&localStorage.getItem(POLICY)===policy)localStorage.setItem(APPLIED_POLICY,policy);
  else localStorage.removeItem(APPLIED_POLICY);
 }
 async function pruneCache(policy){
  const [limit,size]=JSON.parse(policy),database=await db(),legacy=new Map(),meta=cacheRead();
  if(meta)for(const entry of meta.images){
   const date=String(entry.enddate||'').replace(/[^0-9]/g,'').slice(0,8);
   if(validCacheDate(date))for(let resolution=0;resolution<3;resolution++){
    try{legacy.set(urlFor(entry,resolution),{date,...wallpaperIdentity(entry,resolution)})}catch{}
   }
  }
  await new Promise((resolve,reject)=>{
   const transaction=database.transaction(STORE,'readwrite'),store=transaction.objectStore(STORE),records=[];
   transaction.oncomplete=resolve;
   transaction.onerror=()=>reject(transaction.error||Error('壁纸缓存清理失败'));
   transaction.onabort=()=>reject(transaction.error||Error('壁纸缓存清理失败'));
   const request=store.openCursor();
   request.onerror=()=>reject(request.error||Error('壁纸缓存读取失败'));
   request.onsuccess=()=>{
    const cursor=request.result;
    if(cursor){
     const value=cursor.value||{},old=legacy.get(cursor.key)||{};
     const identity={
      date:validCacheDate(value.date)?value.date:old.date||'',
      id:value.id||old.id||'',
      resolution:value.resolution||old.resolution||((String(cursor.key).match(/_(UHD|1920x1080|1366x768)\.jpg$/)||[])[1]||'')
     };
     records.push({key:cursor.key,size:(value.blob||value).size||0,at:value.at||0,...identity});
     if(!value.date&&old.date)cursor.update(value instanceof Blob?{blob:value,at:0,...identity}:{...value,...identity});
     cursor.continue();
     return;
    }
    const listedDates=[...new Set((meta?.images||[]).map(entry=>String(entry.enddate||'').replace(/[^0-9]/g,'').slice(0,8)).filter(validCacheDate))].sort((a,b)=>b.localeCompare(a));
    const fallbackDates=[...new Set(records.map(record=>record.date).filter(validCacheDate))].sort((a,b)=>b.localeCompare(a));
    const keepDates=new Set((listedDates.length?listedDates:fallbackDates).slice(0,limit));
    const targetResolution=['1366x768','1920x1080','UHD'][size]||'UHD';
    const candidates=records.filter(record=>validCacheDate(record.date)&&keepDates.has(record.date)&&record.resolution===targetResolution)
     .sort((a,b)=>b.date.localeCompare(a.date)||b.at-a.at);
    let bytes=0;
    const keep=new Set();
    for(const record of candidates){
     if(bytes+record.size>MAX_CACHE_BYTES)continue;
     keep.add(record.key);bytes+=record.size;
    }
    for(const record of records)if(!keep.has(record.key))store.delete(record.key);
   };
  });
  return true;
 }

 async function updateCache(key,value,started=AstralStore.cacheGeneration(),identity={}){
  if(started!==AstralStore.cacheGeneration())return;
  if(!(value instanceof Blob)||!value.type.startsWith('image/')||!value.size||value.size>MAX_IMAGE_BYTES)return;
  const database=await db();
  if(started!==AstralStore.cacheGeneration())return;
  await new Promise((resolve,reject)=>{
   const transaction=database.transaction(STORE,'readwrite'),store=transaction.objectStore(STORE);
   transaction.oncomplete=resolve;
   transaction.onabort=()=>reject(transaction.error||Error('壁纸缓存写入失败'));
   transaction.onerror=()=>reject(transaction.error||Error('壁纸缓存写入失败'));
   store.put({blob:value,at:Date.now(),date:identity.date||'',id:identity.id||'',resolution:identity.resolution||'',name:identity.name||''},key);
  });
  if(started!==AstralStore.cacheGeneration())return;
  const policy=localStorage.getItem(POLICY)||cachePolicy(AstralStore.read().config);
  await pruneCache(policy);
 }

 async function request(url,timeout=6500){const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeout);try{const r=await fetch(url,{signal:controller.signal,cache:'no-store',credentials:'omit'});if(!r.ok)throw Error('HTTP '+r.status);return await r.json()}finally{clearTimeout(timer)}}
 function valid(e){return !!(e&&typeof e.urlbase==='string'&&/^\/th\?id=OHR\.[A-Za-z0-9_-]+(?:\.jpg)?$/i.test(e.urlbase))}
 function normalize(data){if(!data||!Array.isArray(data.images))throw Error('Bing metadata missing images');return data.images.filter(valid).map(e=>({urlbase:e.urlbase,enddate:String(e.enddate||''),copyright:String(e.copyright||'')}))}
 function normalizeAlternate(data){if(data&&Array.isArray(data.images))return normalize(data);const raw=data&&(data.url||data.image||data.imgurl);if(typeof raw!=='string')throw Error('Invalid alternate response');const u=new URL(raw);if(u.protocol!=='https:'||!/(^|\.)bing\.com$/.test(u.hostname))throw Error('Invalid image host');const id=u.searchParams.get('id');const match=(id||'').match(/^(OHR\.[A-Za-z0-9_-]+?)(?:_(?:UHD|1920x1080|1366x768))?\.jpg$/i);if(!match)throw Error('Invalid image id');return [{urlbase:'/th?id='+match[1],enddate:String(data.enddate||data.date||''),copyright:String(data.copyright||'')}];}
 function cacheRead(){try{const c=JSON.parse(localStorage.getItem(META)||'null');if(c&&Array.isArray(c.images)){const images=c.images.filter(valid);if(images.length)return {updated:Number(c.updated)||0,images}}}catch{}return null}
 function historyLimit(){
  try{return Math.min(8,Math.max(1,Math.trunc(Number(JSON.parse(localStorage.getItem(POLICY)||'[]')[0]))||8))}catch{return 8}
 }
 function cacheWrite(images){
  try{
   const limit=historyLimit(),validImages=images.filter(entry=>valid(entry)&&validCacheDate(entry.enddate));
   validImages.sort((a,b)=>String(b.enddate).localeCompare(String(a.enddate)));
   localStorage.setItem(META,JSON.stringify({updated:Date.now(),images:validImages.slice(0,limit)}));
  }catch{}
 }
 async function metadata(count=8,force=false){const started=AstralStore.cacheGeneration();const n=Math.max(1,Math.min(8,historyLimit(),Number(count)||8)),cached=cacheRead();if(!force&&cached&&Date.now()-cached.updated<TTL&&cached.images.length>=n)return cached.images.slice(0,Math.min(n,historyLimit()));
  const bing='https://www.bing.com/HPImageArchive.aspx?format=js&idx=0&n='+n+'&mkt=zh-CN';
  // The Bing JSON endpoint does not expose CORS. A public CORS proxy is attempted first;
  // direct Bing is a best-effort fallback for environments where it is allowed.
  const sources=[
   ()=>request('https://api.allorigins.win/raw?url='+encodeURIComponent(bing),5500),
   ()=>request('https://proxy.cors.dev/'+bing,5500),
   ()=>request(bing,4000),
   ()=>request('https://cn.bing.com/HPImageArchive.aspx?format=js&idx=0&n='+n+'&mkt=zh-CN',4000),
   ()=>request('https://bing.lkin.cn/?region=cn',5500)
  ];
  try{const images=await Promise.any(sources.map(async (source,i)=>{const data=await source();const found=i===4?normalizeAlternate(data):normalize(data);if(found.length<n)throw Error('Bing 返回的历史壁纸数量不足');return found}));if(started===AstralStore.cacheGeneration())cacheWrite(images);return images.slice(0,Math.min(n,historyLimit()))}catch{}
  // Last known metadata is usable even if stale; never erase it after network failure.
  if(cached)return cached.images.slice(0,Math.min(n,historyLimit()));
  throw Error('无法获取最新 Bing 壁纸：跨域代理或网络不可用');
 }
 function wallpaperIdentity(entry,size,url){
  const id=(String(entry?.urlbase||'').match(/OHR\.[A-Za-z0-9_-]+/i)||[])[0]||
   ((String(url||'').match(/[?&]id=(OHR\.[A-Za-z0-9_-]+)/i)||[])[1]||'');
  const date=String(entry?.enddate||'').replace(/[^0-9]/g,'').slice(0,8);
  const resolution=['1366x768','1920x1080','UHD'][size]||'UHD';
  return {date,id,resolution,name:date&&id?`${date}_${id}_${resolution}.jpg`:''};
 }
 function validCacheDate(value){return /^\d{8}$/.test(String(value||''));}
 function urlFor(entry,size){if(!valid(entry))throw Error('Invalid wallpaper');return 'https://www.bing.com'+entry.urlbase.replace(/\.jpg$/i,'')+(['_1366x768.jpg','_1920x1080.jpg','_UHD.jpg'][size]||'_UHD.jpg')}
 function nameFor(entry){return (entry.enddate||"bing")+".jpg"}
 function preload(src){return new Promise((resolve,reject)=>{const img=new Image();const timer=setTimeout(()=>{img.onload=img.onerror=null;reject(Error('壁纸图片加载超时'))},12000);img.onload=()=>{clearTimeout(timer);resolve(img.naturalWidth/img.naturalHeight)};img.onerror=()=>{clearTimeout(timer);reject(Error('壁纸图片加载失败'))};img.src=src})}
 function backgroundLayer(){
  let el=document.getElementById('astral-wallpaper-layer');
  if(!el){el=document.createElement('div');el.id='astral-wallpaper-layer';
   Object.assign(el.style,{position:'fixed',inset:'0',zIndex:'0',pointerEvents:'none',backgroundPosition:'center',backgroundSize:'cover',backgroundRepeat:'no-repeat',backgroundColor:'#e5e5e5'});
   document.body.prepend(el);
  }
  return el;
 }
 // Decode the exact URL used for painting (including the final Blob URL).
 // A decode rejection or slow decoder must not discard an already loaded image.
 async function prepareEdgeImage(src){
  const img=new Image();
  img.src=src;
  if(typeof img.decode==='function'){
   let timer;
   try{await Promise.race([img.decode(),new Promise(resolve=>{timer=setTimeout(resolve,3000)})])}catch{}finally{clearTimeout(timer)}
  }
  return img;
 }
 async function apply(url,blob,ratio){
  const next=blob?URL.createObjectURL(blob):url;
  // Keep the current background visible while Safari decodes the incoming image.
  const animateEdge=edgeWallpaper&&hasWallpaper&&!matchMedia('(prefers-reduced-motion: reduce)').matches;
  const decoded=animateEdge?await prepareEdgeImage(next):null;
  const previous=activeUrl;
  displayedSource=url;
  if(edgeWallpaper){
   // Commit and dispose any preceding transition before creating a new overlay.
   if(edgeFade)edgeFade.finish(true);
   const image=`url("${next}")`;
   const aspect=Number.isFinite(ratio)&&ratio>0?ratio:16/9;
   const commit=()=>{root.style.setProperty('--astral-edge-ratio',String(aspect));root.style.setProperty('--astral-edge-image',image)};
   if(animateEdge&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
    const overlay=document.createElement('div');
    overlay.className='astral-edge-fade';
    overlay.setAttribute('aria-hidden','true');
    overlay.style.backgroundImage=image;
    overlay.style.setProperty('--astral-edge-ratio',String(aspect));
    document.body.prepend(overlay);
    let timer=0,frame1=0,frame2=0,release1=0,release2=0,releaseTimer=0;
    let committed=false;
    const release=()=>{
     if(edgeFade?.finish!==finish)return;
     clearTimeout(timer);clearTimeout(releaseTimer);
     cancelAnimationFrame(frame1);cancelAnimationFrame(frame2);
     cancelAnimationFrame(release1);cancelAnimationFrame(release2);
     overlay.remove();edgeFade=null;
    };
    const finish=(immediate=false)=>{
     if(edgeFade?.finish!==finish)return;
     if(!committed){
      committed=true;
      clearTimeout(timer);cancelAnimationFrame(frame1);cancelAnimationFrame(frame2);
      // Hold the fully opaque overlay while the body background is committed.
      overlay.style.transition='none';overlay.style.opacity='1';
      commit();
     }
     if(immediate){release();return}
     if(release1||releaseTimer)return;
     release1=requestAnimationFrame(()=>{
      release2=requestAnimationFrame(release);
     });
     // Also release when rendering is suspended (e.g. a background tab).
     releaseTimer=setTimeout(release,500);
    };
    // Retain the decoded image until the handoff completes.
    edgeFade={finish,decoded};
    overlay.addEventListener('transitionend',e=>{if(e.target===overlay&&e.propertyName==='opacity')finish()});
    frame1=requestAnimationFrame(()=>{frame2=requestAnimationFrame(()=>{
     overlay.style.opacity='1';
     // Count the fallback interval from the actual start of the transition.
     timer=setTimeout(finish,350);
    })});
   }else{commit()}
   root.setAttribute('data-astral-edge-wallpaper','');
   initialEdgeOffset();
   if(!hasWallpaper&&!mobileWebKit)primeDesktopGlass();
   activeUrl=blob?next:null;hasWallpaper=true;
   if(previous&&previous!==next)setTimeout(()=>URL.revokeObjectURL(previous),15000);
   return;
  }
  const layer=backgroundLayer();
  const oldImage=layer.style.backgroundImage;
  // The new image has already been preloaded. Fade a temporary overlay over the old one.
  if(hasWallpaper && oldImage && !matchMedia('(prefers-reduced-motion: reduce)').matches){
   const overlay=document.createElement('div');
   overlay.className='astral-wallpaper-fade';
   Object.assign(overlay.style,{position:'fixed',inset:'0',pointerEvents:'none',zIndex:'0',backgroundImage:`url("${next}")`,backgroundPosition:'center',backgroundSize:'cover',backgroundRepeat:'no-repeat',opacity:'0',transition:'opacity 250ms ease'});
   layer.after(overlay);
   requestAnimationFrame(()=>requestAnimationFrame(()=>{overlay.style.opacity='1'}));
   setTimeout(()=>{layer.style.backgroundImage=`url("${next}")`;overlay.remove()},330);
  }else{layer.style.backgroundImage=`url("${next}")`}
  activeUrl=blob?next:null;hasWallpaper=true;
  if(previous&&previous!==next)setTimeout(()=>URL.revokeObjectURL(previous),15000);
 }
 const pendingCache=new Map();
 function cacheImage(url,started=AstralStore.cacheGeneration(),entry=null,size=2){
  if(pendingCache.has(url))return pendingCache.get(url);
  const task=fetch(url,{credentials:'omit'}).then(async response=>{
   if(!response.ok)throw Error('image HTTP '+response.status);
   const blob=await response.blob();
   if(blob.type.startsWith('image/'))await updateCache(url,blob,started,wallpaperIdentity(entry,size,url));
  }).finally(()=>pendingCache.delete(url));
  pendingCache.set(url,task);
  return task;
 }
 async function show(entry,size){const url=urlFor(entry,size),name=nameFor(entry);let blob=null,ratio;try{blob=await get(url)}catch{}if(blob){const objectUrl=URL.createObjectURL(blob);try{ratio=await preload(objectUrl)}catch{blob=null;ratio=await preload(url)}finally{URL.revokeObjectURL(objectUrl)}}else{ratio=await preload(url)}
  await apply(url,blob,ratio);try{localStorage.setItem(CURRENT,JSON.stringify({url,name,enddate:entry.enddate||'',size}))}catch{}
  // Fetch for offline caching only after successful display; failures do not hide the wallpaper.
  const started=AstralStore.cacheGeneration();
  if(!blob)cacheImage(url,started,entry,size).catch(()=>{});
  return {url,name,blob};
 }
 async function restore(size=null){let saved;try{saved=JSON.parse(localStorage.getItem(CURRENT)||'null')}catch{}if(!saved||typeof saved.url!=='string'||!(/^https:\/\/(?:cn\.|www\.)?bing\.com\/th\?id=OHR\.[A-Za-z0-9_-]+_(?:UHD|1920x1080|1366x768)\.jpg$/.test(saved.url)||(/^https:\/\/(?:bing\.img\.run|api\.dujin\.org)\/bing\/(?:1366x768|1920x1080)\.php$/.test(saved.url))||(/^https:\/\/bing\.img\.run\/(?:1366x768|1920x1080)\.php$/.test(saved.url))))return false;
  if(size!==null){
   const selected=['1366x768','1920x1080','UHD'][Number(size)]||'UHD';
   const urlResolution=saved.url.match(/_(UHD|1920x1080|1366x768)\.jpg$/)?.[1];
   if(urlResolution&&urlResolution!==selected)return false;
   if(saved.source==='daily-fallback'&&Number(saved.size)!==Number(size))return false;
  }
  let blob=null;try{blob=await get(saved.url)}catch{}const test=blob?URL.createObjectURL(blob):saved.url;let ratio;try{ratio=await preload(test)}catch{return false}finally{if(blob)URL.revokeObjectURL(test)}await apply(saved.url,blob,ratio);return true}

 // Static-host fallback: public daily-image services return an image rather than JSON.
 // This is used only when all Bing metadata providers fail (not a history API).
 async function showDailyFallback(size){
  const sizeName=(["1366x768","1920x1080","1920x1080"][Number(size)]||"1920x1080");
  const urls=[
   'https://bing.img.run/'+sizeName+'.php',
   'https://api.dujin.org/bing/'+sizeName+'.php'
  ];
  for(const url of urls){
   try{
    const ratio=await preload(url);
    await apply(url,null,ratio);
    try{localStorage.setItem(CURRENT,JSON.stringify({url,name:'bing-daily-fallback',size,source:'daily-fallback'}))}catch{}
    return true;
   }catch{}
  }
  return false;
 }
 async function showIfNew(entry,size){
  const url=urlFor(entry,size);
  let saved;try{saved=JSON.parse(localStorage.getItem(CURRENT)||'null')}catch{}
  if(saved&&saved.url===url&&hasWallpaper&&displayedSource===url)return false;
  await show(entry,size);
  return true;
 }
 return {configure,metadata,show,restore,showIfNew,showDailyFallback,hasWallpaper:()=>hasWallpaper};
})();

/* weather.js */
/**************************************************
*   by rongpengli
*   https://github.com/rongpengli/
**************************************************/
/* Open-Meteo weather: browser-side CORS API, no API key. */
const AstralWeather=(()=>{
 let requestSerial=0,activeController=null;
 const descriptions={0:'晴',1:'大致晴朗',2:'局部多云',3:'阴',45:'雾',48:'雾凇',51:'小毛毛雨',53:'毛毛雨',55:'强毛毛雨',61:'小雨',63:'中雨',65:'大雨',71:'小雪',73:'中雪',75:'大雪',80:'阵雨',81:'阵雨',82:'强阵雨',95:'雷雨',96:'雷雨伴冰雹',99:'强雷雨'};
 const cityRequests=new Map();
 function coordinateLabel(latitude,longitude){return Number(latitude).toFixed(3)+'°, '+Number(longitude).toFixed(3)+'°'}
 async function resolveCity(latitude,longitude,force=false){
  if(!Number.isFinite(Number(latitude))||!Number.isFinite(Number(longitude)))return null;
  const key='astral.weather.city:'+Number(latitude).toFixed(3)+','+Number(longitude).toFixed(3);
  try{const cached=JSON.parse(AstralStore.safeGet(key)||'null');if(!force&&cached&&Date.now()-cached.at<(cached.name?86400000:300000))return cached.name}catch{}
  if(cityRequests.has(key))return cityRequests.get(key);
  const started=AstralStore.cacheGeneration();
  const task=(async()=>{
   const reverse=new URL('https://api.bigdatacloud.net/data/reverse-geocode-client');
   reverse.search=new URLSearchParams({latitude:String(latitude),longitude:String(longitude),localityLanguage:'zh'});
   const photon=new URL('https://photon.komoot.io/reverse');
   photon.search=new URLSearchParams({lat:String(latitude),lon:String(longitude),limit:'1'});
   let name=null;
   for(const [source,url] of [['bdc',reverse],['photon',photon]]){
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),5000);
    try{
     const response=await fetch(url,{signal:controller.signal,credentials:'omit'});if(!response.ok)throw Error('HTTP '+response.status);
     const data=await response.json();
     const props=data.features?.[0]?.properties||{};
     const names=source==='bdc'?[data.city,data.locality,...(data.localityInfo?.administrative||[]).slice().reverse().map(v=>v.name),data.principalSubdivision]:[props.city,props.district,props.county,props.state];
     name=names.find(v=>typeof v==='string'&&v.trim())?.trim()||null;
     if(name)break;
    }catch{}finally{clearTimeout(timer)}
   }
   try{if(started===AstralStore.cacheGeneration()){
    AstralStore.safeSet(key,JSON.stringify({name,at:Date.now()}));
    const prefix='astral.weather.city:';
    const keys=Object.keys(localStorage).filter(k=>k.startsWith(prefix));
    if(keys.length>32){const ranked=keys.map(k=>{let at=0;try{at=JSON.parse(localStorage.getItem(k)||'null')?.at||0}catch{}return {k,at}}).sort((a,b)=>b.at-a.at);for(const entry of ranked.slice(32))localStorage.removeItem(entry.k)}
   }}catch{}
   return name;
  })();
  cityRequests.set(key,task);try{return await task}finally{cityRequests.delete(key)}
 }
 async function searchCities(name,signal){
  const url=new URL('https://geocoding-api.open-meteo.com/v1/search');url.search=new URLSearchParams({name,count:'10',language:'zh',format:'json'});
  const response=await fetch(url,{signal});if(!response.ok)throw Error('HTTP '+response.status);
  const data=await response.json();return (data.results||[]).filter(r=>Number.isFinite(r.latitude)&&Number.isFinite(r.longitude));
 }
 const CACHE_KEY='astral.weather.last-success';
 const MAX_AGE=24*60*60*1000;
 const STALE_AFTER=3*60*60*1000; // Three hours: visibly label older observations.
 function coords(config){return [Number(config.weatherLatitude),Number(config.weatherLongitude)]}
 function matching(entry,config){const [lat,lon]=coords(config);return entry&&Number.isFinite(lat)&&Number.isFinite(lon)&&Math.abs(entry.latitude-lat)<0.000001&&Math.abs(entry.longitude-lon)<0.000001}
 function readCache(config){try{const item=JSON.parse(AstralStore.safeGet(CACHE_KEY)||'null');if(matching(item,config)&&Number.isFinite(item.savedAt)&&item.weather&&Number.isFinite(item.weather.temperature_2m)&&Date.now()-item.savedAt<MAX_AGE&&item.savedAt<=Date.now())return item}catch{}return null}
 function render(root,entry,config,failed=false){
  root.replaceChildren();root.style.display='block';
  const age=Math.max(0,Date.now()-entry.savedAt),stale=age>=STALE_AFTER;
  const title=document.createElement('strong');title.textContent=config.weatherCity==='当前位置'||!config.weatherCity?coordinateLabel(config.weatherLatitude,config.weatherLongitude):config.weatherCity;
  const line=document.createElement('span');const w=entry.weather;
  const range=Number.isFinite(entry.high)&&Number.isFinite(entry.low)?` · 最高 ${Math.round(entry.high)}°C / 最低 ${Math.round(entry.low)}°C`:'';
  const pieces=[['weather-temperature',` ${Math.round(w.temperature_2m)}°C`],['weather-range',range],['weather-condition',` · ${descriptions[w.weather_code]||'天气代码 '+w.weather_code}`],['weather-humidity',Number.isFinite(w.relative_humidity_2m)?` · 湿度 ${w.relative_humidity_2m}%`:''],['weather-wind',Number.isFinite(w.wind_speed_10m)?` · 风速 ${w.wind_speed_10m} km/h`:'']];
  for(const [cls,value] of pieces){if(!value)continue;const span=document.createElement('span');span.className=cls;span.textContent=value;line.append(span)}
  root.append(title,line);
  if(stale||failed){const note=document.createElement('span');note.className='weather-cache-status';note.textContent=` · ${new Date(entry.savedAt).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}更新的历史数据`;root.append(note)}
  root.title=root.textContent+'；数据来源：Open-Meteo；最近成功获取：'+new Date(entry.savedAt).toLocaleString('zh-CN')+(failed?'；本次更新失败':'')+'；位置名称：BigDataCloud / Photon（© OpenStreetMap contributors）';
 }
 // Weather uses fixed component styles isolated from homepage custom CSS.
 function surface(host){
  const shadow=host.shadowRoot||host.attachShadow({mode:'open'});
  let root=shadow.getElementById('weather-content');
  if(!root){
   const base=document.createElement('style');base.textContent=`:host{font:inherit;color:inherit}#weather-content{font:inherit;color:inherit;line-height:1.5}strong{font-weight:600}.weather-temperature{white-space:nowrap}.weather-cache-status{font-size:.88em;opacity:.82}@media(max-width:760px){.weather-wind{display:none}}@media(max-width:600px){.weather-humidity{display:none}}@media(max-width:440px){.weather-condition{display:none}}@media(max-width:350px){.weather-range{display:none}}`;
   root=document.createElement('div');root.id='weather-content';shadow.append(base,root);
  }
  return root;
 }
 async function refresh(config){
  const started=AstralStore.cacheGeneration();
  const serial=++requestSerial;activeController?.abort();
  const host=document.getElementById('weather-container');if(!host)return;
  const root=surface(host);
  if(config.weatherMode==='off'){root.replaceChildren();root.style.display='none';return}
  const [latitude,longitude]=coords(config);
  const cached=readCache(config);
  if(cached)render(root,cached,config);
  else{root.style.display='block';root.textContent='天气加载中…';root.title=''}
  if(!Number.isFinite(latitude)||!Number.isFinite(longitude)||Math.abs(latitude)>90||Math.abs(longitude)>180){if(!cached)root.textContent='天气坐标无效';return}
  const controller=new AbortController();activeController=controller;
  const timer=setTimeout(()=>controller.abort(),12000);
  try{
   const u=new URL('https://api.open-meteo.com/v1/forecast');
   u.search=new URLSearchParams({latitude:String(latitude),longitude:String(longitude),current:'temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m',daily:'temperature_2m_max,temperature_2m_min',forecast_days:'1',timezone:'auto'});
   const response=await fetch(u,{signal:controller.signal});if(!response.ok)throw Error('HTTP '+response.status);
   const data=await response.json();if(serial!==requestSerial||started!==AstralStore.cacheGeneration())return;
   const weather=data.current;if(!weather||!Number.isFinite(weather.temperature_2m))throw Error('天气数据无效');
   const entry={latitude,longitude,savedAt:Date.now(),weather:{temperature_2m:weather.temperature_2m,relative_humidity_2m:weather.relative_humidity_2m,weather_code:weather.weather_code,wind_speed_10m:weather.wind_speed_10m,time:weather.time},high:data.daily?.temperature_2m_max?.[0],low:data.daily?.temperature_2m_min?.[0]};
   try{AstralStore.safeSet(CACHE_KEY,JSON.stringify(entry))}catch(e){console.warn('天气缓存保存失败',e)}
   render(root,entry,config);
  }catch(e){if(serial!==requestSerial||started!==AstralStore.cacheGeneration())return;if(cached)render(root,cached,config,true);else{root.textContent='天气暂不可用';root.title=String(e)}}
  finally{clearTimeout(timer);if(activeController===controller)activeController=null}
 }

 return {refresh,resolveCity,coordinateLabel,searchCities};
})();
