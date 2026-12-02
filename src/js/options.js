'use strict';

/* options-drag.js */
const navigationDrag=(()=>{
 let dragging=null,initialized=false;
 const rootId='sites';
 const groupOf=el=>el?.closest('[data-drag-group]');
 const rowOf=el=>el?.closest('[data-drag-item]');
 const clear=()=>{
  const root=document.getElementById(rootId);
  root?.querySelectorAll('.astral-drop-target,.dragging').forEach(el=>el.classList.remove('astral-drop-target','dragging'));
  dragging=null;
 };
 function move(sourceGroupId,itemId,targetGroupId,targetItemId,after){
  const current=AstralStore.read();
  const groups=JSON.parse(JSON.stringify(current.sites||[]));
  const from=groups.find(g=>g._syncId===sourceGroupId);
  const to=groups.find(g=>g._syncId===targetGroupId);
  if(!from||!to)return false;
  if(itemId){
   const index=from.list.findIndex(site=>site._syncId===itemId);
   if(index<0)return false;
   const [site]=from.list.splice(index,1);
   let targetIndex=targetItemId?to.list.findIndex(s=>s._syncId===targetItemId):-1;
   if(targetIndex<0)targetIndex=to.list.length;
   else if(after)targetIndex++;
   to.list.splice(targetIndex,0,site);
  }else{
   const fromIndex=groups.findIndex(g=>g._syncId===sourceGroupId);
   const [group]=groups.splice(fromIndex,1);
   let targetIndex=groups.findIndex(g=>g._syncId===targetGroupId);
   if(targetIndex<0)return false;
   if(after)targetIndex++;
   groups.splice(targetIndex,0,group);
  }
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
   const handle=event.target.closest('.astral-drag-handle');
   if(!row&&!handle)return;
   if(event.target.closest('button,input,textarea,select,.astral-column-resizer')&&!handle){event.preventDefault();return;}
   const source=row||handle;
   const group=groupOf(source);
   if(!group){event.preventDefault();return;}
   dragging={groupId:group.dataset.dragGroup,itemId:row?.dataset.dragItem||null};
   event.dataTransfer.effectAllowed='move';
   event.dataTransfer.setData('text/plain',dragging.itemId||'astral-group');
   if(row)row.classList.add('dragging');
   else handle.classList.add('dragging');
  });
  root.addEventListener('dragover',event=>{
   if(!dragging)return;
   const group=groupOf(event.target);
   if(!group)return;
   const row=rowOf(event.target);
   if(dragging.itemId&&row?.dataset.dragItem===dragging.itemId)return;
   if(!dragging.itemId&&row)return;
   event.preventDefault();
   event.dataTransfer.dropEffect='move';
   root.querySelectorAll('.astral-drop-target').forEach(el=>el.classList.remove('astral-drop-target'));
   (dragging.itemId&&row?row:group).classList.add('astral-drop-target');
  });
  root.addEventListener('drop',event=>{
   if(!dragging)return;
   const group=groupOf(event.target);
   if(!group){clear();return;}
   const row=rowOf(event.target);
   if(!dragging.itemId&&row){clear();return;}
   event.preventDefault();
   const target=dragging.itemId&&row?row:group;
   const rect=target.getBoundingClientRect();
   const after=event.clientY>rect.top+rect.height/2;
   const targetItem=dragging.itemId?row?.dataset.dragItem||null:null;
   const same=dragging.groupId===group.dataset.dragGroup&&dragging.itemId===targetItem;
   const source={...dragging};
   clear();
   if(!same)move(source.groupId,source.itemId,group.dataset.dragGroup,targetItem,after);
  });
  root.addEventListener('dragend',clear);
 }
 return {init};
})();

/* bookmark-import.js */

window.AstralBookmarkImport=(()=>{
 const id=n=>document.getElementById(n), PER_ROW=6;

 const maxRows=()=>AstralStore.read().config.bookmarkImportMaxRows ?? 12;
 let tree=[], selected=new Map(), sequence=0, busy=false, open=false;
 const folder=(title,children=[])=>({type:'folder',title:String(title||''),children,id:'folder-'+(++sequence)});
 const bookmark=(title,url)=>({type:'bookmark',title:String(title||''),url:String(url||'')});
 function fromChrome(nodes){return nodes.map(n=>n.url!==undefined?bookmark(n.title,n.url):folder(n.title,fromChrome(n.children||[])));}
 function htmlTree(text){
  const doc=new DOMParser().parseFromString(text,'text/html');const root=doc.querySelector('dl');if(!root)throw Error('这不是有效的书签 HTML 文件');
  function walk(dl){
   const result=[],items=Array.from(dl.children);
   for(let i=0;i<items.length;i++){
    const el=items[i];if(!['DT','DD'].includes(el.tagName))continue;
    const head=Array.from(el.children).find(c=>['H3','A'].includes(c.tagName))||el.querySelector(':scope > h3, :scope > a');
    if(!head)continue;
    if(head.tagName==='A'){
     result.push(bookmark(head.textContent.trim(),head.getAttribute('href')||''));continue;
    }
    let nested=Array.from(el.children).find(c=>c.tagName==='DL');
    if(!nested){let next=items[i+1];if(next?.tagName==='DL'){nested=next;i++;}else if(next?.tagName==='DD'){nested=next.querySelector('dl');if(nested)i++;}}
    result.push(folder(head.textContent.trim(),nested?walk(nested):[]));
   }
   return result;
  }
  const parsed=walk(root);if(!parsed.length)throw Error('HTML 中未找到书签文件夹或网址');return parsed;
 }
 function validUrl(raw){try{const u=new URL(raw.trim());if(!['https:','http:','mailto:'].includes(u.protocol)||u.username||u.password)return null;return u.href;}catch{return null;}}
 function gather(node,out=[]){for(const c of node.children||[]){if(c.type==='bookmark')out.push(c);else gather(c,out);}return out;}
 function countRows(groups){return groups.reduce((sum,g)=>sum+Math.ceil((g.list||[]).length/PER_ROW),0);}
 function visibleGroups(groups){return groups.filter(g=>String(g.name).toLowerCase()!=='yooo');}
 function pathLabel(node,path){return [...path,node.title].filter(Boolean).join(' / ');}
 // A folder selection applies to its descendants. Individual descendants can
 // override it, including while the proposed import exceeds the row limit.
 function selectedState(node,ancestors=[]){
  let active=false;
  for(const ancestor of [...ancestors,node]){
   const setting=selected.get(ancestor.id);
   if(setting)active=setting.enabled;
  }
  return active;
 }
 function folderState(node,ancestors=[]){
  const active=selectedState(node,ancestors);
  const subfolders=(node.children||[]).filter(c=>c.type==='folder');
  if(!subfolders.length)return {checked:active,partial:false};
  const states=subfolders.map(child=>folderState(child,[...ancestors,node]));
  const all=active&&states.every(st=>st.checked);
  const any=active||states.some(st=>st.checked||st.partial);
  return {checked:all,partial:any&&!all};
 }
 function drawFolders(){
  const area=id('bookmark-folders');area.replaceChildren();
  function walk(node,path=[],level=0,parent=area){
   if(node.type!=='folder')return;
   const full=pathLabel(node,path);
   const details=document.createElement('details');
   details.className='bookmark-folder';details.open=level<2;
   const row=document.createElement('summary');
   const label=document.createElement('label');label.className='bookmark-folder-label';
   const checkbox=document.createElement('input');checkbox.type='checkbox';
   const state=folderState(node,pathNodes(node));
   checkbox.checked=state.checked;checkbox.indeterminate=state.partial;
   checkbox.dataset.folder=node.id;
   const title=document.createElement('span');title.textContent=node.title||'未命名文件夹';title.title=full;
   const count=document.createElement('small');count.textContent=String(gather(node).length);
   label.append(checkbox,title,count);row.append(label);details.append(row);
   checkbox.addEventListener('click',e=>e.stopPropagation());
   checkbox.addEventListener('change',()=>choose(node,full,checkbox.checked));
   for(const c of node.children||[])if(c.type==='folder')walk(c,[...path,node.title],level+1,details);
   parent.append(details);
  }
  for(const n of tree)if(n.type==='folder')walk(n);
 }
 function pathNodes(node){
  const result=[];
  function visit(nodes,ancestors){
   for(const current of nodes){
    if(current===node){result.push(...ancestors);return true;}
    if(current.type==='folder'&&visit(current.children||[],[...ancestors,current]))return true;
   }
   return false;
  }
  visit(tree,[]);return result;
 }
 function choose(node,path,checked){
  // Reset overrides within the selected subtree: selecting a parent selects
  // every child, while deselecting a child excludes only that subtree.
  for(const [key,entry] of selected){
   if(entry.node===node||isAncestor(node,entry.node))selected.delete(key);
  }
  const inherited=selectedState(node,pathNodes(node));
  if(checked!==inherited){
   selected.set(node.id,{node,path,target:'auto',name:node.title||'未命名文件夹',enabled:checked});
  }
  drawFolders();drawPreview();
 }
 function isAncestor(a,b){
  if(a===b)return false;
  for(const c of a.children||[]){
   if(c===b||c.type==='folder'&&isAncestor(c,b))return true;
  }
  return false;
 }
 function selectedEntries(){return Array.from(selected.values()).filter(entry=>entry.enabled);}
 function gatherSelected(entry){
  const out=[];
  function walk(node){
   for(const child of node.children||[]){
    if(child.type==='bookmark'){out.push(child);continue;}
    const override=selected.get(child.id);
    // A positive override has its own target group; do not double-import it.
    if(override)continue;
    walk(child);
   }
  }
  walk(entry.node);return out;
 }
 function importMode(){return id('bookmark-replace').checked?'replace':'merge';}
 function plan(base=AstralStore.read().sites){
  const groups=importMode()==='merge'?structuredClone(base):[];
  let invalid=0,duplicates=0,added=0;
  for(const entry of selectedEntries()){
   const source=gatherSelected(entry),valid=[];
   for(const b of source){const url=validUrl(b.url);if(!url){invalid++;continue;}valid.push({url,title:b.title||url});}
   if(!valid.length)continue;
   let target=entry.target==='new'?null:entry.target==='auto'?groups.find(g=>g.name===entry.name):groups.find(g=>g._syncId===entry.target);
   if(!target){target={_syncId:crypto.randomUUID(),name:entry.name,list:[]};groups.push(target);}
   const urls=new Set(target.list.map(s=>validUrl(s.url)||s.url));
   for(const b of valid){if(urls.has(b.url)){duplicates++;continue;}urls.add(b.url);target.list.push({_syncId:crypto.randomUUID(),title:b.title,url:b.url,icon:'',iconMode:'auto'});added++;}
  }
  return {sites:groups,rows:countRows(visibleGroups(groups)),added,duplicates,invalid,selected:selectedEntries().length};
 }
 function announce(message){id('bookmark-message').textContent=message;}
 function drawPreview(){const p=plan(),base=AstralStore.read().sites,existingRows=countRows(visibleGroups(base));
  const mapping=id('bookmark-targets');mapping.replaceChildren();
  for(const entry of selectedEntries()){
   const row=document.createElement('div');row.className='bookmark-target-row';
   const label=document.createElement('span');label.textContent=entry.path;label.title=entry.path;
   const select=document.createElement('select');select.setAttribute('aria-label','目标分组：'+entry.path);
   const options=[['auto','自动匹配 / 新建'],['new','新建 '+entry.name],...base.map(g=>[g._syncId,'合并到 '+g.name])];
   for(const [value,text] of options){const opt=document.createElement('option');opt.value=value;opt.textContent=text;select.append(opt);}
   select.value=entry.target;select.addEventListener('change',()=>{entry.target=select.value;drawPreview();});
   row.append(label,select);mapping.append(row);
  }
  id('bookmark-stats').textContent=`现有导航 ${existingRows} 行 · 已选 ${p.selected} 个文件夹 · 新增 ${p.added} 个链接 · 重复 ${p.duplicates} · 无效 ${p.invalid} · 预计 ${p.rows} / ${maxRows()} 行`;
  const bytes=new TextEncoder().encode(JSON.stringify({...AstralStore.read(),sites:p.sites})).length;
  id('bookmark-sync-hint').textContent=bytes>40000?'提示：预计配置体积较大，可能超出云同步容量；本机导入不受影响。':'';
  if(p.rows>maxRows())announce(`预计 ${p.rows} 行，超过设置的 ${maxRows()} 行，仍可导入`);
  else announce('');
  id('bookmark-confirm').disabled=!p.selected||!p.added&&importMode()==='merge';
 }
 function show(){open=true;myNewTabWE.editing=true;id('bookmark-modal').style.display='flex';id('bookmark-cancel').focus();}
 function hide(){open=false;myNewTabWE.editing=false;id('bookmark-modal').style.display='none';id('bookmark-replace-confirm').hidden=true;}
 async function readChrome(){

  const has=await chrome.permissions.request({permissions:['bookmarks']});
  if(!has)throw Error('未授予浏览器书签权限');
  const roots=await chrome.bookmarks.getTree();return fromChrome(roots.flatMap(n=>n.children||[]));
 }
 async function load(source){if(busy)return;busy=true;try{
  sequence=0;const parsed=source==='chrome'?await readChrome():htmlTree(await id('bookmark-file').files[0].text());
  tree=parsed;selected=new Map();drawFolders();drawPreview();announce('请选择要导入的文件夹');
 }catch(e){announce(e.message||String(e));}finally{busy=false;}}
 function confirmReplacement(count){return new Promise(resolve=>{
  const box=id('bookmark-replace-confirm');box.hidden=false;
  id('bookmark-replace-note').textContent=`将用 ${count} 个书签分组替换现有全部导航。其他设置不受影响。`;
  const yes=id('bookmark-replace-yes'),no=id('bookmark-replace-no');
  const finish=ok=>{box.hidden=true;yes.onclick=no.onclick=null;resolve(ok);};
  yes.onclick=()=>finish(true);no.onclick=()=>finish(false);no.focus();
 });}
 async function commit(){if(busy||!selectedEntries().length)return;busy=true;id('bookmark-confirm').disabled=true;
  try{
   await AstralStore.flush();const current=AstralStore.read().sites;const p=plan(current);
   if(importMode()==='replace'&&!await confirmReplacement(p.sites.length))return;
   const validated=AstralStore.validate({...AstralStore.read(),sites:p.sites});
   AstralStore.write({sites:validated.sites});await AstralStore.flush();
   myNewTabWE.sites=AstralStore.read().sites;myNewTabWE.renderSites();hide();
   myNewTabWE.notify(`新增 ${p.added} 个，重复 ${p.duplicates} 个，无效 ${p.invalid} 个`,'书签导入完成');
  }catch(e){announce('导入失败：'+(e.message||String(e)));}finally{busy=false;id('bookmark-confirm').disabled=false;}}
 function init(){
  id('bookmark-open').addEventListener('click',()=>{tree=[];selected=new Map();id('bookmark-file').value='';id('bookmark-folders').replaceChildren();drawPreview();show();});
  id('bookmark-cancel').addEventListener('click',hide);
  id('bookmark-modal').addEventListener('keydown',e=>{if(e.key==='Escape'&&!id('bookmark-replace-confirm').hidden){e.preventDefault();id('bookmark-replace-no').click();}else if(e.key==='Escape'){e.preventDefault();hide();}});
  id('bookmark-chrome').addEventListener('click',()=>load('chrome'));
  id('bookmark-html').addEventListener('click',()=>{id('bookmark-file').value='';id('bookmark-file').click();});
  id('bookmark-file').addEventListener('change',()=>{if(id('bookmark-file').files?.[0])load('html');});
  for(const x of ['bookmark-merge','bookmark-replace'])id(x).addEventListener('change',drawPreview);
  id('bookmark-confirm').addEventListener('click',commit);
 }

 function refresh(){if(open)drawPreview();}
 return {init,refresh,htmlTree,fromChrome,countRows,validUrl};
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

 getStorage: async () => {await AstralStore.ready;const data=AstralStore.read();myNewTabWE.config=data.config;myNewTabWE.sites=data.sites},
 setStorage: isConfig => {try{const saved=AstralStore.write(isConfig?{config:myNewTabWE.config}:{sites:myNewTabWE.sites});if(isConfig)myNewTabWE.config=saved.config;const el=document.getElementById('save-status');if(el){el.textContent='保存中…';clearTimeout(myNewTabWE.saveStatusTimer);myNewTabWE.saveStatusTimer=setTimeout(()=>el.textContent='',1800)}return true}catch(e){const el=document.getElementById('save-status');if(el)el.textContent='保存失败';const previous=AstralStore.read();myNewTabWE.config=previous.config;myNewTabWE.sites=previous.sites;AstralStore.notify(e.message,'保存失败');queueMicrotask(()=>{myNewTabWE.initConf();myNewTabWE.renderSites()});return false}},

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
    const imported=await AstralStore.importData(data);for(const id of ['weather-city','weather-lat','weather-lon'])delete $id(id).dataset.dirty;myNewTabWE.config=imported.config;myNewTabWE.sites=imported.sites;myNewTabWE.initConf();myNewTabWE.renderSites();dispatchEvent(new StorageEvent('storage',{key:'astral.web.settings'}));
    const syncNotice=imported.importOutcome?.uploadError?'；已保存本机，云同步失败：'+imported.importOutcome.uploadError:imported.importOutcome?.uploaded?'；已同步':'；仅保存本机';
    AstralStore.notify(imported.sites.length+' 组、'+imported.sites.reduce((n,g)=>n+g.list.length,0)+' 个网址'+locationWarning+syncNotice,'配置已导入');
   }catch(e){try{await chrome.storage.local.set({__astralImportFailure:{kind:'local',message:e.message||String(e),at:Date.now()}})}catch{}const meta=(await chrome.storage.local.get('__astralSync')).__astralSync;myNewTabWE.notify(e.message+(meta?.importBlocked?'；同步已暂停，请重试导入或手动开启同步':''),'导入配置失败')}finally{$id('import').disabled=false}};upload.click()});
  $id('export').addEventListener('click',async()=>{
   const button=$id('export');
   if(button.disabled)return;
   button.disabled=true;
   try{
    await AstralStore.flush();const data=AstralStore.read();

    const {sites}=await AstralStore.exportSitesWithIcons(data.sites);
    const meta=(await chrome.storage.local.get('__astralSync')).__astralSync;
    const syncEnabled=meta ? !!meta.enabled && !meta.userDisabled && !meta.importBlocked : true;
    const config={...AstralCompat.portable(data.config),syncEnabled};
    AstralStore.download(new Blob([JSON.stringify({config,sites,css:data.css},null,2)+'\n'],{type:'application/json'}),'AstralNewTab.json');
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
        $id('bookmark-max-rows').value = String(myNewTabWE.config.bookmarkImportMaxRows ?? 12);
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
        window.AstralBookmarkImport.init();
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
                dispatchEvent(new Event('astral-defaults-restored'));
                if(saved.uploadError)myNewTabWE.notify(saved.uploadError,'预设已恢复，云端同步失败');
            }catch(error){myNewTabWE.notify(error.message,'恢复默认未完全完成')}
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
            dispatchEvent(new Event('astral-history-changed'));
		});
        $id('bookmark-max-rows').addEventListener('change',e=>{
            const value=Number(e.target.value);
            if(!Number.isInteger(value)||value<1||value>999){
                e.target.value=String(AstralStore.read().config.bookmarkImportMaxRows ?? 12);
                myNewTabWE.notify('请输入 1～999 的整数','设置无效');
                return;
            }
            myNewTabWE.config.bookmarkImportMaxRows=value;
            if(myNewTabWE.setStorage(true))window.AstralBookmarkImport.refresh();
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
		let table = node.querySelector('.group-table'),
			row = node.querySelector('.template-row');


		node.dataset.dragGroup=group._syncId;
        const groupHeader=node.querySelector('.group-name');
        groupHeader.textContent=group.name;
        const groupHandle=document.createElement('button');groupHandle.type='button';groupHandle.className='astral-drag-handle';groupHandle.draggable=true;groupHandle.textContent='⠿';groupHandle.title='拖动调整分组顺序';groupHandle.setAttribute('aria-label','拖动分组 '+group.name);
        groupHeader.before(groupHandle);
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
                const button=$id('edit-confirm');
                if(button.disabled)return;
                const icon=$id('edit-icon').value.trim();
                const automatic=!!icon && icon===$id('edit-icon').dataset.autoFound;
                if(icon && !automatic){
                    const validURL=(()=>{
                        if(/^data:image\/(?:png|jpeg|gif|webp|svg\+xml|x-icon|vnd\.microsoft\.icon)(?:;[^,]*)?,/i.test(icon))return true;
                        try{return ['http:','https:'].includes(new URL(icon).protocol)}catch(_){return false}
                    })();
                    if(!validURL){myNewTabWE.notify('请输入有效的 HTTP(S) 图片地址或图片 Data URL','图标地址无效');return}
                    button.disabled=true;
                    try{
                        const img=new Image();
                        img.src=icon;
                        await Promise.race([img.decode(),new Promise((_,reject)=>setTimeout(()=>reject(Error('图片加载超时')),8000))]);
                        if(!img.naturalWidth)throw Error('无法解码图片');
                    }catch(e){myNewTabWE.notify('','图标无法加载');return}
                    finally{button.disabled=false}
                }
				myNewTabWE.editing=false;
                site.title = $id('edit-title').value;
				site.url = $id('edit-url').value;
				site.icon = icon;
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
/**************************************************
*   Astral New Tab - inline homepage CSS editor
**************************************************/
const $customizeId=id=>document.getElementById(id);
(async()=>{
 try{
  if(typeof AstralStore.initializeFromFile==='function')await AstralStore.initializeFromFile();
  else await AstralStore.ready;
 }catch(error){AstralStore.notify(error.message,'预设加载失败');return}
 const modal=$customizeId('customize-modal');
 const editor=$customizeId('index-css');
 const openButton=$customizeId('open-customize');
 const closeButton=$customizeId('customize-close');
 let defaultCSS='',defaultCSSReady=false;
 let opened=false;
 const adjust=()=>{editor.rows=Math.max(12,editor.value.split('\n').length)};
 const close=()=>{
  if(!opened)return;
  opened=false;
  modal.style.display='none';
  myNewTabWE.editing=false;
  openButton.focus();
 };
 const open=()=>{
  if(myNewTabWE.editing)return;
  const saved=AstralStore.read().css;
  editor.value=saved.index||'';
  setPreview(false);
  adjust();
  opened=true;
  myNewTabWE.editing=true;
  modal.style.display='flex';
  closeButton.focus();
 };
 openButton.addEventListener('click',open);
 closeButton.addEventListener('click',close);
 modal.addEventListener('click',event=>{if(event.target===modal)close()});
 modal.addEventListener('keydown',event=>{
  if(event.key==='Escape'){event.preventDefault();close()}
 });
 const preview=$customizeId('index-css-preview');
 const browse=$customizeId('index-browse');
 const setPreview=show=>{
  preview.hidden=!show;
  editor.hidden=show;
  browse.textContent=show?'返回编辑':'浏览';
  if(show){preview.textContent=defaultCSSReady?defaultCSS:'默认样式尚未加载';preview.focus()}
  else editor.focus();
 };
 browse.addEventListener('click',()=>setPreview(preview.hidden));
 $customizeId('index-default').addEventListener('click',()=>{
  if(!defaultCSSReady){AstralStore.notify('', '无法读取默认样式');return}
  if(!editor.value||confirm('是否加载默认 CSS？')){editor.value=defaultCSS;adjust()}
 });
 $customizeId('index-save').addEventListener('click',async()=>{
  try{
   AstralStore.write({css:{index:editor.value}});
   if(typeof AstralStore.flush==='function')await AstralStore.flush();
   AstralStore.notify('', '主页样式已保存');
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

 try{
  const response=await fetch('../css/index.css?v=82edb5974511a0e3',{cache:'no-store'});
  if(!response.ok)throw Error('无法读取默认样式');
  defaultCSS=await response.text();
  defaultCSSReady=true;
 }catch(error){AstralStore.notify(error.message,'默认样式加载失败')}
})();

/* options-sync-ui.js */
/**************************************************
*   by rongpengli
*   https://github.com/rongpengli/
**************************************************/

(async()=>{
 await AstralStore.ready;
 const el=id=>document.getElementById(id);
 const state=async()=> (await chrome.storage.local.get('__astralSync')).__astralSync||{enabled:true,status:'pending'};
 let busy=false,desired=null,renderSerial=0,actionSerial=0;
 const descriptions={'preset-choice':'首次同步期间本机配置已修改。请选择本机上传或云端恢复。',off:'已关闭','waiting-cloud':'等待云端配置（本机默认配置已可用）',pending:'待同步',syncing:'同步中…',synced:'已同步',error:'同步失败',conflict:'配置冲突'};
 async function render(){
  const serial=++renderSerial,s=await state();if(serial!==renderSerial)return;
  const enabled=desired===null?!!s.enabled&&!s.userDisabled&&!s.importBlocked:desired;
  el('astral-sync-mode').value=enabled?'on':'off';
  el('astral-sync-tools').hidden=!(s.enabled&&!s.userDisabled&&!s.importBlocked&&desired!==false);
  for(const id of ['astral-sync-push','astral-sync-pull'])el(id).disabled=busy;
  el('astral-sync-mode').disabled=false;
  el('astral-sync-retry').disabled=busy||!enabled;
  el('astral-sync-status').textContent=busy?'处理中…':descriptions[s.status]||s.status||'已关闭';
  el('astral-sync-time').textContent=s.lastSuccess?'上次同步：'+new Date(s.lastSuccess).toLocaleString():'';
  el('astral-sync-retry-info').textContent=s.status==='error'&&s.nextRetry?'预计重试：'+new Date(s.nextRetry).toLocaleString():'';
  const detail=[s.error,s.conflicts?.length?'冲突字段：'+s.conflicts.join('、'):''].filter(Boolean).join('；');
  el('astral-sync-detail').textContent=detail;el('astral-sync-detail').hidden=!detail;
 }
 async function action(action,enabled=null,successMessage=null){
  if(busy&&action!=='disable')return;
  const serial=++actionSerial;busy=true;desired=enabled;
  try{await render();if(action!=='disable'){await AstralStore.ready;await AstralStore.flush()}const result=await chrome.runtime.sendMessage({type:'ASTRAL_SYNC_COMMAND',action});if(!result?.ok)throw Error(result?.error||'同步失败');if(successMessage&&serial===actionSerial)AstralStore.notify(successMessage,'同步已关闭')}
  catch(error){if(serial===actionSerial)AstralStore.notify(error.message||String(error),'同步失败')}
  finally{if(serial===actionSerial){busy=false;desired=null;await render()}}
 }
 el('astral-sync-mode').addEventListener('change',async()=>{
  if(el('astral-sync-mode').value==='on'){action('enable',true);return}
  const s=await state(),failure=(await chrome.storage.local.get('__astralImportFailure')).__astralImportFailure;
  const cloudPending=!!s.importUploadPending||failure?.kind==='cloud';
  if(cloudPending||failure){
   const prompt=cloudPending?'云同步尚未完成。关闭后将停止自动重试，是否继续？':'配置导入曾失败，确定关闭同步？';
   if(!confirm(prompt)){await render();return}
  }
  action('disable',false,cloudPending?'本机配置已保留，已停止同步重试':failure?'请检查配置后重新导入':null);
 });
 el('astral-sync-retry').addEventListener('click',()=>action('run'));
    el('astral-sync-push').addEventListener('click', () => { if (confirm('将用本机配置覆盖云端。请确认本机数据完整。是否继续？')) action('upload') });
    el('astral-sync-pull').addEventListener('click', () => { if (confirm('云端恢复将覆盖本机配置。建议恢复前备份本机数据。是否继续？')) action('download') });
 chrome.storage.onChanged.addListener((changes,area)=>{if(area==='local'&&'__astralSync' in changes)render().catch(()=>{})});
 await render();
})();

/* extension-options.js */
/**************************************************
*   by rongpengli
*   https://github.com/rongpengli/
**************************************************/
(async()=>{
 await AstralStore.ready;
 const el=id=>document.getElementById(id);
 const fields={'ext-auto-change':'autoChange','ext-auto-download':'autoDownload','ext-download-dir':'downloadDir','ext-user-image-src':'userImageSrc'};

 function directoryTone(){
  const dir=el('ext-download-dir');
  dir.dataset.defaultDirectory=dir.value==='bingImg'&&!el('ext-auto-download').checked&&dir.dataset.directoryDirty!=='1'?'true':'false';
 }
 function render(force=false){
  const config=AstralStore.read().config,extras=config.extensionFeatures;
  el('wallpaper-mode').value=extras.userImage?'custom':'bing';
  el('custom-controls').hidden=!extras.userImage;
  el('bing-controls').hidden=extras.userImage;
  for(const id of ['wallpaper-resolution','ext-auto-download','ext-download-dir'])el(id).disabled=!extras.autoChange;
  const limit=extras.autoChange?8:config.bingCacheLimit||config.bingMaxHistory;
  for(const option of el('bing-max-history').options)option.disabled=option.hidden=Number(option.value)>limit;
  if(force)el('ext-download-dir').dataset.directoryDirty='0';
  for(const [id,key] of Object.entries(fields)){
   const field=el(id);if(id==='ext-download-dir'&&field.dataset.directoryDirty==='1')continue;
   field[field.type==='checkbox'?'checked':'value']=extras[key];
  }
  directoryTone();
 }
 async function saveField(id,key){
  const field=el(id),data=AstralStore.read(),patch={[key]:field.type==='checkbox'?field.checked:field.value.trim()};
  if(key==='downloadDir'){
   patch.autoDownload=true;field.dataset.directoryDirty='0';el('ext-auto-download').checked=true;
  }
  directoryTone();
  try{
   AstralStore.write({config:AstralCompat.features(data.config,patch)});await AstralStore.flush();
   myNewTabWE.config=AstralStore.read().config;render();
  }catch(error){AstralStore.notify(error.message,'保存失败');render(true)}
 }
 let sourceRevision=0;
 el('wallpaper-mode').addEventListener('change',async event=>{
  ++sourceRevision;
  const custom=event.target.value==='custom';
  try{
   const data=AstralStore.read();
   myNewTabWE.config=AstralStore.write({config:AstralCompat.switchWallpaperMode(data.config,custom)}).config;
   render();await AstralStore.flush();
  }catch(error){AstralStore.notify(error.message,'保存失败');render(true)}
 });
 el('ext-user-image-src').addEventListener('input',()=>++sourceRevision);
 el('reset-custom-wallpaper').onclick=async()=>{
  ++sourceRevision;
  el('wallpaper-file').value='';
  el('ext-user-image-src').value='';
  await saveField('ext-user-image-src','userImageSrc');
 };
 el('pick-wallpaper').onclick=()=>el('wallpaper-file').click();
 el('wallpaper-file').addEventListener('change',async event=>{
  const file=event.target.files[0];event.target.value='';if(!file)return;
  const revision=++sourceRevision;
  try{
   if(!['image/jpeg','image/png','image/webp','image/gif','image/avif'].includes(file.type)||file.size>16*1024*1024)throw Error('请选择 16 MB 以内的 JPG、PNG、WebP、GIF 或 AVIF 图片');
   const reader=new FileReader();
   const url=await new Promise((resolve,reject)=>{reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(Error('读取图片失败'));reader.readAsDataURL(file)});
   const img=new Image();img.src=url;await img.decode();
   if(revision!==sourceRevision||!AstralStore.read().config.userImage)return;
   el('ext-user-image-src').value=url;await saveField('ext-user-image-src','userImageSrc');
  }catch(error){AstralStore.notify(error.message,'壁纸上传失败')}
 });
 render();
 addEventListener('astral-history-changed',()=>render());
 addEventListener('astral-defaults-restored',()=>render(true));
 addEventListener('storage',()=>{render()});
 for(const [id,key] of Object.entries(fields))el(id).addEventListener('change',()=>saveField(id,key));
 el('ext-download-dir').addEventListener('input',()=>{el('ext-download-dir').dataset.directoryDirty='1';el('ext-auto-download').checked=true;directoryTone()});
 el('ext-download-dir').addEventListener('blur',()=>{if(el('ext-download-dir').dataset.directoryDirty==='1')return saveField('ext-download-dir','downloadDir')});
})();
