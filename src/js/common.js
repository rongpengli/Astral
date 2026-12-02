'use strict';

/* site-icons.js */
/**************************************************
*   by rongpengli
*   https://github.com/rongpengli/
**************************************************/

const AstralIcons = (() => {
  function mode(site) {
    if (site.iconMode === 'auto' || site.iconMode === 'custom') return site.iconMode;
    return typeof site.icon === 'string' && site.icon.startsWith('data:') ? 'custom' : 'auto';
  }
  function normalize(site) {
    const s = {...site, iconMode: mode(site)};
    if (s.iconMode === 'auto') s.icon = '';
    return s;
  }
  return {mode,normalize};
})();
if (typeof module !== 'undefined') module.exports = AstralIcons;

/* compat.js */
/**************************************************
*   by rongpengli
*   https://github.com/rongpengli/
**************************************************/
/* One legacy-compatible storage schema; namespaced aliases are accepted for older JSON files. */
const AstralCompat=(()=>{
 const defaults={autoChange:true,autoDownload:false,downloadDir:'bingImg',userImage:false,userImageSrc:''};
 const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
 function config(input={}){
  const c={...input},nested=input.extensionFeatures&&typeof input.extensionFeatures==='object'?input.extensionFeatures:{};
  const extras={};
  for(const [key,fallback] of Object.entries(defaults)){
   const raw=own(input,key)?input[key]:(nested[key]??fallback);
   extras[key]=typeof fallback==='boolean'?!!raw:String(raw??'');if(key==='userImageSrc'&&/^data:/i.test(extras[key]))extras[key]='data:'+extras[key].slice(5);c[key]=extras[key];
  }
  if(extras.userImage)c.autoChange=extras.autoChange=false;
  if(!c.autoChange)c.autoDownload=extras.autoDownload=false;
  c.weatherMode=input.weatherMode==='off'?'off':'native';
  for(const key of ['weatherSrc','weatherLegacySrc','_astralWeatherBridge','downloadDirEdited'])delete c[key];
  c.extensionFeatures=extras;
  return c;
 }
 function storage(input){const c=config(input);delete c.extensionFeatures;return c}
 function features(input,patch){const c=config(input);if(patch.autoChange===true)patch={...patch,userImage:false};if(patch.userImage===true)patch={...patch,autoChange:false};for(const [key,value] of Object.entries(patch)){c[key]=value;c.extensionFeatures[key]=value}return config(c)}
 function switchWallpaperMode(input,custom){
  const previous=config(input);
  if(previous.userImage===custom)return previous;
  if(custom){
   previous.bingPreferences={autoChange:previous.autoChange,autoDownload:previous.autoDownload};
   return features(previous,{userImage:true});
  }
  const saved=previous.bingPreferences;
  delete previous.bingPreferences;
  return features(previous,{
   userImage:false,
   autoChange:typeof saved?.autoChange==='boolean'?saved.autoChange:previous.autoChange,
   autoDownload:typeof saved?.autoDownload==='boolean'?saved.autoDownload:previous.autoDownload
  });
 }
 function portable(input){return storage(input)}
 function downloadFilename(directory,name){
  const clean=value=>String(value||'').replace(/[<>:"|?*\\/\x00-\x1f]/g,'_').replace(/[. ]+$/g,'');
  const parts=String(directory||'').split(/[\\/]+/).filter(v=>v&&v!=='.'&&v!=='..').map(clean).filter(Boolean).map(v=>/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(v)?'_'+v:v);
  return [...parts,clean(name)||'bing.jpg'].join('/');
 }
 function equal(a,b){
  if(a===b)return true;
  if(a===null||b===null||typeof a!=='object'||typeof b!=='object')return false;
  if(Array.isArray(a)||Array.isArray(b))return Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((value,index)=>equal(value,b[index]));
  const ak=Object.keys(a).sort(),bk=Object.keys(b).sort();
  return ak.length===bk.length&&ak.every((key,index)=>key===bk[index]&&equal(a[key],b[key]));
 }
 return {config,storage,features,switchWallpaperMode,portable,downloadFilename,equal};
})();
if(typeof module!=='undefined')module.exports=AstralCompat;

/* config-schema.js */
/**************************************************
*   by rongpengli
*   https://github.com/rongpengli/
**************************************************/
const ASTRAL_DEFAULTS = {
 config:{newTabOpen:true,title:'Astral 新标签页',useBigImage:2,bingMaxHistory:8,weatherLatitude:39.9042,weatherLongitude:116.4074,weatherCity:'北京',weatherMode:'native',weatherLocationMode:'manual',bookmarkImportMaxRows:12},
 sites:[],css:{index:''}
};
const AstralSchema=(()=>{
 // Retired provider URLs may persist in imported legacy JSON.
 function retiredIconURL(value){
  if(typeof value!=='string'||!value.trim())return false;
  try{
   const host=new URL(value).hostname.toLowerCase();
   return host==='cravatar.com'||host.endsWith('.cravatar.com');
  }catch{return false}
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
  const config={...ASTRAL_DEFAULTS.config,...AstralCompat.config({...ASTRAL_DEFAULTS.config,...(input.config||{})})};
  if(Object.hasOwn(config,'syncEnabled') && typeof config.syncEnabled!=='boolean')throw Error('syncEnabled 必须为 true 或 false');
  for(const k of ['title','weatherCity'])if(typeof config[k]!=='string')throw Error(k+' 类型错误');
  for(const k of ['newTabOpen'])if(typeof config[k]!=='boolean')throw Error(k+' 类型错误');


  const importRows=Number(config.bookmarkImportMaxRows);
  config.bookmarkImportMaxRows=Number.isInteger(importRows)&&importRows>=1&&importRows<=999?importRows:12;
  config.useBigImage=[0,1,2].includes(Number(config.useBigImage))?Number(config.useBigImage):2;

  config.bingMaxHistory=Number.isInteger(Number(config.bingMaxHistory))&&Number(config.bingMaxHistory)>=1&&Number(config.bingMaxHistory)<=8?Number(config.bingMaxHistory):8;
  if(config.autoChange){
   delete config.bingCacheLimit;
  }else{
   const limit=Number(config.bingCacheLimit);
   config.bingCacheLimit=Number.isInteger(limit)&&limit>=1&&limit<=8?limit:config.bingMaxHistory;
   config.bingMaxHistory=Math.min(config.bingMaxHistory,config.bingCacheLimit);
   config.bingCacheLimit=config.bingMaxHistory;
  }
  delete config.wallpaperIntervalDays;
  config.weatherLatitude=Number(config.weatherLatitude);config.weatherLongitude=Number(config.weatherLongitude);
  if(!Number.isFinite(config.weatherLatitude)||Math.abs(config.weatherLatitude)>90||!Number.isFinite(config.weatherLongitude)||Math.abs(config.weatherLongitude)>180)throw Error('天气经纬度无效');
  config.weatherLocationMode=config.weatherLocationMode==='auto'?'auto':'manual';
  const css={...ASTRAL_DEFAULTS.css,...(input.css||{})};
  if(typeof css.index!=='string')css.index='';delete css.weather;delete css.version;
  return {config,sites,css};
 }

 async function loadDefaults(){
  const response=await fetch(chrome.runtime.getURL('AstralNewTab.json'),{signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw Error('无法读取扩展预设 AstralNewTab.json');
  const raw=await response.json();
  if(!plain(raw.config)||!Array.isArray(raw.sites))throw Error('默认配置不完整，请检查选项和导航设置。');
  const preset=validate(raw);
  Object.assign(ASTRAL_DEFAULTS,preset);
  return preset;
 }
 return {validate,loadDefaults};
})();

/* site-ids.js */
/**************************************************
*   by rongpengli
*   https://github.com/rongpengli/
**************************************************/

const AstralSiteIds={
 normalize:(groups,makeId=()=>crypto.randomUUID())=>(groups||[]).map(group=>({
  ...group,_syncId:group._syncId||makeId(),
  list:(group.list||[]).map(site=>({...site,_syncId:site._syncId||makeId()}))
 }))
};
if(typeof module!=='undefined')module.exports=AstralSiteIds;
