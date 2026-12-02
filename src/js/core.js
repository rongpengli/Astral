'use strict';

/* storage.js */
/**************************************************
*   by rongpengli
*   https://github.com/rongpengli/
**************************************************/
const AstralStore=(()=>{
 const KEY='astral.web.settings'; // local notification key, not the extension's config store
 // Increment only when the derived cache format or semantics change.
 const CACHE_SCHEMA_VERSION=1;
 const INITIALIZED_SCHEMA='__astralRuntimeCacheSchemaVersion';
 const {validate}=AstralSchema;

 // The first successfully decoded image wins; private hosts never leave the browser.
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
 function publicHost(url){
  try{
   const u=new URL(url);
   if(!['http:','https:'].includes(u.protocol)||privateIconURL(url))return null;
   return u.hostname;
  }catch{return null}
 }
 const GENERATION='astral.cache.generation';
 const ICON_CACHE='astral.extension.icons',ICON_TTL=7*86400000;
 const ICON_FAILURES='astral.extension.icon-failures.v2',FAILURE_TTL=10*60000;
 const cacheGeneration=()=>localStorage.getItem(GENERATION)||'0';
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
 function safeGet(key){try{return localStorage.getItem(key)}catch(e){console.warn('存储不可读取',e);return null}}
 function safeSet(key,value){try{localStorage.setItem(key,value)}catch(e){throw Error('浏览器无法保存设置：'+(e.message||e))}}
 // Serialize cache resets across simultaneously opened new-tab pages.
 async function refreshOnCacheSchemaChange(){
  const refresh=async()=>{
   const state=await chrome.storage.local.get(INITIALIZED_SCHEMA);
   if(state[INITIALIZED_SCHEMA]===CACHE_SCHEMA_VERSION)return;
   await clearRuntimeCaches();
   await chrome.storage.local.set({[INITIALIZED_SCHEMA]:CACHE_SCHEMA_VERSION});
   // Obsolete markers and snapshots are no longer used after user data validation.
   await chrome.storage.local.remove(['__astralExtensionBuild','__astralBefore1125','__astralRuntimeCacheVersion']);
  };
  if(navigator.locks?.request)await navigator.locks.request('astral-extension-cache-upgrade',refresh);
  else await refresh();
 }
 let snapshot=validate({}), pending=Promise.resolve(), initialized=false, writes=0;
 const KEYS=['config','sites','css'];
 const ready=(async()=>{
  let raw=await chrome.storage.local.get(KEYS);
  const complete=raw.config&&Array.isArray(raw.sites)&&raw.css&&
   Object.keys(ASTRAL_DEFAULTS.config).every(key=>Object.hasOwn(raw.config,key));
  if(!complete)await AstralSchema.loadDefaults();
  if(!raw.config||!Array.isArray(raw.sites)||!raw.css){
   const result=await chrome.runtime.sendMessage({type:'ASTRAL_LOCAL_READY'});
   if(!result?.ok)throw Error(result?.error||'配置初始化失败');
  }
  raw=await chrome.storage.local.get(KEYS);
  const canonical=AstralCompat.storage(validate(raw).config);delete canonical.syncEnabled;
  if(!AstralCompat.equal(canonical,raw.config||{})){
   await chrome.storage.local.set({config:canonical});raw.config=canonical;
  }
  // The legacy pinned user image lives outside the Bing image cache.
  if(localStorage.getItem('astral.wallpaper.legacy-pin')===null&&localStorage.getItem('imageSrc')){
   localStorage.setItem('astral.wallpaper.legacy-pin',canonical.autoChange===false?'1':'0');
  }
  await refreshOnCacheSchemaChange();
  snapshot=validate(raw);initialized=true;
  void chrome.runtime.sendMessage({type:'ASTRAL_SYNC_READY'}).catch(error=>console.info('后台同步初始化未成功',error));
  return snapshot;
 })();
 function read(){if(!initialized)throw Error('配置尚未加载');return structuredClone(snapshot)}
 function persist(data){
  const before=read();const normalized=validate({...before,...data});
  const patch={};for(const key of KEYS)if(Object.hasOwn(data,key))patch[key]=key==='config'?AstralCompat.storage(normalized.config):normalized[key];
  for(const key of Object.keys(patch))if(AstralCompat.equal(key==='config'?AstralCompat.storage(before.config):before[key],patch[key]))delete patch[key];
  if(!Object.keys(patch).length)return read();
  snapshot=normalized;writes++;
  const operation=pending.catch(()=>{}).then(()=>chrome.storage.local.set(patch));
  pending=operation;
  operation.finally(async()=>{
   writes--;if(writes)return;
   const current=await chrome.storage.local.get(KEYS);if(writes)return;
   const normalized=validate(current);
   if(!AstralCompat.equal(snapshot,normalized)){snapshot=normalized;dispatchEvent(new StorageEvent('storage',{key:KEY}))}
  }).catch(()=>{});
  operation.then(()=>{const el=document.getElementById('save-status');if(el)el.textContent='已保存'},error=>{const el=document.getElementById('save-status');if(el)el.textContent='保存失败';notify(error.message||String(error),'配置保存失败');});
  return read();
 }
 function write(data){return persist(data)}
 async function importData(data){
  await flush();const normalized=validate(data);
  const result=await chrome.runtime.sendMessage({type:'ASTRAL_IMPORT_CONFIG',data:{...normalized,config:AstralCompat.storage(normalized.config)}});
  if(!result?.ok)throw Error(result?.error||'导入失败');
  try{if(result.uploadError)await chrome.storage.local.set({__astralImportFailure:{kind:'cloud',message:result.uploadError,at:Date.now()}});else await chrome.storage.local.remove(['__astralImportFailure'])}catch{}
  snapshot=validate(await chrome.storage.local.get(KEYS));return {...read(),importOutcome:{uploaded:!!result.uploaded,uploadError:result.uploadError||null}};
 }
 // Clear generated data only; preserve the freshly restored preset and sync settings.
 async function clearRuntimeCaches(){
  localStorage.setItem(GENERATION,String(Date.now())+'-'+Math.random());
  iconLookups.clear();iconResolutions.clear();manualIconAttempts.clear();manualCacheJobs.clear();
  const failures=[];
  try{for(const key of Object.keys(localStorage)){
   if(key.startsWith('astral.weather.')||key.startsWith('astral.bing.')||
      (key.startsWith('astral.wallpaper.')&&key!=='astral.wallpaper.legacy-pin')||
      key.startsWith('astral.extension.icons')||key.startsWith('astral.extension.icon-failures')||
      key.startsWith('astral.web.icons')||key.startsWith('astral.web.icon-failures')||
      key==='astral.cache.generation.v1')localStorage.removeItem(key);
  }}catch(e){failures.push('本地缓存：'+e.message)}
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
   }catch(e){failures.push('壁纸图片：'+e.message)}
   try{
    await new Promise(resolve=>{
     const req=indexedDB.deleteDatabase('astral-wallpaper-v1');
     const timer=setTimeout(resolve,1500);
     req.onsuccess=req.onerror=req.onblocked=()=>{clearTimeout(timer);resolve()};
    });
   }catch{}
  }
  try{await chrome.storage.local.remove(['__astralDownloadedWallpaper'])}catch(e){failures.push('下载记录：'+e.message)}
  if('caches' in window)try{
   for(const name of await caches.keys())if(name.startsWith('astral-'))await caches.delete(name);
  }catch(e){failures.push('Cache Storage：'+e.message)}
  if(failures.length)throw Error('部分缓存清理失败：'+failures.join('；'));
 }
 async function restorePreset(){
  await flush();
  const result=await chrome.runtime.sendMessage({type:'ASTRAL_SYNC_COMMAND',action:'defaults'});
  if(!result?.ok)throw Error(result?.error||'恢复默认失败');
  await clearRuntimeCaches();
  snapshot=validate(await chrome.storage.local.get(KEYS));
  return {...read(),uploadError:result.uploadError};
 }
 async function flush(){await pending}
 chrome.storage.onChanged.addListener((changes,area)=>{
  if(area!=='local'||!initialized||writes)return;
  const next=structuredClone(snapshot);let changed=false;
  for(const key of KEYS)if(key in changes){const value=changes[key].newValue;if(!AstralCompat.equal(snapshot[key],value)){next[key]=value;changed=true}}
  if(!changed)return;
  try{snapshot=validate(next);dispatchEvent(new StorageEvent('storage',{key:KEY}));}catch(e){notify(e.message,'配置更新失败')}
 });
 function notify(message,title='提示'){let box=document.getElementById('astral-toast');if(!box){box=document.createElement('div');box.id='astral-toast';Object.assign(box.style,{position:'fixed',bottom:'24px',left:'50%',transform:'translateX(-50%)',padding:'10px 18px',background:'var(--toast-bg,#20252ddd)',color:'var(--toast-text,white)',borderRadius:'8px',zIndex:'99999',maxWidth:'80vw',font:'14px sans-serif'});document.body.append(box)}box.textContent=(message==null||String(message)==='')?String(title||'提示'):(title?String(title)+'：':'')+String(message);box.hidden=false;clearTimeout(notify.timer);notify.timer=setTimeout(()=>box.hidden=true,4500)}
 function download(blob,name){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.style.display='none';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000)}
 return {ready,flush,restorePreset,importData,read,write,validate,safeGet,safeSet,notify,download,setFavicon,resolveIcon,exportSitesWithIcons,defaults:ASTRAL_DEFAULTS};
})();

/* wallpaper.js */
/**************************************************
*   by rongpengli
*   https://github.com/rongpengli/
**************************************************/
const AstralWallpaper=(()=>{
 const DB='astral-wallpaper', STORE='images', META='astral.bing.metadata', CURRENT='astral.wallpaper.current';
 const TTL=60*60*1000, GENERATION='astral.cache.generation';
 const generation=()=>localStorage.getItem(GENERATION)||'0';
 let bingController=new AbortController();
 function setBingEnabled(enabled){
  if(!enabled)bingController.abort();
  else if(bingController.signal.aborted)bingController=new AbortController();
 }
 let activeUrl=null,hasWallpaper=false,displaySerial=0,fadeTimer=null,fadeOverlay=null;
 function begin(){++displaySerial;clearTimeout(fadeTimer);fadeOverlay?.remove();fadeOverlay=null;return displaySerial}
 function current(token){return token===displaySerial}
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

 async function updateCache(key,value,started=generation(),identity={}){
  if(started!==generation())return;
  if(!(value instanceof Blob)||!value.type.startsWith('image/')||!value.size||value.size>MAX_IMAGE_BYTES)return;
  const database=await db();
  if(started!==generation())return;
  await new Promise((resolve,reject)=>{
   const transaction=database.transaction(STORE,'readwrite'),store=transaction.objectStore(STORE);
   transaction.oncomplete=resolve;
   transaction.onabort=()=>reject(transaction.error||Error('壁纸缓存写入失败'));
   transaction.onerror=()=>reject(transaction.error||Error('壁纸缓存写入失败'));
   store.put({blob:value,at:Date.now(),date:identity.date||'',id:identity.id||'',resolution:identity.resolution||'',name:identity.name||''},key);
  });
  if(started!==generation())return;
  const policy=localStorage.getItem(POLICY)||cachePolicy(AstralStore.read().config);
  await pruneCache(policy);
 }

 async function request(url,timeout=6500){const signal=AbortSignal.any([bingController.signal,AbortSignal.timeout(timeout)]);const r=await fetch(url,{signal,cache:'no-store',credentials:'omit'});if(!r.ok)throw Error('HTTP '+r.status);return r.json()}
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
 async function metadata(count=8,force=false){const started=generation();const signal=bingController.signal;signal.throwIfAborted();const n=Math.max(1,Math.min(8,historyLimit(),Number(count)||8)),cached=cacheRead();if(!force&&cached&&Date.now()-cached.updated<TTL&&cached.images.length>=n)return cached.images.slice(0,Math.min(n,historyLimit()));
  const bing='https://www.bing.com/HPImageArchive.aspx?format=js&idx=0&n='+n+'&mkt=zh-CN';
  // The Bing JSON endpoint does not expose CORS. A public CORS proxy is attempted first;
  // direct Bing is a best-effort fallback for environments where it is allowed.
  try{const direct=normalize(await request(bing,4500));if(direct.length>=n){if(started===generation())cacheWrite(direct);return direct.slice(0,Math.min(n,historyLimit()))}}catch{}
  signal.throwIfAborted();
  const sources=[
   ()=>request('https://api.allorigins.win/raw?url='+encodeURIComponent(bing),5500),
   ()=>request('https://proxy.cors.dev/'+bing,5500),
   ()=>request('https://cn.bing.com/HPImageArchive.aspx?format=js&idx=0&n='+n+'&mkt=zh-CN',4000),
   ()=>request('https://bing.lkin.cn/?region=cn',5500)
  ];
  try{const images=await Promise.any(sources.map(async (source,i)=>{const data=await source();const found=i===3?normalizeAlternate(data):normalize(data);if(found.length<n)throw Error('Bing 返回的历史壁纸数量不足');return found}));if(started===generation())cacheWrite(images);return images.slice(0,Math.min(n,historyLimit()))}catch{}
  // Last known metadata is usable even if stale; never erase it after network failure.
  signal.throwIfAborted();
  if(cached)return cached.images.slice(0,Math.min(n,historyLimit()));
     throw Error('无法获取最新 Bing 壁纸信息，请检查网络连接或稍后再试');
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
 function nameFor(entry){const title=String(entry.copyright||'').replace(/\(.*?\)/g,'').trim().replace(/[\\/\*|]/g,'').replace(/:/g,'：').replace(/\?/g,'？').replace(/["<>]/g,"'").replace(/[\x00-\x1f]/g,'').slice(0,140);return (entry.enddate||'bing')+(title?'-'+title:'')+'.jpg'}
 function preload(src,signal=bingController.signal){
  return new Promise((resolve,reject)=>{
   if(signal?.aborted){reject(signal.reason);return}
   const img=new Image();
   const finish=error=>{
    clearTimeout(timer);
    signal?.removeEventListener('abort',abort);
    img.onload=img.onerror=null;
    if(error){img.removeAttribute('src');reject(error)}else resolve();
   };
   const abort=()=>finish(signal.reason);
   const timer=setTimeout(()=>finish(Error('壁纸图片加载超时')),12000);
   signal?.addEventListener('abort',abort,{once:true});
   img.onload=()=>finish();img.onerror=()=>finish(Error('壁纸图片加载失败'));img.src=src;
  });
 }
 function backgroundLayer(){
  let el=document.getElementById('astral-wallpaper-layer');
  if(!el){el=document.createElement('div');el.id='astral-wallpaper-layer';
   Object.assign(el.style,{position:'fixed',inset:'0',zIndex:'0',pointerEvents:'none',backgroundPosition:'center',backgroundSize:'cover',backgroundRepeat:'no-repeat',backgroundColor:'#e5e5e5'});
   document.body.prepend(el);
  }
  return el;
 }
 function showGradient(token){
  if(!current(token))return;
  const layer=backgroundLayer();
  layer.dataset.gradient='';
  layer.style.removeProperty('background-image');
  if(activeUrl)URL.revokeObjectURL(activeUrl);
  activeUrl=null;
  hasWallpaper=false;
 }
 function apply(url,blob,token){
  if(!current(token))return false;
  const next=blob?URL.createObjectURL(blob):url,previous=activeUrl,layer=backgroundLayer(),oldImage=layer.style.backgroundImage;
  clearTimeout(fadeTimer);fadeOverlay?.remove();fadeOverlay=null;
  delete layer.dataset.gradient;
  layer.style.backgroundImage=`url("${next}")`;
  if(hasWallpaper&&oldImage&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
   const overlay=document.createElement('div');overlay.className='astral-wallpaper-fade';
   Object.assign(overlay.style,{position:'fixed',inset:'0',pointerEvents:'none',zIndex:'0',backgroundImage:oldImage,backgroundPosition:'center',backgroundSize:'cover',backgroundRepeat:'no-repeat',opacity:'1',transition:'opacity 250ms ease'});
   layer.after(overlay);fadeOverlay=overlay;
   requestAnimationFrame(()=>requestAnimationFrame(()=>{if(current(token))overlay.style.opacity='0'}));
   fadeTimer=setTimeout(()=>{overlay.remove();if(fadeOverlay===overlay)fadeOverlay=null},330);
  }
  activeUrl=blob?next:null;hasWallpaper=true;
  if(previous&&previous!==next)setTimeout(()=>URL.revokeObjectURL(previous),15000);
  return true;
 }
 async function show(entry,size,token=begin()){
  const url=urlFor(entry,size),name=nameFor(entry);let blob=null;try{blob=await get(url)}catch{}
  if(!current(token))return false;
  if(blob){const objectUrl=URL.createObjectURL(blob);try{await preload(objectUrl)}catch{if(!current(token))return false;blob=null;await preload(url)}finally{URL.revokeObjectURL(objectUrl)}}else await preload(url);
  if(!apply(url,blob,token))return false;
  try{localStorage.setItem(CURRENT,JSON.stringify({url,name,enddate:entry.enddate||'',copyright:entry.copyright||'',size}))}catch{}
  if(!blob)cacheImage(url,generation(),entry,size).catch(()=>{});
  chrome.runtime.sendMessage({type:'ASTRAL_WALLPAPER_SHOWN',url,name}).catch(()=>{});
  return {url,name,blob};
 }

 const pendingCache=new Map();
 function cacheImage(url,started=generation(),entry=null,size=2){
  if(pendingCache.has(url))return pendingCache.get(url);
  const task=fetch(url,{credentials:'omit',signal:bingController.signal}).then(async response=>{
   if(!response.ok)throw Error('image HTTP '+response.status);
   const blob=await response.blob();
   if(blob.type.startsWith('image/'))await updateCache(url,blob,started,wallpaperIdentity(entry,size,url));
  }).finally(()=>pendingCache.delete(url));
  pendingCache.set(url,task);
  return task;
 }
 async function cacheHistory(entries,size,token){
  for(const entry of entries){
   if(!current(token))return;
   const url=urlFor(entry,size);
   try{
    if(await get(url))continue;
    if(!current(token))return;
    await cacheImage(url,generation(),entry,size);
   }catch{/* Keep the remaining cached days usable if one request fails. */}
  }
 }
 async function fromHistory(count,size,advance,token){
  const entries=(cacheRead()?.images||[]).slice(0,count);
  const saved=JSON.parse(localStorage.getItem(CURRENT)||'null');
  const selected=entries.findIndex(entry=>urlFor(entry,size)===saved?.url);
  const start=selected<0?0:selected+Number(advance);
  for(let i=0;i<entries.length;i++){
   const entry=entries[(start+i)%entries.length],url=urlFor(entry,size);
   const blob=await get(url).catch(()=>null);
   if(!current(token))return false;
   if(blob){
    if(!apply(url,blob,token))return false;
    localStorage.setItem(CURRENT,JSON.stringify({url,name:nameFor(entry),size,enddate:entry.enddate}));
    return true;
   }
   try{if(await show(entry,size,token))return true}catch{}
   if(!current(token))return false;
  }
  return false;
 }
 async function restore(token=begin(),cacheOnly=false,size=null){
  let saved;try{saved=JSON.parse(localStorage.getItem(CURRENT)||'null')}catch{}
  if(!saved||saved.custom||typeof saved.url!=='string'||!(/^https:\/\/(?:cn\.|www\.)?bing\.com\/th\?id=OHR\.[A-Za-z0-9_-]+_(?:UHD|1920x1080|1366x768)\.jpg$/.test(saved.url)||(/^https:\/\/(?:bing\.img\.run|api\.dujin\.org)\/bing\/(?:1366x768|1920x1080)\.php$/.test(saved.url))||(/^https:\/\/bing\.img\.run\/(?:1366x768|1920x1080)\.php$/.test(saved.url))))return false;
  if(size!==null){
   const selected=['1366x768','1920x1080','UHD'][Number(size)]||'UHD';
   const urlResolution=saved.url.match(/_(UHD|1920x1080|1366x768)\.jpg$/)?.[1];
   if(urlResolution&&urlResolution!==selected)return false;
   if(saved.source==='daily-fallback'&&Number(saved.size)!==Number(size))return false;
  }
  let blob=null;try{blob=await get(saved.url)}catch{}
  if(!current(token))return false;
  if(cacheOnly&&!blob)return false;
  const test=blob?URL.createObjectURL(blob):saved.url;
  try{await preload(test)}catch{return false}finally{if(blob)URL.revokeObjectURL(test)}
  return apply(saved.url,blob,token);
 }

 // Static-host fallback: public daily-image services return an image rather than JSON.
 // This is used only when all Bing metadata providers fail (not a history API).
 async function showDailyFallback(size,token=begin()){
  const sizeName=(["1366x768","1920x1080","1920x1080"][Number(size)]||"1920x1080");
  const urls=[
   'https://bing.img.run/'+sizeName+'.php',
   'https://api.dujin.org/bing/'+sizeName+'.php'
  ];
  for(const url of urls){
   if(!current(token))return false;
   try{
    await preload(url);
    if(!apply(url,null,token))return false;
    try{localStorage.setItem(CURRENT,JSON.stringify({url,name:'bing-daily-fallback',size,source:'daily-fallback'}))}catch{}
    return true;
   }catch{}
  }
  return false;
 }
 async function showIfNew(entry,size,token=begin()){
  if(!current(token))return false;
  const url=urlFor(entry,size);
  let saved;try{saved=JSON.parse(localStorage.getItem(CURRENT)||'null')}catch{}
  if(saved&&saved.url===url&&backgroundLayer().style.backgroundImage)return false;
  return !!await show(entry,size,token);
 }
 async function showCustom(url,name=null,token=begin()){
  if(!/^https?:\/\//i.test(url)&&!/^data:image\//i.test(url))throw Error('自定义壁纸需要 HTTP(S) 图片地址或图片 Data URL');
  await preload(url,null);
  if(!apply(url,null,token))return false;
  // The custom image is already in chrome.storage.local. Keep only the legacy pin here.
  if(name)localStorage.setItem(CURRENT,JSON.stringify({url,name,custom:true}));
  return true;
 }
 return {configure,begin,current,showGradient,setBingEnabled,cacheHistory,fromHistory,showCustom,metadata,show,restore,showIfNew,showDailyFallback,hasWallpaper:()=>hasWallpaper};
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
 const cityRequests=new Map(), GENERATION='astral.cache.generation';
 const generation=()=>localStorage.getItem(GENERATION)||'0';
 function coordinateLabel(latitude,longitude){return Number(latitude).toFixed(3)+'°, '+Number(longitude).toFixed(3)+'°'}
 async function resolveCity(latitude,longitude,force=false){
  if(!Number.isFinite(Number(latitude))||!Number.isFinite(Number(longitude)))return null;
  const key='astral.weather.city:'+Number(latitude).toFixed(3)+','+Number(longitude).toFixed(3);
  try{const cached=JSON.parse(AstralStore.safeGet(key)||'null');if(!force&&cached&&Date.now()-cached.at<(cached.name?86400000:300000))return cached.name}catch{}
  if(cityRequests.has(key))return cityRequests.get(key);
  const started=generation();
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
   if(started===generation())try{
    AstralStore.safeSet(key,JSON.stringify({name,at:Date.now()}));
    const keys=Object.keys(localStorage).filter(k=>k.startsWith('astral.weather.city:'));
    if(keys.length>32){keys.sort((a,b)=>{
     const at=k=>{try{return JSON.parse(localStorage.getItem(k)).at||0}catch{return 0}};
     return at(a)-at(b);
    });for(const old of keys.slice(0,keys.length-32))localStorage.removeItem(old)}
   }catch{}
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
  const serial=++requestSerial,started=generation();activeController?.abort();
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
   const data=await response.json();if(serial!==requestSerial||started!==generation())return;
   const weather=data.current;if(!weather||!Number.isFinite(weather.temperature_2m))throw Error('天气数据无效');
   const entry={latitude,longitude,savedAt:Date.now(),weather:{temperature_2m:weather.temperature_2m,relative_humidity_2m:weather.relative_humidity_2m,weather_code:weather.weather_code,wind_speed_10m:weather.wind_speed_10m,time:weather.time},high:data.daily?.temperature_2m_max?.[0],low:data.daily?.temperature_2m_min?.[0]};
   try{AstralStore.safeSet(CACHE_KEY,JSON.stringify(entry))}catch(e){console.warn('天气缓存保存失败',e)}
   render(root,entry,config);
  }catch(e){if(serial!==requestSerial||started!==generation())return;if(cached)render(root,cached,config,true);else{root.textContent='天气暂不可用';root.title=String(e)}}
  finally{clearTimeout(timer);if(activeController===controller)activeController=null}
 }

 return {refresh,resolveCity,coordinateLabel,searchCities};
})();
