// V10 pose timestamps stay fixed. Only the early approach clock is retimed.
const ROUTES=Object.freeze({
 over:Object.freeze({approachRate:.86,slow:8510,gate:9280,release:10540,end:11416.666667}),
 under:Object.freeze({approachRate:.83,slow:13055,gate:13550,release:14042,end:14791.666667})
});
function normalizePolicy(v){
 if(v?.version!==2||!Number.isFinite(v.closedRate)||v.closedRate<.2||v.closedRate>.8||
 !Number.isInteger(v.openBeatMs)||v.openBeatMs<200||v.openBeatMs>1000)throw Error('Invalid gaze staging policy');
 return {version:2,closedRate:v.closedRate,openBeatMs:v.openBeatMs};
}
class GazeGate {
 constructor(route,policy,{from=0}={}){
  const c=this.clip=ROUTES[route];
  this.policy=policy;
  this.pose=Math.max(0,Math.min(from,c.gate));
  this.time=0;this.open=false;this.readyFor=0;this.revealedAt=null;
 }
 setEyes(isOpen,t){
  this.advance(t);
  if(this.open&&!isOpen)this.readyFor=0;
  this.open=Boolean(isOpen);
  return this.view();
 }
 advance(to){
  if(!Number.isFinite(to)||to<=this.time)return this.view();
  let dt=to-this.time;
  this.time=to;
  const cfg=this.clip;
  if(this.revealedAt===null){
   if(this.pose<cfg.slow){
    const untilSlow=(cfg.slow-this.pose)/cfg.approachRate;
    if(dt>=untilSlow){
     this.pose=cfg.slow;dt-=untilSlow;
    }else{
     this.pose+=dt*cfg.approachRate;dt=0;
    }
   }
   if(this.pose<cfg.gate){
    const rate=this.open?1:this.policy.closedRate;
    const used=Math.min(dt,(cfg.gate-this.pose)/rate);
    this.pose=Math.min(cfg.gate,this.pose+used*rate);
    if(cfg.gate-this.pose<1e-6)this.pose=cfg.gate;
    dt-=used;
   }
   if(this.pose===cfg.gate&&this.open){
    const used=Math.min(dt,this.policy.openBeatMs-this.readyFor);
    this.readyFor+=used;dt-=used;
    if(this.readyFor>=this.policy.openBeatMs){
     this.revealedAt=to-dt;
     this.pose=cfg.release;
    }
   }
  }
  if(this.revealedAt!==null)this.pose=Math.min(cfg.end,this.pose+dt);
  return this.view();
 }
 view(){
  return {pose:this.pose,open:this.open,waiting:this.revealedAt===null&&this.pose>=this.clip.gate,
   revealed:this.revealedAt!==null,revealedAt:this.revealedAt,finished:this.pose>=this.clip.end};
 }
}
if(typeof module!=='undefined')module.exports={ROUTES,normalizePolicy,GazeGate};
