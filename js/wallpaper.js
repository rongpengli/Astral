/**************************************************
*   by rongpengli
*   https://github.com/rongpengli/
**************************************************/
'use strict';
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
 function db(){return new Promise((resolve,reject)=>{if(!('indexedDB' in window))return reject(Error('IndexedDB unavailable'));const req=indexedDB.open(DB,1);req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains(STORE))req.result.createObjectStore(STORE)};req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)})}
 async function get(key){const d=await db();return new Promise((resolve,reject)=>{const t=d.transaction(STORE,'readonly'),r=t.objectStore(STORE).get(key);r.onsuccess=()=>resolve(r.result?.blob||r.result);r.onerror=()=>reject(r.error);t.oncomplete=()=>d.close()})}
 const POLICY='astral.wallpaper.cache-policy';
 function cachePolicy(config){
  return JSON.stringify([Math.min(8,Math.max(1,Math.trunc(Number(config.bingMaxHistory))||1)),config.useBigImage]);
 }
 async function configure(config,reset=false){
  const policy=cachePolicy(config);
  if(!reset&&localStorage.getItem(POLICY)===policy)return;
  localStorage.setItem(POLICY,policy);
  if(reset){
   localStorage.removeItem('astral.wallpaper.selection');
   const cached=cacheRead();
   if(cached)localStorage.setItem(META,JSON.stringify({...cached,updated:0}));
  }
  try{await updateCache()}catch(error){
   if(localStorage.getItem(POLICY)===policy)localStorage.removeItem(POLICY);
   throw error;
  }
 }
 async function updateCache(key,value,started=AstralStore.cacheGeneration()){
  if(started!==AstralStore.cacheGeneration())return;
  if(key&&(!(value instanceof Blob)||!value.type.startsWith('image/')||!value.size||value.size>MAX_IMAGE_BYTES))return;
  const database=await db();
  if(started!==AstralStore.cacheGeneration()){database.close();return}
  try{
   await new Promise((resolve,reject)=>{
    const transaction=database.transaction(STORE,'readwrite');
    const images=transaction.objectStore(STORE),records=[];
    transaction.oncomplete=resolve;
    transaction.onabort=()=>reject(transaction.error||Error('壁纸缓存写入失败'));
    const request=images.openCursor();
    request.onsuccess=()=>{
     const cursor=request.result;
     if(cursor){
      if(cursor.key!==key){
       const record=cursor.value;
       records.push({key:cursor.key,size:(record.blob||record).size,at:record.at||0});
      }
      cursor.continue();return;
     }
     if(started!==AstralStore.cacheGeneration())return;
     const [limit,size]=JSON.parse(localStorage.getItem(POLICY)||cachePolicy(AstralStore.read().config));
     const recent=(cacheRead()?.images||[]).slice(0,limit).map(entry=>urlFor(entry,size));
     const rank=url=>{const index=recent.indexOf(url);return index<0?limit:index};
     if(key)records.push({key,size:value.size,at:Date.now()});
     records.sort((a,b)=>rank(a.key)-rank(b.key)||b.at-a.at);
     let count=0,bytes=0;
     for(const record of records){
      if(count>=limit||bytes+record.size>MAX_CACHE_BYTES){images.delete(record.key);continue}
      count++;bytes+=record.size;
      if(record.key===key)images.put({blob:value,at:record.at},key);
     }
    };
   });
  }finally{database.close()}
 }
 async function request(url,timeout=6500){const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeout);try{const r=await fetch(url,{signal:controller.signal,cache:'no-store',credentials:'omit'});if(!r.ok)throw Error('HTTP '+r.status);return await r.json()}finally{clearTimeout(timer)}}
 function valid(e){return !!(e&&typeof e.urlbase==='string'&&/^\/th\?id=OHR\.[A-Za-z0-9_-]+(?:\.jpg)?$/i.test(e.urlbase))}
 function normalize(data){if(!data||!Array.isArray(data.images))throw Error('Bing metadata missing images');return data.images.filter(valid).map(e=>({urlbase:e.urlbase,enddate:String(e.enddate||''),copyright:String(e.copyright||'')}))}
 function normalizeAlternate(data){if(data&&Array.isArray(data.images))return normalize(data);const raw=data&&(data.url||data.image||data.imgurl);if(typeof raw!=='string')throw Error('Invalid alternate response');const u=new URL(raw);if(u.protocol!=='https:'||!/(^|\.)bing\.com$/.test(u.hostname))throw Error('Invalid image host');const id=u.searchParams.get('id');const match=(id||'').match(/^(OHR\.[A-Za-z0-9_-]+?)(?:_(?:UHD|1920x1080|1366x768))?\.jpg$/i);if(!match)throw Error('Invalid image id');return [{urlbase:'/th?id='+match[1],enddate:String(data.enddate||data.date||''),copyright:String(data.copyright||'')}];}
 function cacheRead(){try{const c=JSON.parse(localStorage.getItem(META)||'null');if(c&&Array.isArray(c.images)){const images=c.images.filter(valid);if(images.length)return {updated:Number(c.updated)||0,images}}}catch{}return null}
 function cacheWrite(images){try{localStorage.setItem(META,JSON.stringify({updated:Date.now(),images}))}catch{}}
 async function metadata(count=8,force=false){const started=AstralStore.cacheGeneration();const n=Math.max(1,Math.min(8,Number(count)||8)),cached=cacheRead();if(!force&&cached&&Date.now()-cached.updated<TTL&&cached.images.length>=n)return cached.images.slice(0,n);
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
  try{const images=await Promise.any(sources.map(async (source,i)=>{const data=await source();const found=i===4?normalizeAlternate(data):normalize(data);if(found.length<n)throw Error('Bing 返回的历史壁纸数量不足');return found}));if(started===AstralStore.cacheGeneration())cacheWrite(images);return images.slice(0,n)}catch{}
  // Last known metadata is usable even if stale; never erase it after network failure.
  if(cached)return cached.images.slice(0,n);
  throw Error('无法获取最新 Bing 壁纸：跨域代理或网络不可用');
 }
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
 async function show(entry,size){const url=urlFor(entry,size),name=nameFor(entry);let blob=null,ratio;try{blob=await get(url)}catch{}if(blob){const objectUrl=URL.createObjectURL(blob);try{ratio=await preload(objectUrl)}catch{blob=null;ratio=await preload(url)}finally{URL.revokeObjectURL(objectUrl)}}else{ratio=await preload(url)}
  await apply(url,blob,ratio);try{localStorage.setItem(CURRENT,JSON.stringify({url,name,enddate:entry.enddate||'',size}))}catch{}
  // Fetch for offline caching only after successful display; failures do not hide the wallpaper.
  const started=AstralStore.cacheGeneration();
  if(!blob)fetch(url,{credentials:'omit'}).then(r=>{if(!r.ok)throw Error('image HTTP '+r.status);return r.blob()}).then(b=>{if(b.type.startsWith('image/')){return updateCache(url,b,started)}}).catch(()=>{});
  return {url,name,blob};
 }
 async function restore(){let saved;try{saved=JSON.parse(localStorage.getItem(CURRENT)||'null')}catch{}if(!saved||typeof saved.url!=='string'||!(/^https:\/\/(?:cn\.|www\.)?bing\.com\/th\?id=OHR\.[A-Za-z0-9_-]+_(?:UHD|1920x1080|1366x768)\.jpg$/.test(saved.url)||(/^https:\/\/(?:bing\.img\.run|api\.dujin\.org)\/bing\/(?:1366x768|1920x1080)\.php$/.test(saved.url))||(/^https:\/\/bing\.img\.run\/(?:1366x768|1920x1080)\.php$/.test(saved.url))))return false;let blob=null;try{blob=await get(saved.url)}catch{}const test=blob?URL.createObjectURL(blob):saved.url;let ratio;try{ratio=await preload(test)}catch{return false}finally{if(blob)URL.revokeObjectURL(test)}await apply(saved.url,blob,ratio);return true}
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
