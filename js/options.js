'use strict';

/* options-drag.js */
const navigationDrag=(()=>{
 let dragging=null,initialized=false;
 const rootId='sites';
 const groupOf=el=>el?.closest('[data-drag-group]');
 const rowOf=el=>el?.closest('[data-drag-item]');
 const clear=()=>{
  document.getElementById(rootId)?.querySelectorAll('.astral-drop-target,.dragging')
   .forEach(el=>el.classList.remove('astral-drop-target','dragging'));
  dragging=null;
 };
 function move(sourceGroupId,itemId,targetGroupId,targetItemId,after){
  const current=AstralStore.read();
  const groups=JSON.parse(JSON.stringify(current.sites||[]));
  const from=groups.find(g=>g._syncId===sourceGroupId);
  const to=groups.find(g=>g._syncId===targetGroupId);
  if(!from||!to)return false;
  const index=from.list.findIndex(site=>site._syncId===itemId);
  if(index<0)return false;
  const [site]=from.list.splice(index,1);
  let targetIndex=targetItemId?to.list.findIndex(s=>s._syncId===targetItemId):-1;
  if(targetIndex<0)targetIndex=to.list.length;
  else if(after)targetIndex++;
  to.list.splice(targetIndex,0,site);
  myNewTabWE.sites=groups;
  if(!myNewTabWE.setStorage())return false;
  myNewTabWE.renderSites();
  return true;
 }
 function init(){
  if(initialized)return;
  const root=document.getElementById(rootId);
  if(!root)return;
  initialized=true;
  root.addEventListener('dragstart',event=>{
   const row=rowOf(event.target);
   if(!row||event.target.closest('button,input,textarea,select,.astral-column-resizer')){
    event.preventDefault();return;
   }
   const group=groupOf(row);
   if(!group){event.preventDefault();return;}
   dragging={groupId:group.dataset.dragGroup,itemId:row.dataset.dragItem};
   event.dataTransfer.effectAllowed='move';
   event.dataTransfer.setData('text/plain',dragging.itemId);
   row.classList.add('dragging');
  });
  root.addEventListener('dragover',event=>{
   if(!dragging)return;
   const group=groupOf(event.target);
   const row=rowOf(event.target);
   if(!group||row?.dataset.dragItem===dragging.itemId)return;
   event.preventDefault();
   event.dataTransfer.dropEffect='move';
   root.querySelectorAll('.astral-drop-target').forEach(el=>el.classList.remove('astral-drop-target'));
   (row||group).classList.add('astral-drop-target');
  });
  root.addEventListener('drop',event=>{
   if(!dragging)return;
   const group=groupOf(event.target);
   const row=rowOf(event.target);
   if(!group){clear();return;}
   event.preventDefault();
   const rect=(row||group).getBoundingClientRect();
   const after=event.clientY>rect.top+rect.height/2;
   const source={...dragging};
   const targetItem=row?.dataset.dragItem||null;
   const same=source.groupId===group.dataset.dragGroup&&source.itemId===targetItem;
   clear();
   if(!same)move(source.groupId,source.itemId,group.dataset.dragGroup,targetItem,after);
  });
  root.addEventListener('dragend',clear);
 }
 return {init};
})();

/* options.js */
/**************************************************
*   by rongpengli
*   https://github.com/rongpengli/
*   Fork from sakuyaa's Firefox Extension myNewTabWE.
*	https://github.com/sakuyaa/
**************************************************/
const $id = id => { const element=document.getElementById(id); if(!element) throw new Error('缺少页面元素 #'+id+'，请强制刷新以更新 HTML 和 JS'); return element; };

let upload = $id('upload');

let myNewTabWE = {
	config: {},
	sites: [],

	notify: (message,title) => AstralStore.notify(message,title),

 getStorage: async () => {await AstralStore.initializeFromFile();const data=AstralStore.read();myNewTabWE.config=data.config;myNewTabWE.sites=data.sites},
 setStorage: isConfig => {try{const saved=AstralStore.write(isConfig?{config:myNewTabWE.config}:{sites:myNewTabWE.sites});if(isConfig)myNewTabWE.config=saved.config;const el=document.getElementById('save-status');if(el){el.textContent='已保存';clearTimeout(myNewTabWE.saveStatusTimer);myNewTabWE.saveStatusTimer=setTimeout(()=>el.textContent='',1800)}return true}catch(e){const el=document.getElementById('save-status');if(el)el.textContent='保存失败';const previous=AstralStore.read();myNewTabWE.config=previous.config;myNewTabWE.sites=previous.sites;AstralStore.notify(e.message,'保存失败');queueMicrotask(()=>{myNewTabWE.initConf();myNewTabWE.renderSites()});return false}},

 initImportExport: () => {
  $id('import').addEventListener('click',()=>{if($id('import').disabled)return;upload.value='';upload.accept='.json,application/json';upload.onchange=async()=>{if(!upload.files?.[0])return;$id('import').disabled=true;try{
    const json=JSON.parse(await upload.files[0].text());

    const data=AstralStore.validate(json);
    myNewTabWE.cancelLocation?.();
    let locationWarning='';
    if(data.config.weatherMode==='native'&&data.config.weatherLocationMode==='auto'){
      try{AstralStore.safeSet('astral.weather.location.pending',String(Date.now()));AstralStore.safeSet('astral.weather.location.attempt','0')}catch{}
      try{
        if(!window.isSecureContext||!navigator.geolocation)throw Error('当前环境不支持浏览器定位（需要 HTTPS 或 localhost）');
        const pos=await new Promise((resolve,reject)=>navigator.geolocation.getCurrentPosition(resolve,reject,{enableHighAccuracy:false,timeout:10000,maximumAge:300000}));
        data.config.weatherLatitude=pos.coords.latitude;data.config.weatherLongitude=pos.coords.longitude;
        data.config.weatherCity=await AstralWeather.resolveCity(pos.coords.latitude,pos.coords.longitude)||AstralWeather.coordinateLabel(pos.coords.latitude,pos.coords.longitude);
      }catch(e){

        locationWarning='；自动定位未成功，保留导入的位置，可在天气设置中重新定位';
      }
    }
    const imported=AstralStore.replace(data);for(const id of ['weather-city','weather-lat','weather-lon'])delete $id(id).dataset.dirty;myNewTabWE.config=imported.config;myNewTabWE.sites=imported.sites;myNewTabWE.initConf();myNewTabWE.renderSites();dispatchEvent(new StorageEvent('storage',{key:'astral.web.settings'}));
    AstralStore.notify(imported.sites.length+' 组、'+imported.sites.reduce((n,g)=>n+g.list.length,0)+' 个网址'+locationWarning,'配置已导入');
   }catch(e){myNewTabWE.notify(e.message,'导入配置失败')}finally{$id('import').disabled=false}};upload.click()});
  $id('export').addEventListener('click',async()=>{
   const button=$id('export');
   if(button.disabled)return;
   button.disabled=true;
   try{
    const data=AstralStore.read();

    const {sites}=await AstralStore.exportSitesWithIcons(data.sites);
    AstralStore.download(new Blob([JSON.stringify({config:data.config,sites,css:data.css},null,2)+'\n'],{type:'application/json'}),'AstralNewTab.json');
    AstralStore.notify('', '配置已导出');
   }catch(e){myNewTabWE.notify(e.message||String(e),'导出配置失败')}
   finally{button.disabled=false}
  });
 },

	initConf: () => {
        AstralWallpaper.configure(myNewTabWE.config).catch(console.warn);
		$id('newtab-open').checked = myNewTabWE.config.newTabOpen;
		$id('wallpaper-resolution').value = String(myNewTabWE.config.useBigImage);
		$id('bing-max-history').value = String(myNewTabWE.config.bingMaxHistory);
		$id('title').value = myNewTabWE.config.title;
  if(!$id('weather-city').dataset.dirty)$id('weather-city').value=myNewTabWE.config.weatherCity;
  if(!$id('weather-lat').dataset.dirty)$id('weather-lat').value=myNewTabWE.config.weatherLatitude;
  if(!$id('weather-lon').dataset.dirty)$id('weather-lon').value=myNewTabWE.config.weatherLongitude;
  const weatherMode=myNewTabWE.config.weatherMode;
  $id('weather-mode').value=weatherMode;
  $id('native-location-controls').hidden=weatherMode!=='native';
  const auto=myNewTabWE.config.weatherLocationMode==='auto';$id('location-auto').checked=auto;$id('location-manual').checked=!auto;$id('weather-manual-fields').hidden=auto;$id('location-refresh').hidden=!auto;$id('location-status').textContent=auto?'使用已保存的位置坐标':'';
	},

	renderSites: () => {
        const container=$id('sites');

        container.querySelectorAll('[data-astral-group]').forEach(el=>el.remove());
        for (const group of myNewTabWE.sites) {
            const node=myNewTabWE.buildGroup(group);
            node.dataset.astralGroup='1';
            container.appendChild(node);
        }
        myNewTabWE.setupTitleResize(container);
    },

    setupTitleResize: node => {
        const root=node.querySelector('#sites')||node;
        const key='astral.options.navigationTitleRatio.manual.v1';
        const defaultRatio=0.1,minRatio=0.1,maxRatio=0.8;
        const clamp=value=>Math.max(minRatio,Math.min(maxRatio,value));
        const state=root.__astralManualResize||(root.__astralManualResize={ratio:defaultRatio});
        try{
            const saved=localStorage.getItem(key);
            state.ratio=saved!==null&&Number.isFinite(Number(saved))?clamp(Number(saved)):defaultRatio;
        }catch{state.ratio=defaultRatio;}
        const infos=()=>[...root.querySelectorAll('[data-astral-group] .site-info')].filter(info=>!info.closest('[hidden]'));
        const metrics=info=>{
            const style=getComputedStyle(info);
            const iconWidth=info.querySelector('.row-icon')?.getBoundingClientRect().width||36;
            const gap=parseFloat(style.columnGap)||8;
            const paddingLeft=parseFloat(style.paddingLeft)||0;
            const available=Math.max(1,info.clientWidth-paddingLeft-(parseFloat(style.paddingRight)||0)-iconWidth-gap*2);
            return {rect:info.getBoundingClientRect(),iconWidth,gap,paddingLeft,available};
        };
        const save=()=>{try{localStorage.setItem(key,String(state.ratio))}catch{}};
        const apply=()=>{
            infos().forEach(info=>{
                const title=info.querySelector('.row-title');
                const url=info.querySelector('.row-url');
                if(!title||!url)return;
                const m=metrics(info);
                const width=Math.round(m.available*state.ratio*100)/100;
                title.style.flex=`0 0 ${width}px`;
                title.style.width=`${width}px`;
                title.style.minWidth='0';
                url.style.flex='1 1 0';
                url.style.width='auto';
                url.style.minWidth='0';
                const grip=info.querySelector(':scope > .astral-column-resizer');
                if(grip)grip.style.left=`${m.paddingLeft+m.iconWidth+m.gap+width-14}px`;
            });
        };
        infos().forEach(info=>{
            if(info.querySelector(':scope > .astral-column-resizer'))return;
            info.style.position='relative';
            const grip=document.createElement('span');
            grip.className='astral-column-resizer';
            grip.title='拖动调整标题与网址比例；双击恢复默认1:9';
            grip.setAttribute('role','separator');
            grip.setAttribute('aria-label','调整标题与网址的显示比例');
            grip.setAttribute('aria-orientation','vertical');
            grip.tabIndex=0;
            info.appendChild(grip);
        });
        if(!root.dataset.astralManualResizeEvents){
            root.dataset.astralManualResizeEvents='1';
            let active=null;
            root.addEventListener('pointerdown',event=>{
                const grip=event.target.closest('.astral-column-resizer');
                if(!grip||!root.contains(grip)||event.button!==0)return;
                event.preventDefault();
                event.stopPropagation();
                event.stopImmediatePropagation();
                const info=grip.closest('.site-info');
                if(!info)return;
                const row=info.closest('tr[data-drag-item]');
                const wasDraggable=row?.draggable??false;
                if(row)row.draggable=false;
                const m=metrics(info);
                active={row,wasDraggable};
                document.body.classList.add('astral-column-resizing');
                const move=e=>{
                    state.ratio=clamp((e.clientX-m.rect.left-m.paddingLeft-m.iconWidth-m.gap)/m.available);
                    apply();
                };
                const stop=()=>{
                    document.removeEventListener('pointermove',move,true);
                    document.removeEventListener('pointerup',stop,true);
                    document.removeEventListener('pointercancel',stop,true);
                    document.body.classList.remove('astral-column-resizing');
                    if(active?.row)active.row.draggable=active.wasDraggable;
                    active=null;
                    save();
                };
                document.addEventListener('pointermove',move,true);
                document.addEventListener('pointerup',stop,true);
                document.addEventListener('pointercancel',stop,true);
            });
            root.addEventListener('dblclick',event=>{
                const grip=event.target.closest('.astral-column-resizer');
                if(!grip||!root.contains(grip))return;
                event.preventDefault();
                event.stopPropagation();
                state.ratio=defaultRatio;
                apply();
                save();
            });
            root.addEventListener('keydown',event=>{
                const grip=event.target.closest('.astral-column-resizer');
                if(!grip||!root.contains(grip)||!['ArrowLeft','ArrowRight'].includes(event.key))return;
                event.preventDefault();
                const m=metrics(grip.closest('.site-info'));
                state.ratio=clamp(state.ratio+(event.key==='ArrowRight'?12:-12)/m.available);
                apply();
                save();
            });
            if(typeof ResizeObserver!=='undefined'){
                const observer=new ResizeObserver(apply);
                observer.observe(root);
            }
        }
        apply();
    },
	initSites: () => {
        myNewTabWE.renderSites();
        navigationDrag.init();
        $id('new-group').addEventListener('click',async()=>{
            const name=await myNewTabWE.editGroup('',true);if(name===null)return;
            myNewTabWE.sites=AstralStore.read().sites;
            myNewTabWE.sites.push({_syncId:crypto.randomUUID(),name,list:[]});
            if(!myNewTabWE.setStorage())return;myNewTabWE.renderSites();
            $id('sites').lastElementChild?.scrollIntoView({behavior:'smooth',block:'end'});
        });
	},

	initEdit: () => {
        $id('edit-upload').addEventListener('click',()=>{
            upload.value='';upload.accept='image/png,image/jpeg,image/webp,image/gif';
            upload.onchange=async()=>{
                const file=upload.files?.[0];if(!file)return;
                if(!file.type.startsWith('image/')||file.size>5*1024*1024){myNewTabWE.notify('', '图标须小于 5 MB');return}
                try{
                    const source=URL.createObjectURL(file);
                    try{
                        const img=new Image();img.src=source;await img.decode();
                        const canvas=document.createElement('canvas');canvas.width=64;canvas.height=64;
                        const ctx=canvas.getContext('2d');if(!ctx)throw Error('无法创建图片画布');
                        ctx.clearRect(0,0,64,64);const scale=Math.min(64/img.naturalWidth,64/img.naturalHeight);
                        const w=img.naturalWidth*scale,h=img.naturalHeight*scale;ctx.drawImage(img,(64-w)/2,(64-h)/2,w,h);
                        const result=canvas.toDataURL('image/png');if(result.length>120*1024)throw Error('压缩后的图标仍然过大');
                        $id('edit-icon').value=result;
                    }finally{URL.revokeObjectURL(source)}
                }catch(e){myNewTabWE.notify(e.message,'图标处理失败')}
            };upload.click();
        });
        $id('edit-modal').setAttribute('count','0');
		$id('edit-geticon').addEventListener('click', async () => {
   try {
    const url=new URL($id('edit-url').value);
    if(!['http:','https:'].includes(url.protocol))throw Error('仅支持 HTTP(S)');
    const original=$id('edit-url').value,modalCount=$id('edit-modal').getAttribute('count');
    const found=await AstralStore.resolveIcon({url:original});
    if($id('edit-url').value!==original||$id('edit-modal').getAttribute('count')!==modalCount)return;
    if(found){$id('edit-icon').value=found;$id('edit-icon').dataset.autoFound=found;myNewTabWE.notify('', '图标已获取')}
    else myNewTabWE.notify('', '未获取到图标，可手动上传');
   }
   catch(e){myNewTabWE.notify(e.message,'网址无效')}
  });
	},

	init: () => {
		myNewTabWE.initImportExport();
        
		myNewTabWE.initConf();
		myNewTabWE.confListener();
        $id('settings-fields').disabled=false;
		myNewTabWE.initSites();
		myNewTabWE.initEdit();
	},

	confListener: () => {
        $id('config-default').addEventListener('click',async()=>{
            if(myNewTabWE.editing||!await myNewTabWE.confirmDefaults())return;
            try{
                myNewTabWE.cancelLocation?.();for(const id of ['weather-city','weather-lat','weather-lon'])delete $id(id).dataset.dirty;
                const saved=await AstralStore.restorePreset();
                await AstralWallpaper.configure(saved.config,true);
                myNewTabWE.config=saved.config;
                myNewTabWE.sites=saved.sites;
                myNewTabWE.initConf();
                myNewTabWE.renderSites();
            }catch(error){myNewTabWE.notify(error.message,'恢复默认失败')}
        });
		$id('newtab-open').addEventListener('click', e => {
			myNewTabWE.config.newTabOpen = e.target.checked;
			if(!myNewTabWE.setStorage(true))return;
		});
		$id('wallpaper-resolution').addEventListener('change', e => {
			myNewTabWE.config.useBigImage = Number(e.target.value);
			myNewTabWE.setStorage(true);
		});
		$id('bing-max-history').addEventListener('change', e => {
			myNewTabWE.config.bingMaxHistory = Number(e.target.value);
			if(!myNewTabWE.setStorage(true))return;
            AstralWallpaper.configure(myNewTabWE.config).catch(console.warn);
		});
		$id('title').addEventListener('change', e => {
			myNewTabWE.config.title = e.target.value;
			if(!myNewTabWE.setStorage(true))return;
		});

  const city=$id('weather-city'),lat=$id('weather-lat'),lon=$id('weather-lon');
  const choices=$id('weather-candidates'),status=$id('location-status');
  const clearDraft=()=>{for(const el of [city,lat,lon])delete el.dataset.dirty};
  const commit=patch=>{try{clearDraft();myNewTabWE.config=AstralStore.write({config:{...AstralStore.read().config,...patch}}).config;myNewTabWE.initConf();return true}catch(e){myNewTabWE.notify(e.message,'天气设置保存失败');myNewTabWE.initConf();return false}};
  let locationRequest=0;
  for(const el of [city,lat,lon])el.addEventListener('input',()=>{el.dataset.dirty='1'});
   $id('weather-mode').addEventListener('change',e=>{++locationRequest;$id('location-refresh').disabled=false;if(commit({weatherMode:e.target.value})&&e.target.value==='native'&&myNewTabWE.config.weatherLocationMode==='auto')locate()});
  const locate=()=>{
    const request=++locationRequest;
    try{AstralStore.safeSet('astral.weather.location.pending',String(Date.now()));AstralStore.safeSet('astral.weather.location.attempt',String(Date.now()))}catch{}
    if(!navigator.geolocation){status.textContent='当前浏览器不支持定位';return}
    status.textContent='正在请求浏览器位置…';$id('location-refresh').disabled=true;
    navigator.geolocation.getCurrentPosition(async position=>{
      if(request!==locationRequest)return;
      const {latitude,longitude}=position.coords;
      status.textContent='定位成功，正在查询城市名称…';
      const resolved=await AstralWeather.resolveCity(latitude,longitude,true);
      if(request!==locationRequest||AstralStore.read().config.weatherLocationMode!=='auto'||AstralStore.read().config.weatherMode!=='native'){$id('location-refresh').disabled=false;return}
      const cityName=resolved||AstralWeather.coordinateLabel(latitude,longitude);
      if(commit({weatherMode:'native',weatherLocationMode:'auto',weatherLatitude:latitude,weatherLongitude:longitude,weatherCity:cityName})){try{AstralStore.safeSet('astral.weather.location.success',String(Date.now()));AstralStore.safeSet('astral.weather.location.pending','0');AstralStore.safeSet('astral.weather.location.attempt','0')}catch{}status.textContent=resolved?'定位成功：'+cityName:'已定位到 '+cityName+'，城市名称查询暂不可用，可重新定位重试';}
      $id('location-refresh').disabled=false;
    },error=>{if(request!==locationRequest)return;status.textContent='定位失败，继续使用已保存位置';$id('location-refresh').disabled=false;if(myNewTabWE.config.weatherLocationMode!=='auto')myNewTabWE.initConf()},
    {enableHighAccuracy:false,timeout:10000,maximumAge:0});
  };
   $id('location-auto').addEventListener('change',e=>{if(e.target.checked&&commit({weatherLocationMode:'auto'}))locate()});
  $id('location-manual').addEventListener('change',e=>{if(e.target.checked){++locationRequest;$id('location-refresh').disabled=false;commit({weatherMode:'native',weatherLocationMode:'manual'});status.textContent='';++cityRequest;clearTimeout(cityTimer);cityController?.abort();hideChoices()}});
  $id('location-refresh').addEventListener('click',locate);
  const saveCoords=()=>{
    ++locationRequest;++cityRequest;clearTimeout(cityTimer);cityController?.abort();
    const latitude=Number(lat.value),longitude=Number(lon.value);
    if(!lat.value.trim()||!lon.value.trim()||!Number.isFinite(latitude)||Math.abs(latitude)>90||!Number.isFinite(longitude)||Math.abs(longitude)>180){myNewTabWE.notify('', '请输入有效的经纬度');return}
    if(commit({weatherMode:'native',weatherLocationMode:'manual',weatherCity:city.value.trim()||'自定义坐标',weatherLatitude:latitude,weatherLongitude:longitude}))AstralStore.notify('', '位置已保存');
  };
  lat.addEventListener('change',saveCoords);lon.addEventListener('change',saveCoords);
  let cityRequest=0,cityTimer=null,cityController=null;
  const hideChoices=()=>{choices.hidden=true;choices.replaceChildren();city.setAttribute('aria-expanded','false')};
  const chooseCity=r=>{
    ++locationRequest;
    ++cityRequest;clearTimeout(cityTimer);cityController?.abort();
    const shortName=String(r.name||'').trim();
    if(commit({weatherMode:'native',weatherLocationMode:'manual',weatherCity:shortName,weatherLatitude:r.latitude,weatherLongitude:r.longitude})){
      city.value=shortName;hideChoices();status.textContent='已选择：'+[r.name,r.admin1,r.country].filter(Boolean).join(' · ');
    }
  };
  const searchCity=async(name)=>{
    const requestId=++cityRequest;cityController?.abort();hideChoices();
    if(!name){status.textContent='';return}
    status.textContent='正在搜索城市…';
    const controller=new AbortController();cityController=controller;
    const timer=setTimeout(()=>controller.abort(),10000);
    try{
      const candidates=await AstralWeather.searchCities(name,controller.signal);if(requestId!==cityRequest)return;
      if(!candidates.length){status.textContent='未找到匹配地点，可手动输入经纬度';return}
      for(const r of candidates){
        const option=document.createElement('button');option.type='button';option.className='city-suggestion';option.setAttribute('role','option');
        option.textContent=[r.name,r.admin1,r.country].filter(Boolean).join(' · ');
        option.addEventListener('click',()=>chooseCity(r));choices.append(option);
      }
      choices.hidden=false;city.setAttribute('aria-expanded','true');status.textContent='请选择下方匹配地点';
    }catch(e){if(requestId===cityRequest&&e.name!=='AbortError')status.textContent='城市搜索失败：'+e.message+'；可输入经纬度'}
    finally{clearTimeout(timer)}
  };
  city.addEventListener('input',()=>{++cityRequest;clearTimeout(cityTimer);cityController?.abort();hideChoices();const name=city.value.trim();if(!name){status.textContent='';return}cityTimer=setTimeout(()=>searchCity(name),350)});
  myNewTabWE.cancelLocation=()=>{++locationRequest;++cityRequest;clearTimeout(cityTimer);cityController?.abort();$id('location-refresh').disabled=false;$id('weather-location-save').disabled=false;hideChoices()};
  const saveManual=async()=>{
    ++locationRequest;clearTimeout(cityTimer);cityController?.abort();const request=++cityRequest;
    const name=city.value.trim(),button=$id('weather-location-save');
    const latitude=Number(lat.value),longitude=Number(lon.value);
    if(lat.dataset.dirty||lon.dataset.dirty||name===myNewTabWE.config.weatherCity){saveCoords();return}
    if(!name){status.textContent='请输入城市名称或经纬度';return}
    button.disabled=true;status.textContent='正在查找并保存城市…';
    const controller=new AbortController();cityController=controller;const timer=setTimeout(()=>controller.abort(),10000);
    try{
      const results=await AstralWeather.searchCities(name,controller.signal);if(request!==cityRequest)return;
      const result=results.find(r=>r.name===name)||results[0];
      if(!result||!Number.isFinite(result.latitude)||!Number.isFinite(result.longitude))throw Error('未找到城市，请选择搜索结果或输入经纬度');
      chooseCity(result);
    }catch(e){if(request===cityRequest)status.textContent='城市未保存：'+(e.name==='AbortError'?'查询超时，请重试':e.message)}
    finally{clearTimeout(timer);button.disabled=false}
  };
  $id('weather-location-save').addEventListener('click',saveManual);
  city.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();return saveManual()}});
  choices.addEventListener('pointerdown',e=>e.preventDefault());
  city.addEventListener('focus',()=>{if(city.value.trim()!==myNewTabWE.config.weatherCity)searchCity(city.value.trim())});
  city.addEventListener('keydown',e=>{if(e.key==='Escape')hideChoices();if(e.key==='ArrowDown'&&!choices.hidden){e.preventDefault();choices.querySelector('button')?.focus()}});
  choices.addEventListener('keydown',e=>{const items=[...choices.querySelectorAll('button')];const i=items.indexOf(document.activeElement);if(e.key==='ArrowDown'){e.preventDefault();items[Math.min(i+1,items.length-1)]?.focus()}else if(e.key==='ArrowUp'){e.preventDefault();if(i<=0)city.focus();else items[i-1].focus()}else if(e.key==='Escape'){hideChoices();city.focus()}});
  document.addEventListener('pointerdown',e=>{if(!e.target.closest('.city-search-wrap'))hideChoices()});

	},
	buildGroup: group => {
		let node = $id('template-group').cloneNode(true);
		node.removeAttribute('id');
		node.removeAttribute('hidden');
        node.dataset.dragGroup=group._syncId;
		let table = node.querySelector('.group-table'),
			row = node.querySelector('.template-row');

		node.querySelector('.group-name').textContent = group.name;
		node.querySelector('.group-up').addEventListener('click', () => {
			let index = myNewTabWE.sites.indexOf(group);
			if (index) {   //不是第一个
				myNewTabWE.sites[index - 1] = myNewTabWE.sites.splice(index, 1, myNewTabWE.sites[index - 1])[0];
				if(!myNewTabWE.setStorage())return;
				node.parentNode.insertBefore(node, node.previousElementSibling);
				node.scrollIntoView({ behavior: 'smooth', block: 'start' });
			}
		});
		node.querySelector('.group-down').addEventListener('click', () => {
			let index = myNewTabWE.sites.indexOf(group);
			if (index + 1 < myNewTabWE.sites.length) {   //不是最后一个
				myNewTabWE.sites[index + 1] = myNewTabWE.sites.splice(index, 1, myNewTabWE.sites[index + 1])[0];
				if(!myNewTabWE.setStorage())return;
				node.parentNode.insertBefore(node.nextElementSibling, node);
				node.scrollIntoView({ behavior: 'smooth', block: 'start' });
			}
		});
		node.querySelector('.group-add').addEventListener('click', () => {
			let site = {
				_syncId:crypto.randomUUID(),
				title: '',
				url: '',
				icon: ''
			};
            myNewTabWE.editSite(site).then(ok=>{
                if(!ok)return;
                const latest=AstralStore.read().sites;
                const target=latest.find(g=>group._syncId?g._syncId===group._syncId:g.name===group.name);
                if(!target){myNewTabWE.notify('', '分组已变化，请刷新重试');return}
                target.list.push(site);myNewTabWE.sites=latest;if(myNewTabWE.setStorage())myNewTabWE.renderSites();
            });
		});
        node.querySelector('.group-rename').addEventListener('click',async()=>{
            const identity={id:group._syncId,name:group.name};
            const name=await myNewTabWE.editGroup(group.name);if(name===null)return;
            const latest=AstralStore.read().sites;
            const target=latest.find(g=>identity.id?g._syncId===identity.id:g.name===identity.name);
            if(!target){myNewTabWE.sites=latest;myNewTabWE.renderSites();myNewTabWE.notify('', '分组已删除，请刷新重试');return}
            target.name=name;myNewTabWE.sites=latest;if(myNewTabWE.setStorage())myNewTabWE.renderSites();
        });
		node.querySelector('.group-delete').addEventListener('click', () => {
			myNewTabWE.sites.splice(myNewTabWE.sites.indexOf(group), 1);
			if(!myNewTabWE.setStorage())return;
			$id('sites').removeChild(node);
		});
		for (let site of group.list) {
			table.appendChild(myNewTabWE.buildTr(site, group.list, row.cloneNode(true)));
		}
		return node;
	},
	buildTr: (site, list, node) => {
		node.removeAttribute('class');
		node.removeAttribute('hidden');
		let title = node.querySelector('.row-title'),
			img = node.querySelector('.row-icon img'),
			url = node.querySelector('.row-url');
		title.textContent = title.title = site.title;
        node.dataset.dragItem=site._syncId;
        node.draggable=true;
        node.title='拖动此行可调整网址顺序';
		img.title = AstralStore.setFavicon(img,site);
		url.textContent = url.title = site.url;
		node.querySelector('.row-up').addEventListener('click', () => {
			let index = list.indexOf(site);
			if (index) {   //不是第一个
				list[index - 1] = list.splice(index, 1, list[index - 1])[0];
				if(!myNewTabWE.setStorage())return;
				node.parentNode.insertBefore(node, node.previousElementSibling);
			}
		});
		node.querySelector('.row-down').addEventListener('click', () => {
			let index = list.indexOf(site);
			if (index + 1 < list.length) {   //不是最后一个
				list[index + 1] = list.splice(index, 1, list[index + 1])[0];
				if(!myNewTabWE.setStorage())return;
				node.parentNode.insertBefore(node.nextElementSibling, node);
			}
		});
        node.querySelector('.row-edit').addEventListener('click',()=>{
            const identity={id:site._syncId,url:site.url,title:site.title};
            myNewTabWE.editSite(site).then(ok=>{
                if(!ok)return;
                const latest=AstralStore.read().sites;
                const target=latest.flatMap(g=>g.list).find(s=>identity.id?s._syncId===identity.id:s.url===identity.url&&s.title===identity.title);
                if(!target){myNewTabWE.sites=latest;myNewTabWE.renderSites();myNewTabWE.notify('', '网址已变化，请刷新重试');return}
                Object.assign(target,{title:site.title,url:site.url,icon:site.icon,iconMode:site.iconMode});
                myNewTabWE.sites=latest;if(!myNewTabWE.setStorage())return;myNewTabWE.renderSites();
            });
        });
		node.querySelector('.row-delete').addEventListener('click', () => {
			list.splice(list.indexOf(site), 1);
			if(!myNewTabWE.setStorage())return;
			node.parentNode.removeChild(node);
		});
		return node;
	},
    confirmDefaults:()=>new Promise(resolve=>{
        const modal=$id('defaults-modal');myNewTabWE.editing=true;
        const finish=confirmed=>{modal.style.display='none';modal.onkeydown=null;$id('defaults-confirm').onclick=null;$id('defaults-cancel').onclick=null;myNewTabWE.editing=false;$id('config-default').focus();resolve(confirmed)};
        $id('defaults-confirm').onclick=()=>finish(true);$id('defaults-cancel').onclick=()=>finish(false);
        modal.onkeydown=event=>{if(event.key==='Escape'){event.preventDefault();finish(false)}else if(event.key==='Tab'){event.preventDefault();(event.target===$id('defaults-cancel')?$id('defaults-confirm'):$id('defaults-cancel')).focus()}};
        modal.style.display='flex';$id('defaults-cancel').focus();
    }),
    editGroup:(name='',creating=false)=>new Promise(resolve=>{
        const modal=$id('group-modal'),input=$id('group-name');myNewTabWE.editing=true;
        $id('group-modal-heading').textContent=creating?'新增分组':'编辑分组';input.value=name;
        const finish=value=>{modal.style.display='none';myNewTabWE.editing=false;modal.onkeydown=null;resolve(value);if(value===null)queueMicrotask(()=>dispatchEvent(new StorageEvent('storage',{key:'astral.web.settings'})))};
        $id('group-confirm').onclick=()=>finish(input.value.trim());$id('group-cancel').onclick=()=>finish(null);
        modal.onkeydown=event=>{if(event.key==='Escape'){event.preventDefault();finish(null)}else if(event.key==='Enter'){event.preventDefault();finish(input.value.trim())}};
        modal.style.display='flex';input.focus();input.select?.();
    }),
	editSite: site => {
        myNewTabWE.editing=true;
		return new Promise((resolve, reject) => {
			$id('edit-title').value = site.title;
			$id('edit-url').value = site.url;
			$id('edit-icon').value = site.icon || '';
            $id('edit-icon').dataset.autoFound = site.iconMode==='auto' ? (site.icon||'') : '';  
			$id('edit-geticon').textContent = '自动获取';
			$id('edit-confirm').onclick = async () => {
                const input=$id('edit-icon').value.trim();
                if(input){
                 let valid=false;
                 try{const url=new URL(input);valid=['http:','https:'].includes(url.protocol)||(/^data:image\/(?:png|jpeg|gif|webp|svg\+xml|x-icon|vnd\.microsoft\.icon)[;,]/i.test(input))}catch{}
                 if(!valid){AstralStore.notify('请输入有效的 HTTP(S) 图片地址或图片 Data URL','图标地址无效');return}
                 try{await Promise.race([new Promise((resolve,reject)=>{const img=new Image();img.onload=()=>img.naturalWidth?resolve():reject(Error('图片无效'));img.onerror=()=>reject(Error('图片加载失败'));img.src=input}),new Promise((_,reject)=>setTimeout(()=>reject(Error('图片加载超时')),5000))])}
                 catch(e){AstralStore.notify('','图标无法加载');return}
                }
				myNewTabWE.editing=false;
                site.title = $id('edit-title').value;
				site.url = $id('edit-url').value;
				site.icon = input;
                site.iconMode = site.icon && site.icon === $id('edit-icon').dataset.autoFound ? 'auto' : 'custom';
				$id('edit-modal').style.display = 'none';
				$id('edit-modal').setAttribute('count', parseInt($id('edit-modal').getAttribute('count')) + 1);
				resolve(true);
			};
			$id('edit-cancel').onclick = () => {
                myNewTabWE.editing=false;
                queueMicrotask(()=>dispatchEvent(new StorageEvent('storage',{key:'astral.web.settings'})));
				$id('edit-modal').style.display = 'none';
				$id('edit-modal').setAttribute('count', parseInt($id('edit-modal').getAttribute('count')) + 1);
				resolve(false);
			};
			$id('edit-modal').style.display = 'flex';
			$id('edit-title').focus();
		});
	}
};

myNewTabWE.getStorage().then(myNewTabWE.init).catch(e=>{console.error('Astral 选项初始化失败',e);AstralStore.notify(e.message,'选项初始化失败')});

addEventListener('storage',()=>{
 const data=AstralStore.read();
 if(!AstralCompat.equal(myNewTabWE.config,data.config)){myNewTabWE.config=data.config;myNewTabWE.initConf()}
 if(!myNewTabWE.editing&&!AstralCompat.equal(myNewTabWE.sites,data.sites)){myNewTabWE.sites=data.sites;myNewTabWE.renderSites()}
});

/* customize.js */

(()=>{
 const id=name=>document.getElementById(name);
 const modal=id('customize-modal');
 const editor=id('index-css');
 const tips=id('customize-tips');
 const trigger=id('open-customize');
 const closer=id('customize-close');
 if(!modal||!editor||!trigger||!closer){
  console.error('Astral 定制弹窗缺少必要页面元素');
  return;
 }
 let defaultCSS='',defaultCSSReady=false,opened=false;
 const adjust=()=>{editor.rows=Math.max(12,editor.value.split('\n').length)};
 const close=()=>{
  if(!opened)return;
  opened=false;
  modal.style.display='none';
  if(typeof myNewTabWE!=='undefined')myNewTabWE.editing=false;
  trigger.focus();
 };
 const open=()=>{
  if(opened||typeof myNewTabWE!=='undefined'&&myNewTabWE.editing)return;
  try{
   const saved=AstralStore.read().css;
   editor.value=saved.index||'';
   tips.textContent='';
  }catch(error){
   console.warn('定制样式读取失败',error);
   editor.value='';
   tips.textContent='无法读取已有主页样式';
  }
  setPreview(false);
  adjust();
  opened=true;
  if(typeof myNewTabWE!=='undefined')myNewTabWE.editing=true;
  modal.style.display='flex';
  closer.focus();
 };
 trigger.addEventListener('click',open);
 closer.addEventListener('click',close);
 modal.addEventListener('click',event=>{if(event.target===modal)close()});
 modal.addEventListener('keydown',event=>{
  if(event.key==='Escape'){event.preventDefault();close()}
  if(event.key==='Tab'){
   const focusable=[...modal.querySelectorAll('button:not([disabled]),textarea:not([disabled])')].filter(el=>el.getClientRects().length);
   if(!focusable.length)return;
   const first=focusable[0],last=focusable[focusable.length-1];
   if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus()}
   else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus()}
  }
 });
 const preview=id('index-css-preview');
 const browse=id('index-browse');
 const setPreview=(show)=>{
  preview.hidden=!show;
  editor.hidden=show;
  browse.textContent=show?'返回编辑':'浏览';
  if(show){preview.textContent=defaultCSSReady?defaultCSS:'默认样式尚未加载';preview.focus()}
  else editor.focus();
 };
 browse.addEventListener('click',()=>setPreview(preview.hidden));
 id('index-default').addEventListener('click',()=>{
  if(!defaultCSSReady){AstralStore.notify('','无法读取默认样式');return}
  if(!editor.value||confirm('是否加载默认 CSS？')){editor.value=defaultCSS;adjust()}
 });
 id('index-save').addEventListener('click',async()=>{
  try{
   AstralStore.write({css:{index:editor.value}});
   if(typeof AstralStore.flush==='function')await AstralStore.flush();
   AstralStore.notify('','主页样式已保存');
   tips.textContent='';
  }catch(error){AstralStore.notify(error.message,'保存失败')}
 });
 editor.addEventListener('input',adjust);
 editor.addEventListener('keydown',event=>{
  if(event.key!=='Tab')return;
  event.preventDefault();
  const start=editor.selectionStart,end=editor.selectionEnd;
  editor.value=editor.value.slice(0,start)+'\t'+editor.value.slice(end);
  editor.selectionStart=editor.selectionEnd=start+1;
  adjust();
 });
 fetch('../css/index.css?v=da1465f43a3788cc',{cache:'no-store'}).then(response=>{
  if(!response.ok)throw Error('无法读取默认样式');
  return response.text();
 }).then(content=>{defaultCSS=content;defaultCSSReady=true}).catch(error=>console.warn('无法读取默认样式',error));
})();
