const express = require('express');
const http = require('http');
const WebSocket = require('ws');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

const PAGE = `<!DOCTYPE html><html lang="ja"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Proximity VC Pro</title><style>
body{font-family:sans-serif;background:#0f1115;color:#fff;text-align:center;padding:16px;margin:0}
.box{max-width:400px;margin:16px auto;background:#1a1d24;padding:20px;border-radius:14px}
input,button,select{width:100%;box-sizing:border-box;padding:14px;font-size:16px;border-radius:10px;border:none;margin-top:10px}
input,select{background:#262b36;color:#fff}button{background:#00c853;color:#fff;font-weight:700}
button.mute{background:#ff3d00;margin-top:16px}button.copy{background:#2979ff;font-size:14px;padding:10px}
.st{font-size:12px;color:#9aa0a6;margin-top:8px;background:#13161c;padding:8px;border-radius:8px}
.card{background:#232832;padding:12px;margin-top:10px;border-radius:10px;text-align:left}
.bar{height:6px;background:#00c853;border-radius:3px;margin-top:6px;transition:width .1s}
code{display:block;background:#090b0e;padding:8px;border-radius:8px;font-size:12px;word-break:break-all;margin-top:6px;color:#00e676}
</style></head><body>
<div class="box" id="login"><h2>🎧 Proximity VC Pro</h2><div class="st" id="cs">接続中...</div>
<select id="ps" onchange="document.getElementById('nm').value=this.value" style="display:none"></select>
<input id="nm" placeholder="ゲーマータグ"><button onclick="start()">通話に参加</button>
<div style="margin-top:18px;text-align:left"><span style="font-size:12px;color:#9aa0a6">マイクラ接続コマンド:</span>
<code id="cmd"></code><button class="copy" onclick="cp()">コピー</button></div></div>
<div class="box" id="room" style="display:none"><h3><span id="me" style="color:#00e676"></span></h3>
<div class="st" id="cfg">基本距離: 25m / 全体無線: OFF</div><div id="list"></div>
<button class="mute" id="mb" onclick="tm()">マイク: ON</button></div>
<script>
let GR=25,GM=0,ws,id,me,st,mt=0;const peers={},ctx=new(window.AudioContext||window.webkitAudioContext)();
const u=(location.protocol==='https:'?'wss:':'ws:')+'//'+location.host;
document.getElementById('cmd').innerText='/wsserver '+u;
function cp(){navigator.clipboard.writeText(document.getElementById('cmd').innerText);alert('コピー完了');}
function conn(){
  ws=new WebSocket(u);
  ws.onopen=()=>{document.getElementById('cs').innerText='✅ サーバー接続完了';document.getElementById('cs').style.color='#00e676';if(me)ws.send(JSON.stringify({t:'j',n:me}));};
  ws.onmessage=async(e)=>{
    const m=JSON.parse(e.data);
    if(m.t==='w'){id=m.id;GR=m.gr||25;GM=m.gm||0;uc();}
    if(m.t==='p')m.p.forEach(x=>{if(x.id!==id&&!peers[x.id])mk(x.id,x.n,1);});
    if(m.t==='s')sig(m);
    if(m.t==='d'){GR=m.gr;GM=m.gm;uc();ud(m.p);if(me)uv(m.p);}
  };
  ws.onclose=()=>setTimeout(conn,2000);
}
conn();setInterval(()=>{if(ws&&ws.readyState===1)ws.send('{"t":"p"}');},15000);
function uc(){document.getElementById('cfg').innerText='基本距離: '+GR+'m / 全体無線: '+(GM?'ON':'OFF');}
function ud(p){
  const s=document.getElementById('ps');if(!p.length)return;s.style.display='block';const c=s.value;
  s.innerHTML='<option value="">-- プレイヤー選択 --</option>'+p.map(x=>'<option value="'+x.n+'">'+x.n+'</option>').join('');s.value=c;
}
async function start(){
  me=document.getElementById('nm').value.trim();if(!me)return alert('名前を入力');
  await ctx.resume();st=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}});
  document.getElementById('login').style.display='none';document.getElementById('room').style.display='block';document.getElementById('me').innerText=me;
  if(ws.readyState===1)ws.send(JSON.stringify({t:'j',n:me}));
}
function tm(){mt=!mt;st.getAudioTracks()[0].enabled=!mt;const b=document.getElementById('mb');b.innerText=mt?'マイク: ミュート':'マイク: ON';b.style.background=mt?'#616161':'#ff3d00';}
async function mk(tid,tn,init){
  const pc=new RTCPeerConnection({iceServers:[{urls:'stun:google.com'},{urls:'stun:google.com'}]});
  st.getTracks().forEach(t=>pc.addTrack(t,st));
  const g=ctx.createGain(),pan=ctx.createStereoPanner(),flt=ctx.createBiquadFilter();
  g.gain.value=0;flt.type='allpass';flt.frequency.value=1000;
  g.connect(flt);flt.connect(pan);pan.connect(ctx.destination);
  peers[tid]={pc,g,pan,flt,n:tn};
  pc.ontrack=(e)=>{ctx.createMediaStreamSource(e.streams[0]).connect(g);const a=new Audio();a.srcObject=e.streams[0];a.muted=true;a.play().catch(()=>{});};
  pc.onicecandidate=(e)=>{if(e.candidate)ws.send(JSON.stringify({t:'s',to:tid,s:{c:e.candidate}}));};
  if(init){const o=await pc.createOffer();await pc.setLocalDescription(o);ws.send(JSON.stringify({t:'s',to:tid,s:{d:pc.localDescription}}));}
}
async function sig(m){
  if(!peers[m.f])await mk(m.f,m.fn,0);const pc=peers[m.f].pc;
  if(m.s.d){await pc.setRemoteDescription(new RTCSessionDescription(m.s.d));if(m.s.d.type==='offer'){const a=await pc.createAnswer();await pc.setLocalDescription(a);ws.send(JSON.stringify({t:'s',to:m.f,s:{d:pc.localDescription}}));}}
  else if(m.s.c)await pc.addIceCandidate(new RTCIceCandidate(m.s.c));
}
function uv(pos){
  const a=pos.find(x=>x.n===me),el=document.getElementById('list');el.innerHTML='';
  Object.values(peers).forEach(p=>{
    const b=pos.find(x=>x.n===p.n);let v=0,pn=0,tp='allpass',fq=1000,lb='待機中';
    if(a&&b){
      if(a.d!==b.d){v=0;lb=b.d?'👻 観戦中 (聞こえません)':'生存中 (聞こえません)';}
      else if(GM||(a.ch>0&&a.ch===b.ch)){v=1;tp='bandpass';fq=1200;lb=GM?'📻 全体無線':'📻 無線 '+b.ch+'ch';}
      else if(a.dim===b.dim){
        const dx=b.x-a.x,dy=b.y-a.y,dz=b.z-a.z,d=Math.hypot(dx,dy,dz),rng=Math.max(a.r,b.r);
        v=Math.max(0,1-d/rng);
        const ang=Math.atan2(-dx,dz)-(a.yaw*Math.PI/180);
        pn=Math.max(-1,Math.min(1,Math.sin(ang)));
        if(a.w||b.w){tp='lowpass';fq=500;v*=0.7;}
        lb=Math.round(d)+'m ('+Math.round(v*100)+'%)';
      }
    }
    p.g.gain.setTargetAtTime(v,ctx.currentTime,.08);
    p.pan.pan.setTargetAtTime(pn,ctx.currentTime,.08);
    p.flt.type=tp;p.flt.frequency.setTargetAtTime(fq,ctx.currentTime,.08);
    el.innerHTML+='<div class="card"><div style="display:flex;justify-content:space-between"><strong>'+p.n+'</strong><span>'+lb+'</span></div><div class="bar" style="width:'+(v*100)+'%"></div></div>';
  });
}
</script></body></html>`;

app.get('/',(_,r)=>r.type('html').send(PAGE));
app.get('/health',(_,r)=>r.send('OK'));

let mc=null,state={gr:25,gm:0,p:[]};const cl=new Map();

wss.on('connection',(ws)=>{
  const id=Math.random().toString(36).slice(2,9);cl.set(ws,{id,n:null});
  ws.send(JSON.stringify({header:{requestId:'00000000-0000-0000-0000-000000000001',messagePurpose:'subscribe',version:1,messageType:'commandRequest'},body:{eventName:'PlayerMessage'}}));
  ws.on('message',(raw)=>{
    try{
      const m=JSON.parse(raw);if(m.t==='p')return;
      const txt=m.body?.message||'';
      if(txt.includes('VC_DATA:')){
        mc=ws;const j=JSON.parse(txt.split('VC_DATA:')[1]);state=j;
        bc({t:'d',...state});return;
      }
      if(m.t==='j'){cl.set(ws,{id,n:m.n});ws.send(JSON.stringify({t:'w',id,gr:state.gr,gm:state.gm}));bc({t:'p',p:gp()});}
      else if(m.t==='s'){for(const[w,i]of cl)if(i.id===m.to&&w.readyState===1)w.send(JSON.stringify({t:'s',f:id,fn:cl.get(ws).n,s:m.s}));}
    }catch(e){}
  });
  ws.on('close',()=>{cl.delete(ws);bc({t:'p',p:gp()});});
});
setInterval(()=>{if(mc&&mc.readyState===1)mc.ping();},15000);
function gp(){return Array.from(cl.values()).filter(x=>x.n);}
function bc(d){const s=JSON.stringify(d);for(const c of wss.clients)if(c.readyState===1)c.send(s);}
server.listen(process.env.PORT||3000);
