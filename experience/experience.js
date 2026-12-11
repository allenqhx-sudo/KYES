'use strict';
const $=id=>document.getElementById(id), h=document.documentElement, film=$('opening'), score=$('score'),breath=$('wake-breath');
const copy={
 en:{teaser:'How will she come home that day?',region:'UTC+08, YUNNAN CHN',thud:'THUD',menu:'Menu',close:'Close',pause:'Pause',resume:'Resume',restart:'Restart',over:'On the bed',under:'Under the bed',line1:'"She\'ll come back for you in seven days."',line2:"That's what the master told me.",line3:'I should hide',today:'Today is the day.',find:'I should find somewhere to hide.',question:'Is she here?',hint:'Hold Space to open your eyes.',touch:'Press and hold to open your eyes.',failed:'The scene couldn’t load. Restart from the menu to try again.'},
 zh:{teaser:'那天，她会怎么回来呢？',region:'UTC+08，中国云南',thud:'咚',menu:'菜单',close:'关闭',pause:'暂停',resume:'继续',restart:'重新开始',over:'躲在床上',under:'躲在床下',line1:'"七天之后她会回来找你的。"',line2:'那个大师是这样告诉我的。',line3:'我应该躲起来',today:'就是今天了',find:'我应该找个地方躲起来。',question:'她来了吗？',hint:'按住空格睁眼',touch:'按住画面睁眼',failed:'场景没有加载成功。可以从菜单重新开始。'}
};
// Align the shared ground impact with the original film's low-frequency onset.
const FILM_IMPACT_SECONDS=3.80;
const GHOST_ENTRANCE_DELAY_MS=1100;
const PRE_REVEAL_DWELL_MS=160;
// Original post-black timing and distance filters, with per-beat output trims.
const APPROACH_BEATS=[[2000,.22,3.5],[2860,.42,4],[4230,.70,4]];
let filmImpactPlayed=false;
let lang='en', phase='loading', phaseMs=0, menuOpen=false, paused=false, filmStarting=false, filmNeedsGest=false, alreadyGestured=false;
let pack=null, packPromise=null, assets=new Map(), route='under', token=0, roomNow=null, roomReady=false;
let warningMs=0, typeSpec=null, typeIndex=0, charMs=0;
let lastRoomDraw=-Infinity,inlineHideCount=0,nextLine=null,wakeEyes=false,wakeSound=false, playedNotes=new Set(), trial=null, heldBy=null, eyeAt=0, drawnPose=-1, lastDrawAt=-Infinity, lastStatePose=0, latchedPrompt=false, lastFrame=performance.now();
const sizeMotion=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const onTouch=window.matchMedia('(pointer: coarse)').matches;
const audio=new SoundDesign();
const show=(el,value)=>$(el).hidden=!value;
const eyes=(open,motion='')=>{h.dataset.lidmotion=motion;h.dataset.eyes=open?'open':'shut';};
const word=(id,s)=>{$(id).querySelectorAll('.roll span').forEach(x=>x.textContent=s);$(id).setAttribute('aria-label',s);};
function applyLanguage(to){
 lang=to;h.lang=lang==='zh'?'zh-Hans':'en';const d=copy[lang];
 for(const id of ['teaser','region','thud'])$(id).textContent=d[id];
 $('begin').firstElementChild.textContent=d.thud;
 $('begin').setAttribute('aria-label',lang==='zh'?'播放开场动画和声音':'Play the opening with sound');
 for(const id of ['over','under','restart'])word(id,d[id]);
 word('menu',d[menuOpen?'close':'menu']);
 word('pause',d[paused?'resume':'pause']);
 $('en').setAttribute('aria-pressed',String(lang==='en'));
 $('zh').setAttribute('aria-pressed',String(lang==='zh'));
 $('prompt').textContent=d[onTouch?'touch':'hint'];$('peek-area').setAttribute('aria-label',d[onTouch?'touch':'hint']);
 $('error').textContent=d.failed;
 $('next-line').setAttribute('aria-label',lang==='zh'?'下一句':'Next line');
 if(typeSpec){
  const chars=Array.from(d[typeSpec.key]);const priorTotal=typeSpec.length;
  typeIndex=typeIndex>=priorTotal?chars.length+typeIndex-priorTotal:Math.min(chars.length,Math.round(typeIndex*chars.length/Math.max(1,priorTotal)));
  typeSpec.chars=chars;typeSpec.length=chars.length;paintType();
 } else if(phase==='question'||phase==='closing')$('words').textContent=d.question;
 else if(phase==='choices')$('words').textContent=d.find;
}
function setPhase(next){
 phase=next;phaseMs=0;h.dataset.phase=next;
}
function gateInput(state,kind,stamp){
 if(!trial||paused||menuOpen||phase!=='game')return;
 if(state?heldBy!==null:heldBy!==kind)return;
 const lead=state?0:Math.max(0,performance.now()-(Number.isFinite(stamp)?stamp:performance.now()));
 heldBy=state?kind:null;
 trial.setEyes(state,Math.max(trial.time,eyeAt-Math.min(lead,38)));
 if(!state)eyes(false);
 if(state&&latchedPrompt) show('prompt',false);
}
function clearInput(){
 if(trial)trial.setEyes(false,eyeAt);
 heldBy=null;
 if(phase==='game')eyes(false);
}
function toggleMenu(want){
 menuOpen=want;h.dataset.menu=String(want);
 $('menu').dataset.open=String(want);
 $('menu').setAttribute('aria-expanded',String(want));
 $('menu-items').inert=!want;
 word('menu',copy[lang][want?'close':'menu']);
 if(want)clearInput();
}
function pauseOrResume(){
 paused=!paused;h.dataset.paused=String(paused);
 $('pause').dataset.active=String(paused);
 word('pause',copy[lang][paused?'resume':'pause']);
 if(paused){clearInput();film.pause();audio.setPaused(true);}
 else{audio.setPaused(false);if(phase==='film'&&!film.ended)playFilm();}
 toggleMenu(false);$('menu').focus({preventScroll:true});
}
function filmSeekStart(){
 filmImpactPlayed=false;delete h.dataset.filmImpact;delete h.dataset.filmImpactAt;
 try{film.currentTime=0;}catch{}
}
async function playFilm(){
 if(paused||(!['film','film-wait'].includes(phase)))return;
 const generation=run;
 if(filmStarting)return;
 filmStarting=true;
 try{
  film.muted=!alreadyGestured;
  try{await film.play();}
  catch(e){
   if(e.name==='AbortError'||generation!==run||paused)return;
   film.muted=true;
   try{await film.play();}catch(err){
    if(err.name==='AbortError'||generation!==run||paused)return;
    filmNeedsGest=true;h.dataset.phase='film-wait';$('thud').focus({preventScroll:true});
    return;
   }
  }
  if(generation!==run||paused){film.pause();return;}
  h.dataset.phase='film';filmNeedsGest=false;
 }finally{filmStarting=false;}
}
function updateTime(secs){
 const n=Math.min(12*6000,11*6000+50*100+80+Math.floor(Math.max(secs,0)*100));
 const s=[Math.floor(n/6000),Math.floor(n/100)%60,n%100].map(x=>String(x).padStart(2,'0')).join(':');
 if(s!==$('timecode').textContent)$('timecode').textContent=s;
}
function unlock(){
 alreadyGestured=true;audio.unlock();
 if(film.muted)film.muted=false;
 if(filmNeedsGest)playFilm();
}
const DOTS=[225,350,535,770,1050];
const PANIC_WORD=' HIDE!';
const PANIC_CADENCE=[74,56,39,26,15];
const TAPS=[-9,17,-16,4,-2,22,-12,8,13,-4,2,-18,34,-14,4];
function type(key,pace,linger=0,panic=false){
 const chars=Array.from(copy[lang][key]);
 typeSpec={key,chars,length:chars.length,pace,linger,panic};
 typeIndex=0;charMs=0;inlineHideCount=0;h.dataset.type='true';paintType();
}
function tailLength(spec){return spec.panic?DOTS.length+PANIC_WORD.length*5:0;}
function delayAt(spec,i){
 const {chars,length,pace,panic,key}=spec;
 if(panic&&i>=length){
  const k=i-length;
  if(k<DOTS.length)return DOTS[k];
  const step=k-DOTS.length,word=Math.floor(step/PANIC_WORD.length),letter=step%PANIC_WORD.length;
  return PANIC_CADENCE[word]+(letter===0?[220,80,47,25,12][word]:letter===5?4:0);
 }
 const prior=chars[i-1]??'',c=chars[i];
 if(/[，,]/.test(prior))return pace+174;
 if(key==='line3'&&i===Math.floor(length*.54))return pace+161;
 if(key==='line2'&&i===Math.floor(length*.42))return pace+127;
 if(c===' ')return pace+36;
 if(/[。.!?？！]/.test(c))return pace+57;
 return Math.max(27,pace+TAPS[i%TAPS.length]);
}
function paintType(){
 if(!typeSpec)return;
 const {chars,length,panic}=typeSpec;
 const tail=panic?'.'.repeat(DOTS.length)+PANIC_WORD.repeat(5):'';
 const drawnTail=Math.max(0,typeIndex-length);
 $('words').textContent=chars.slice(0,typeIndex).join('')+tail.slice(0,drawnTail);
 inlineHideCount=panic?Math.max(0,Math.floor((drawnTail-DOTS.length)/PANIC_WORD.length)):0;
 h.dataset.inlineHides=String(inlineHideCount);
}
function typeTick(dt){
 if(!typeSpec)return true;
 const spec=typeSpec;charMs+=dt;
 const end=spec.length+tailLength(spec);
 while(typeIndex<end){
  const next=delayAt(spec,typeIndex);
  if(charMs<next)break;
  charMs-=next;typeIndex++;paintType();
 }
 return typeIndex===end&&charMs>=spec.linger;
}
function untype(text=''){
 typeSpec=null;$('words').textContent=text;h.dataset.type='false';
}
function awaitLine(next){
 if(nextLine)return;
 nextLine=next;h.dataset.awaitLine='true';show('next-line',true);
}
function clearAwait(){
 nextLine=null;h.dataset.awaitLine='false';show('next-line',false);
}
function advanceLine(){
 if(!nextLine||paused||menuOpen)return;
 const next=nextLine;clearAwait();next();
}
function fillHide(){
 const box=$('hidestorm'),s=getComputedStyle(box),sz=parseFloat(s.fontSize);
 const ctx=document.createElement('canvas').getContext('2d');
 if(ctx)ctx.font='400 '+sz+'px '+s.fontFamily;
 const word=(ctx?.measureText('HIDE!').width||sz*2.87),step=word+sz*.52;
 const rows=Math.ceil(innerHeight/(1.1*sz))+1, cols=Math.ceil(innerWidth/step)+2;
 const all=document.createDocumentFragment();
 box.style.setProperty('--tile',step.toFixed(2)+'px');
 for(let y=0;y<rows;y++){
  const row=document.createElement('div');row.className='flood-row';
  for(let x=0;x<cols;x++){
   const word=document.createElement('span');word.textContent='HIDE!';
   // One densely packed, uneven rush of words. No strobing or size changes.
   const n=(y*193+x*97+y*x*17)%123;
   word.style.setProperty('--d',(sizeMotion?0:(n%81))+'ms');
   if(!sizeMotion)word.style.setProperty('--y',((n%7)-3)*.033+'em');
   word.style.setProperty('--tone',(.80+(n%21)/100).toFixed(2));
   row.append(word);
  }
  all.append(row);
 }
 box.replaceChildren(all);
}
function showHide(){
 setPhase('hide');clearAwait();h.dataset.panic='true';toggleMenu(false);$('chrome').inert=true;show('hidestorm',true);
 fillHide();untype();
}
function wake(){
 setPhase('wake');h.dataset.room='true';wakeEyes=false;wakeSound=false;
 eyes(false);
 show('hidestorm',false);h.dataset.panic='false';$('chrome').inert=false;
 requestAnimationFrame(()=>requestAnimationFrame(()=>{
  if(phase!=='wake')return;
  eyes(true,'wake');wakeEyes=true;phaseMs=0;
 }));
}
function tryWake(){
 if(roomReady){roomNow.room('overview',0);wake();}
 else setPhase('wake-prep');
}
function startFilm(){
 if(phase!=='loading'||!filmReady||!loadOK)return;
 show('begin',false);audio.startScore();
 h.dataset.chrome='true';h.dataset.film='true';setPhase('film');updateTime(0);playFilm();
}
function postFilm(){
 if(phase!=='film')return;
 h.dataset.film='false';setPhase('outro');eyes(false);
}
function loadedStage(){
 if(packPromise)return packPromise;
 packPromise=new Promise((resolve,reject)=>{
  const xhr=new XMLHttpRequest();xhr.open('GET','./stage.pack.json',true);
  xhr.onprogress=e=>{$('progress').dataset.bytes=String(e.lengthComputable?Math.round(e.loaded/e.total*100):67);};
  xhr.onload=()=>{try{if(xhr.status>=400)throw Error('Stage file not available');pack=JSON.parse(xhr.responseText);resolve(pack);}catch(e){reject(e);}};
  xhr.onerror=()=>reject(Error('Network unavailable'));xhr.send();
 }).catch(e=>{packPromise=null;throw e;});
 return packPromise;
}
function roomAsset(which, key){
 const id=pack.routes[which].paths[key.replace(/^\.\//,'')];
 if(id==null)throw Error('Missing bundled asset: '+key);
 if(!assets.has(id)){
  const part=pack.assets[id],str=atob(part.b64),data=new Uint8Array(str.length);
  for(let i=0;i<data.length;i++)data[i]=str.charCodeAt(i);
  assets.set(id,URL.createObjectURL(new Blob([data],{type:part.type})));
 }
 return assets.get(id);
}
window.stageAsset=(t,p)=>{if(t!==token)throw Error('Stage changed');return roomAsset(route,p);};
window.stageReady=t=>{
 if(t!==token)return;
 roomNow=$('room').contentWindow.rehearsal;roomReady=true;
 const p=['choices','travel-prep','travel'].includes(phase)?1:0;
 roomNow.room('overview',p);
 if(phase==='wake-prep')tryWake();
 if(phase==='travel-prep')setPhase('travel');
};
function fail(e){
 console.error(e);h.dataset.chrome='true';setPhase('error');
 show('error',true);$('error').textContent=copy[lang].failed;
}
window.stageError=(t,e)=>{if(t===token&&!roomReady)fail(e);};
const script=s=>s.replace(/<\/script/gi,'<\\/script');
async function loadRoom(which){
 if(!pack)await loadedStage();
 if(which===route&&roomReady)return;
 roomNow?.release?.();roomNow=null;roomReady=false;
 route=which;const t=++token, r=pack.routes[which], end='</scr'+'ipt>';
 const init=`window.assetURL=p=>parent.stageAsset(${t},p);
 const oldFetch=window.fetch.bind(window);
 window.fetch=(p,o)=>oldFetch(typeof p==='string'&&p.startsWith('./build/')?assetURL(p):p,o);
 addEventListener('error',e=>parent.stageError(${t},e.message));
 addEventListener('unhandledrejection',e=>parent.stageError(${t},String(e.reason)));`;
 $('room').srcdoc=`<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:#000;overflow:hidden;width:100%;height:100%}canvas{width:100%;height:100%;display:block}</style>
 <canvas id="stage"></canvas><div hidden><button id="play"></button><input id="scrub"><output id="time"></output><span id="status"></span></div>
 <script>${script(init+r.classic)}${end}<script type="module">${script(r.room)}\nparent.stageReady(${t});${end}`;
}
function choose(which){
 if(phase!=='choices'||menuOpen||paused)return;
 show('choices',false);untype();$('peek-area').blur();
 setPhase('travel-prep');
 if(route===which&&roomReady)setPhase('travel');
 else loadRoom(which).catch(fail);
}
function beginGame(){
 const policy=normalizePolicy(pack.policy);
 // Hold the last pose a fraction longer; the turn and strike run at full speed.
 trial=new GazeGate(route,{...policy,openBeatMs:policy.openBeatMs+PRE_REVEAL_DWELL_MS});
 setPhase('game');h.dataset.ghostEntry='waiting';delete h.dataset.ghostEntryAt;eyeAt=0;lastStatePose=0;drawnPose=-1;lastDrawAt=-Infinity;heldBy=null;playedNotes.clear();
 eyes(false);latchedPrompt=true;show('peek-area',true);show('prompt',true);
}
const nearCue={over:[[460,'tap',.19],[2930,'tap',.28],[6260,'rattle',.31],[8830,'tap',.33],[9230,'tap',.46]],under:[[380,'tap',.26],[2130,'tap',.32],[4570,'tap',.43],[6590,'tap',.5],[9980,'tap',.39],[10830,'tap',.37],[12570,'rattle',.39]]};
function gameTick(now){
 // Peeking works immediately, but the authored room/actor timeline waits.
 // The last travel frame is the same camera looking at an empty room.
 eyeAt=Math.max(0,phaseMs-GHOST_ENTRANCE_DELAY_MS);
 const entered=phaseMs>=GHOST_ENTRANCE_DELAY_MS;
 if(entered&&h.dataset.ghostEntry!=='started'){
  h.dataset.ghostEntry='started';h.dataset.ghostEntryAt=String(Math.round(phaseMs));
 }
 const state=trial.advance(eyeAt);
 if(entered&&(state.open||state.waiting)&&state.pose!==drawnPose&&now-lastDrawAt>=26){
  roomNow.render(state.pose);drawnPose=state.pose;lastDrawAt=now;
 }
 eyes(state.open&&!state.finished);
 for(const [t,n,g] of nearCue[route]){
  if(state.pose>=t&&lastStatePose<t&&!playedNotes.has(t)){playedNotes.add(t);audio.cue(n,g);}
 }
 h.dataset.waiting=String(state.waiting);
 h.dataset.revealed=String(state.revealed);
 const strike=roomNow.poses.contact;
 if(state.revealed&&state.pose>=strike&&!playedNotes.has('strike')){
  playedNotes.add('strike');audio.cue('strike',.58);
 }
 if(latchedPrompt&&(state.open||phaseMs>3100)){show('prompt',false);latchedPrompt=false;}
 lastStatePose=state.pose;
 if(state.finished){audio.endScore();eyes(false);setPhase('ending');show('prompt',false);show('peek-area',false);heldBy=null;trial=null;}
}
let run=0, filmReady=false, loadOK=false, recentLoadSet=0;
function restart(){
 ++run;film.pause();filmSeekStart();audio.reset();paused=false;
 h.dataset.paused='false';toggleMenu(false);setPhase('loading');
 h.dataset.film='false';h.dataset.room='false';h.dataset.chrome='false';
 eyes(false);clearAwait();inlineHideCount=0;h.dataset.inlineHides='0';h.dataset.panic='false';$('chrome').inert=false;show('begin',false);show('choices',false);show('peek-area',false);show('prompt',false);
 show('hidestorm',false);show('error',false);untype();trial=null;heldBy=null;warningMs=0;delete h.dataset.ghostEntry;delete h.dataset.ghostEntryAt;
 playedNotes.clear();recentLoadSet=0;filmNeedsGest=false;$('progress').textContent='0';updateTime(0);
 $('teaser').style.animation='none';requestAnimationFrame(()=>{$('teaser').style.animation='';});
 if(!pack){loadOK=false;loadedStage().then(()=>{loadOK=true;return loadRoom('under');}).catch(fail);}
 else{loadOK=true;loadRoom('under').catch(fail);}
}
breath.addEventListener('playing',()=>{breath.dataset.state='playing';breath.dataset.eyesAtStart=h.dataset.eyes;});
breath.addEventListener('ended',()=>breath.dataset.state='ended');
score.addEventListener('playing',()=>score.dataset.state='playing');
score.addEventListener('pause',()=>score.dataset.state='paused');
score.addEventListener('timeupdate',()=>score.dataset.position=score.currentTime.toFixed(1));
film.addEventListener('loadeddata',()=>filmReady=true);
film.addEventListener('canplay',()=>filmReady=true);
film.addEventListener('ended',postFilm);
film.addEventListener('error',()=>fail(film.error?.message||'Opening could not load.'));
if(film.readyState>=2)filmReady=true;
$('menu').onclick=()=>toggleMenu(!menuOpen);
$('menu-bg').onclick=()=>toggleMenu(false);
$('en').onclick=()=>applyLanguage('en');
$('zh').onclick=()=>applyLanguage('zh');
$('pause').onclick=pauseOrResume;
$('restart').onclick=restart;
$('over').onclick=()=>choose('over');$('under').onclick=()=>choose('under');
$('next-line').onclick=advanceLine;
$('begin').onclick=()=>{unlock();startFilm();};
$('thud').onclick=()=>{unlock();if(phase==='film'&&film.paused&&!paused)playFilm();};
document.addEventListener('pointerdown',unlock,{capture:true});
window.addEventListener('keydown',e=>{
 if(e.code==='Escape'&&h.dataset.chrome==='true'&&h.dataset.panic!=='true'){toggleMenu(!menuOpen);e.preventDefault();return;}
 if(e.code==='Space'&&nextLine&&!menuOpen&&!e.target.closest?.('#chrome,#menu-items')){e.preventDefault();if(!e.repeat)advanceLine();return;}
 if(e.code!=='Space'||phase!=='game'||menuOpen||e.target.closest?.('#chrome,#menu-items'))return;
 e.preventDefault();if(e.repeat)return;unlock();gateInput(true,'key',e.timeStamp);
});
window.addEventListener('keyup',e=>{if(e.code==='Space'&&heldBy==='key'){e.preventDefault();gateInput(false,'key',e.timeStamp);}});
$('peek-area').addEventListener('pointerdown',e=>{if(e.isPrimary){e.preventDefault();$('peek-area').setPointerCapture(e.pointerId);gateInput(true,'touch',e.timeStamp);}});
for(const event of ['pointerup','pointercancel','lostpointercapture'])$('peek-area').addEventListener(event,e=>gateInput(false,'touch',e.timeStamp));
window.addEventListener('blur',clearInput);
window.addEventListener('resize',()=>{if(phase==='hide')fillHide();});
document.addEventListener('visibilitychange',()=>{if(document.hidden&&['film','game'].includes(phase)&&!paused){pauseOrResume();toggleMenu(true);}});
function loop(now){
 const dt=Math.max(0,Math.min(now-lastFrame,280));lastFrame=now;
 requestAnimationFrame(loop);
 if(paused&&phase!=='loading')return;
 phaseMs+=dt;
 switch(phase){
 case 'loading':{
   const n=Math.min(loadOK&&filmReady?100:Math.min(91,Number($('progress').dataset.bytes||20)),Math.round(phaseMs/18));
   if(n!==recentLoadSet){recentLoadSet=n;$('progress').textContent=n;}
   if(n===100&&phaseMs>=1940){
    if(alreadyGestured)startFilm();else show('begin',true);
   }
   break;}
 case 'film':
   updateTime(film.currentTime);
   if(!filmImpactPlayed&&!film.paused&&film.currentTime>=FILM_IMPACT_SECONDS){
    filmImpactPlayed=true;h.dataset.filmImpact='thud';
    h.dataset.filmImpactAt=film.currentTime.toFixed(3);audio.cue('thud',.91,{duck:.12,fadeAttack:.023,opening:true});
   }
   if(film.ended)postFilm();
   break;
 case 'outro':
   if(phaseMs>=500){setPhase('warning');warningMs=0;type('line1',lang==='zh'?93:56);}
   break;
 case 'warning':
   if(!nextLine&&typeTick(dt)){
    if(warningMs===0)awaitLine(()=>{warningMs=1;type('line2',lang==='zh'?112:62);});
    else if(warningMs===1)awaitLine(()=>{warningMs=2;type('line3',lang==='zh'?122:75,42,true);});
    else showHide();
   }
   break;
 case 'hide':
   if(phaseMs>=760)tryWake();
   break;
 case 'wake':
   if(!wakeEyes)break;
   if(now-lastRoomDraw>=32&&phaseMs<1870){roomNow?.room('overview',Math.min(1,phaseMs/1800));lastRoomDraw=now;}
   if(!wakeSound&&phaseMs>=240){wakeSound=true;audio.cue('gasp',.73);}
   if(phaseMs>=3010){roomNow?.room('overview',1);setPhase('room-intro');warningMs=0;type('today',lang==='zh'?106:54);}
   break;
 case 'room-intro':
   if(!nextLine&&typeTick(dt)){
    if(warningMs===0)awaitLine(()=>{warningMs=1;type('find',lang==='zh'?100:54,480);});
    else{setPhase('choices');untype(copy[lang].find);show('choices',true);}
   }
   break;
 case 'travel':
   if(now-lastRoomDraw>=32){roomNow?.room('travel',Math.min(1,phaseMs/(sizeMotion?330:1950)));lastRoomDraw=now;}
   if(phaseMs>=(sizeMotion?330:1950)){roomNow?.room('travel',1);setPhase('question');untype(copy[lang].question);}
   break;
 case 'question':
   if(phaseMs>=1250){setPhase('closing');eyes(false,'close');}
   break;
 case 'closing':
   if(phaseMs>=1430){setPhase('approach');eyes(false);untype();playedNotes.clear();h.dataset.approachMix='';}
   break;
 case 'approach':{
   // Exactly 2s of black before the first hit; gaps increase (0.86, 1.37).
   for(const [t,g,db] of APPROACH_BEATS){
    if(phaseMs>=t&&!playedNotes.has(t)){playedNotes.add(t);audio.cue('thud',g,{approachDb:db});}
   }
   if(phaseMs>=5000)beginGame();break;}
 case 'game':gameTick(now);break;
 }
}
function SoundDesign(){
 const clips={},files={rattle:'ghost-rattle.mp3',scream:'ghost-scream.mp3'};
 let ctx=null, bus=null, openingHitBus=null, openingTrim=null, approachHitBus=null, approachTrim=null, noise=null, musicBus=null, asScore=null, playingScore=false, endFade=null, active=new Set();
 const bedLevel=.38;
 const preload=()=>Promise.all(Object.entries(files).map(async ([which,file])=>{
  const r=await fetch('./media/'+file);if(!r.ok)throw Error('Missing sound '+file);
  clips[which]=await ctx.decodeAudioData(await r.arrayBuffer());
 })).then(()=>h.dataset.effects='ready').catch(e=>{h.dataset.effects='partial';console.warn(e);});
 this.unlock=()=>{
  try{
   if(!ctx){
    const Audio=window.AudioContext||window.webkitAudioContext;if(!Audio)return;
    ctx=new Audio();bus=ctx.createGain();bus.gain.value=.55;
    const safety=ctx.createDynamicsCompressor();safety.threshold.value=-13;safety.knee.value=12;safety.ratio.value=4.5;
    bus.connect(safety).connect(ctx.destination);
    // Match the room’s ground-impact dynamics, but trim only the film accent.
    const openingSafety=ctx.createDynamicsCompressor();
    openingSafety.threshold.value=safety.threshold.value;
    openingSafety.knee.value=safety.knee.value;
    openingSafety.ratio.value=safety.ratio.value;
    openingHitBus=ctx.createGain();openingHitBus.gain.value=bus.gain.value;
    openingTrim=ctx.createGain();openingTrim.gain.value=10**(3/20);
    openingHitBus.connect(openingSafety).connect(openingTrim).connect(ctx.destination);
    const approachSafety=ctx.createDynamicsCompressor();
    approachSafety.threshold.value=safety.threshold.value;
    approachSafety.knee.value=safety.knee.value;
    approachSafety.ratio.value=safety.ratio.value;
    approachHitBus=ctx.createGain();approachHitBus.gain.value=bus.gain.value;
    approachTrim=ctx.createGain();
    approachHitBus.connect(approachSafety).connect(approachTrim).connect(ctx.destination);
    try{musicBus=ctx.createGain();musicBus.gain.value=bedLevel;asScore=ctx.createMediaElementSource(score);asScore.connect(musicBus).connect(safety);}catch(e){score.volume=bedLevel;console.warn(e);}
    noise=ctx.createBuffer(1,ctx.sampleRate*3,ctx.sampleRate);const samples=noise.getChannelData(0);for(let i=0;i<samples.length;i++)samples[i]=Math.random()*2-1;
    preload();
   }
   if(ctx.state==='suspended'&&!(paused))ctx.resume().catch(()=>{});
  }catch(e){console.warn(e);}
 };
 const bind=(node,end)=>{active.add(node);node.onended=()=>active.delete(node);node.start(end.start,end.offset||0);node.stop(end.stop);};
 const shape=(param,start,steps)=>{for(const [ds,v] of steps)param.linearRampToValueAtTime(v,start+ds);};
 function air(t,d,curve,volume,freq,f2,band='bandpass',q=.63,output=bus){
  const src=ctx.createBufferSource();src.buffer=noise;const filter=ctx.createBiquadFilter();filter.type=band;filter.Q.value=q;
  filter.frequency.setValueAtTime(freq,t);filter.frequency.exponentialRampToValueAtTime(f2,t+d);
  const g=ctx.createGain();g.gain.setValueAtTime(0,t);shape(g.gain,t,curve.map(([s,a])=>[s*d,a*volume]));
  src.connect(filter).connect(g).connect(output);bind(src,{start:t,stop:t+d,offset:Math.random()*.6});
 }
 function tone(t,d,vol,f1,f2,type='sine',a=.01,output=bus){
  const o=ctx.createOscillator();o.type=type;o.frequency.setValueAtTime(f1,t);o.frequency.exponentialRampToValueAtTime(f2,t+d);
  const g=ctx.createGain();g.gain.setValueAtTime(.0003,t);g.gain.linearRampToValueAtTime(vol,t+a);g.gain.exponentialRampToValueAtTime(.0003,t+d);
  o.connect(g).connect(output);bind(o,{start:t,stop:t+d});
 }
 function sample(which,t,level,pan=0,room=true){
  const buf=clips[which];if(!buf)return false;
  const p=ctx.createBufferSource(),g=ctx.createGain();p.buffer=buf;g.gain.value=level;
  p.connect(g);let last=g;
  if(room){
   const lp=ctx.createBiquadFilter();lp.type='lowpass';lp.frequency.value=route==='under'?2040:2820;g.connect(lp);last=lp;
  }
  if(pan&&ctx.createStereoPanner){const node=ctx.createStereoPanner();node.pan.value=pan;last.connect(node);last=node;}
  last.connect(bus);bind(p,{start:t,stop:t+buf.duration});return true;
 }
 this.cue=(n,v,options={})=>{
  if(n==='gasp'){breath.currentTime=0;breath.volume=Math.min(1,v*1.13);breath.play().catch(e=>{if(e.name!=='AbortError')console.warn(e);});}
  if(!ctx||ctx.state!=='running')return;const t=ctx.currentTime+.014;
  if(musicBus&&playingScore&&['gasp','thud','rattle','strike'].includes(n)){
   const g=musicBus.gain,duck=options.duck??(n==='strike'?.085:n==='gasp'?.15:n==='rattle'?.24:.29);
   g.cancelScheduledValues(t);g.setValueAtTime(Math.min(bedLevel,g.value),t);g.linearRampToValueAtTime(duck,t+(options.fadeAttack??.052));g.linearRampToValueAtTime(duck,t+(n==='gasp'?2.45:n==='strike'?.62:.42));g.linearRampToValueAtTime(bedLevel,t+(n==='gasp'?3.19:n==='strike'?1.05:.80));
  }
  if(n==='thud'||n==='tap'){
   let output=options.opening&&openingHitBus?openingHitBus:bus;
   if(Number.isFinite(options.approachDb)&&approachTrim){
    output=approachHitBus;
    approachTrim.gain.setValueAtTime(10**(options.approachDb/20),t);
    h.dataset.approachMix=(h.dataset.approachMix||'')+options.approachDb+',';
   }
   if(options.opening){
    h.dataset.filmImpact='thud-playing';
    h.dataset.filmImpactDb=String(Math.round(20*Math.log10(openingTrim?.gain.value??1)));
   }
   tone(t,n==='thud'?.58:.24,v*.75,77,31,'sine',.01,output);
   air(t,.28,[[.02,1],[.23,.56],[1,0]],v*.72,(n==='thud'?160+700*v:520),88,'lowpass',.63,output);
   air(t+.009,.19,[[.05,.8],[.16,.48],[1,0]],v*.18,690,154,'bandpass',.63,output);
  }else if(n==='rattle'){
   const ok=sample('rattle',t,Math.min(.94,v*2.4),route==='under'?.25:-.28);
   h.dataset.rattleEffect=ok?'recording':'miss';
  }else if(n==='strike'){
   const ok=sample('scream',t,1.18,0,false);
   h.dataset.strikeEffect=ok?'recording+impact':'impact';
   tone(t,.43,v*.84,88,33);
   air(t,.17,[[.046,1],[.29,.4],[1,0]],v*.44,540,124,'lowpass');
  }
 };
 this.startScore=()=>{
  if(playingScore)return;
  playingScore=true;
  if(!musicBus)score.volume=bedLevel;
  else{musicBus.gain.cancelScheduledValues(ctx.currentTime);musicBus.gain.setValueAtTime(bedLevel,ctx.currentTime);}
  score.play().catch(e=>{if(e.name!=='AbortError')console.warn(e);});
 };
 this.endScore=()=>{
  playingScore=false;
  if(musicBus){const t=ctx.currentTime;musicBus.gain.cancelScheduledValues(t);musicBus.gain.setValueAtTime(musicBus.gain.value,t);musicBus.gain.linearRampToValueAtTime(0,t+1.05);}
  endFade=setTimeout(()=>score.pause(),1100);
 };
 this.setPaused=value=>{
  if(value){score.pause();breath.pause();ctx?.suspend().catch(()=>{});}
  else{ctx?.resume().catch(()=>{});if(playingScore)score.play().catch(()=>{});if(phase==='wake'&&wakeSound&&!breath.ended&&breath.currentTime>0)breath.play().catch(()=>{});}
 };
 this.reset=()=>{
  clearTimeout(endFade);delete h.dataset.rattleEffect;delete h.dataset.strikeEffect;playingScore=false;score.pause();breath.pause();try{score.currentTime=0;breath.currentTime=0;}catch{}breath.dataset.state='idle';
  if(musicBus){musicBus.gain.cancelScheduledValues(ctx.currentTime);musicBus.gain.setValueAtTime(bedLevel,ctx.currentTime);}
  for(const n of active){try{n.stop();}catch{}}active.clear();if(alreadyGestured)ctx?.resume().catch(()=>{});
 };
}
applyLanguage('en');restart();requestAnimationFrame(loop);
