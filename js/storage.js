/**************************************************
*   by rongpengli
*   https://github.com/rongpengli/
**************************************************/
'use strict';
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
 const ICON_FAILURES='astral.web.icon-failures',FAILURE_TTL=20*60000;

 const iconLookups=new Map();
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
 function markIconFailure(url,threshold=1){
  if(!url)return 0;
  const now=Date.now(),records=iconFailures(),prior=failureState(url);
  const count=Math.min(threshold,(now-prior.updated>ICON_TTL?0:prior.count)+1);
  records[url]={count,updated:now,until:count>=threshold?now+FAILURE_TTL:0};
  const entries=Object.entries(records).filter(([,v])=>v&&now-(typeof v==='number'?v-FAILURE_TTL:v.updated||0)<ICON_TTL).sort((a,b)=>(b[1].updated||b[1])-(a[1].updated||a[1])).slice(0,512);
  try{localStorage.setItem(ICON_FAILURES,JSON.stringify(Object.fromEntries(entries)))}catch{}
  return count;
 }
 function clearIconFailure(url){const records=iconFailures();if(url in records){delete records[url];try{localStorage.setItem(ICON_FAILURES,JSON.stringify(records))}catch{}}}
 // Count concurrent visible loads of the same manual URL as one attempt.
 const manualIconAttempts=new Map();
 const MANUAL_ICON_TIMEOUT=5000;
 const INLINE_ICON_FALLBACK='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7" fill="#737373"/><circle cx="8" cy="8" r="3.5" fill="white"/></svg>');
 function probeIcon(url,timeout=4800,generation=cacheGeneration(),minimum=16,threshold=1){
  return new Promise((resolve,reject)=>{
   if(failedRecently(url)){reject(Error('图标地址处于失败冷却期'));return}
   const image=new Image();let done=false;
   const finish=(ok)=>{
    if(done)return;
    done=true;clearTimeout(timer);image.onload=image.onerror=null;
    if(cacheGeneration()!==generation){reject(Error('图标任务已失效'));return}
    if(ok)clearIconFailure(url);
    else markIconFailure(url,threshold);
    ok?resolve(url):reject(Error('图标加载失败或超时'));
   };
   const timer=setTimeout(()=>{
    finish(false);
    try{image.removeAttribute('src')}catch{}
   },timeout);
   image.onload=()=>finish(image.naturalWidth>=minimum&&image.naturalHeight>=minimum);
   image.onerror=()=>finish(false);
   image.src=url;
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
     attempt.failed=true;markIconFailure(url,3);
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
    task=Promise.any(direct.map(item=>probeIcon(item.url,item.timeout,generation,1)))
    .catch(()=>Promise.any(providers.map(item=>probeIcon(item.url,item.timeout,generation,1))))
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
 function setFavicon(img,site,fallback){
  const custom=site.iconMode==='custom'&&typeof site.icon==='string'&&!!site.icon.trim();
  const manual=custom?site.icon.trim():null;
  const saved=iconRecords()[site.url];
  const started=cacheGeneration();let serial=0,refreshing=false,displayTimer=null,finishManual=null,objectURL=null;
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
   const token=++serial;
   if(blob){objectURL=URL.createObjectURL(blob);src=objectURL}
   const settle=src===manual&&!fromDiscovery?beginManualIcon(src,started):null;
   finishManual=settle;
   const current=()=>token===serial&&active();
   function failed(){
    if(!current()){settle?.(null);if(token===serial)release();return}
    clearTimeout(displayTimer);
    if(src===fallback){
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
     if(failedRecently(manual))showAutomatic();else display(fallback);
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
   if(src!==fallback){
    displayTimer=setTimeout(()=>{
     if(!current()){settle?.(null);if(token===serial)release();return}
     if(img.complete&&img.naturalWidth>0&&img.naturalHeight>0)loaded();else failed();
    },MANUAL_ICON_TIMEOUT);
   }
  }
  function refreshFallback(){
   if(refreshing||!active())return;
   refreshing=true;
   resolveIcon(site,started).then(found=>{
    if(!active()||!found||failedRecently(found))return;
    if(!custom){
     const latest=(read().sites||[]).some(group=>(group.list||[]).some(entry=>entry.url===site.url&&entry.title===site.title&&entry.iconMode==='custom'&&typeof entry.icon==='string'&&!!entry.icon.trim()));
     if(latest||!active())return;
    }
    if(img.src===found&&img.complete&&img.naturalWidth>=16&&img.naturalHeight>=16)saveIconRecord(site.url,found);
    else display(found,true);
   }).catch(()=>{}).finally(()=>{refreshing=false});
  }
  function showAutomatic(){
   if(!active())return;
   const record=iconRecords()[site.url],cached=record?.url;
   if(cached&&!failedRecently(cached)&&cached!==manual){
    display(cached);
    if(Date.now()-(record.updated||0)>=ICON_TTL)refreshFallback();
   }else{
    if(cached&&failedRecently(cached))dropIconRecord(site.url);
    display(fallback);refreshFallback();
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
   if(fresh)display(manual,false,fresh);else if(failedRecently(manual))showAutomatic();else display(manual);
  }
  if(custom){
   if(cacheableManualURL(manual)){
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
