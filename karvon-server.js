// Karvon — Ipak yoʻli poygasi. Node 18+, tashqi kutubxonalar kerak emas.
// Ishga tushirish:  ADMIN_PASSWORD="parolingiz" node server.js
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const PORT=process.env.PORT||3000,FILE=process.env.DATA_FILE||path.join(__dirname,'data.json');
// Parol: Render'da ADMIN_PASSWORD muhit oʻzgaruvchisi berilsa, oʻsha ishlaydi; berilmasa — admin01
// Ustoz akkauntlari (parol -> akkaunt). Har birining OʻZ savollar bazasi va OʻZ poygalari bor.
// Standart: admin01 va admin02. Render'da parolni almashtirish: ADMIN_PASSWORD (admin01), ADMIN2_PASSWORD (admin02).
// Qoʻshimcha akkauntlar: EXTRA_ADMINS="nom1:parol1,nom2:parol2"
const ACCTS=[{id:'admin01',pw:process.env.ADMIN_PASSWORD||'admin01'},{id:'admin02',pw:process.env.ADMIN2_PASSWORD||'admin02'}];
(process.env.EXTRA_ADMINS||'').split(',').forEach(x=>{const i=x.indexOf(':');if(i>0){const id=x.slice(0,i).trim().replace(/[^\w.-]/g,'').slice(0,30),pw=x.slice(i+1).trim();if(id&&pw&&!ACCTS.some(a=>a.id===id))ACCTS.push({id,pw})}});
const OWNER=process.env.OWNER_ACCOUNT||'admin01'; // faqat shu akkaunt yangi akkaunt ochadi
let D={acc:{},tk:{},users:{}};
// Doimiy saqlash: UPSTASH_REDIS_REST_URL va UPSTASH_REDIS_REST_TOKEN berilsa — bazada, aks holda faylda (Renderda vaqtinchalik!)
const RURL=process.env.UPSTASH_REDIS_REST_URL,RTOK=process.env.UPSTASH_REDIS_REST_TOKEN,REMOTE=!!(RURL&&RTOK);
async function rcmd(c){
  const r=await fetch(RURL,{method:'POST',headers:{Authorization:'Bearer '+RTOK,'content-type':'application/json'},body:JSON.stringify(c)});
  const j=await r.json().catch(()=>({}));if(!r.ok||j.error)throw new Error(j.error||('HTTP '+r.status));return j.result;
}
function migrate(){
  if(D.sets){D.acc=D.acc||{};D.acc.admin01=D.acc.admin01||{sets:[]};if(!D.acc.admin01.sets.length)D.acc.admin01.sets=D.sets;delete D.sets}
  if(Array.isArray(D.tokens)){D.tk=D.tk||{};D.tokens.forEach(t=>{D.tk[t]='admin01'});delete D.tokens}
  D.acc=D.acc||{};D.tk=D.tk||{};D.users=D.users||{};Object.keys(D.users).forEach(id=>{if(!D.acc[id])D.acc[id]={sets:[]}});ACCTS.forEach(a=>{if(!D.acc[a.id])D.acc[a.id]={sets:[]}});
}
async function load(){
  if(REMOTE){const v=await rcmd(['GET','karvon:data']);if(v)Object.assign(D,JSON.parse(v))}
  else{try{Object.assign(D,JSON.parse(fs.readFileSync(FILE,'utf8')))}catch(e){}}
  migrate();
}
const write=()=>REMOTE?rcmd(['SET','karvon:data',JSON.stringify(D)]):new Promise((ok,no)=>fs.writeFile(FILE,JSON.stringify(D),e=>e?no(e):ok()));
let chain=Promise.resolve();
const save=()=>{const p=chain.then(write);chain=p.catch(()=>{});return p};
const M={};let fails=[];
let AVB=null;try{AVB=JSON.parse(fs.readFileSync(path.join(__dirname,'karvon-avatarlar.json'),'utf8')).map(b=>Buffer.from(b,'base64'))}catch(e){}
const sh=a=>{a=a.slice();for(let i=a.length-1;i>0;i--){const j=crypto.randomInt(i+1);[a[i],a[j]]=[a[j],a[i]]}return a};
const eq=(a,b)=>{const x=Buffer.from(String(a)),y=Buffer.from(String(b));return x.length===y.length&&crypto.timingSafeEqual(x,y)};
const who=t=>{const a=t&&D.tk[t];return a&&(ACCTS.some(x=>x.id===a)||D.users[a])?a:null};
function findAcc(login,pw){
  const l=str(login,30).toLowerCase();
  if(!l){const a=ACCTS.find(a=>eq(pw,a.pw));return a?a.id:null}
  const a=ACCTS.find(a=>a.id.toLowerCase()===l);if(a)return eq(pw,a.pw)?a.id:null;
  const u=D.users[l];if(!u)return null;
  const h=crypto.scryptSync(String(pw),Buffer.from(u.salt,'hex'),32);
  return crypto.timingSafeEqual(h,Buffer.from(u.hash,'hex'))?l:null;
}
const hashPw=pw=>{const salt=crypto.randomBytes(16);return{salt:salt.toString('hex'),hash:crypto.scryptSync(String(pw),salt,32).toString('hex')}};
const accList=()=>[...ACCTS.map(a=>({id:a.id,builtin:true})),...Object.keys(D.users).map(id=>({id,builtin:false,created:D.users[id].created}))]
  .map(x=>{const st=(D.acc[x.id]||{sets:[]}).sets;return{...x,owner:x.id===OWNER,sets:st.length,qs:st.reduce((n,q)=>n+q.qs.length,0)}});
const str=(v,n)=>String(v==null?'':v).trim().slice(0,n);
function cleanSets(a){
  if(!Array.isArray(a))throw 'Notoʻgʻri maʼlumot';
  return a.slice(0,100).map(s=>({id:str(s.id,40)||crypto.randomBytes(4).toString('hex'),name:str(s.name,100)||'Nomsiz mavzu',
    qs:(Array.isArray(s.qs)?s.qs:[]).slice(0,500).filter(q=>q&&Array.isArray(q.o)&&q.o.length===4&&q.a>=0&&q.a<4)
      .map(q=>({q:str(q.q,300),o:q.o.map(x=>str(x,200)),a:q.a|0})).filter(q=>q.q&&q.o.every(Boolean))}));
}
const board=m=>Object.entries(m.p).filter(([,p])=>p.n).map(([id,p])=>({id,n:p.n,v:p.v,st:p.st,tid:p.tid,s:p.s,g:p.g,pr:p.pr})).sort((a,b)=>b.s-a.s);
function view(m,pid,isA){
  const b=board(m),v={code:m.code,name:m.name,state:m.state,qi:m.qi,total:m.qs.length,lim:m.lim,count:b.length,
    top:b.slice(0,5).map(({n,v,st,tid,s,g,pr})=>({n,v,st,tid,s,g,pr}))};
  v.auto=!!m.auto;
  v.max=m.qs.reduce((a,q)=>a+(q.x2?2000:1000),0);
  if(m.state==='read'||m.state==='question'){const q=m.qs[m.qi];v.q=q.q;v.x2=!!q.x2;v.left=Math.max(0,m.end-Date.now());v.dur=m.state==='read'?m.rd:m.lim;
    if(m.state==='question'){v.o=q.o;v.ans=b.filter(x=>m.p[x.id].a[m.qi]).length}}
  if(m.state==='reveal'){const q=m.qs[m.qi];v.q=q.q;v.o=q.o;v.c=q.a;v.x2=!!q.x2;v.dur=m.rs;v.paused=!!m.paused;v.left=m.auto?(m.paused?m.pl:Math.max(0,m.end-Date.now())):null}
  if((m.state==='reveal'&&isA)||m.state==='final')v.all=b.map(x=>[x.n,x.v,x.s,x.g,x.pr,x.st,x.tid]);
  if(isA)v.names=b.map(x=>({n:x.n,v:x.v,t:x.tid,st:x.st}));
  if(!isA&&(m.state==='lobby'||m.state==='reveal'))v.crew=b.map(x=>({n:x.n,v:x.v,t:x.tid,st:x.st}));
  const p=m.p[pid];
  if(p){const r=b.findIndex(x=>x.id===pid),a=p.a[m.qi];v.me={n:p.n,v:p.v,st:p.st,s:p.s,g:p.g,rank:r+1,t:p.tid,pr:p.pr,c:a?a.c:null};
    if(m.state==='reveal'&&r>=0){const o=x=>x&&{n:x.n,v:x.v,s:x.s,g:x.g,st:x.st,t:m.p[x.id].tid,r:b.indexOf(x)+1};v.nb={ahead:o(b[r-1]),behind:o(b[r+1]),leader:r>1?o(b[0]):null}}
  }
  return v;
}
function bcSoon(m){if(!m.bt)m.bt=setTimeout(()=>{m.bt=null;broadcast(m)},250)}
function broadcast(m){for(const c of m.cl)c.res.write('data: '+JSON.stringify(view(m,c.pid,c.adm))+'\n\n')}
function reveal(m){
  if(m.state!=='question')return;
  clearTimeout(m.tm);m.state='reveal';
  board(m).forEach((x,i)=>{m.p[x.id].pr=i+1});
  for(const p of Object.values(m.p)){const a=p.a[m.qi];p.g=a?a.pts:0;p.s+=p.g}
  if(m.auto){m.paused=false;m.end=Date.now()+m.rs;m.tm=setTimeout(()=>next(m),m.rs)}
  broadcast(m);
}
function ask(m){
  if(m.state!=='read')return;
  clearTimeout(m.tm);m.state='question';m.end=Date.now()+m.lim;m.tm=setTimeout(()=>reveal(m),m.lim+400);broadcast(m);
}
function next(m){
  if(m.state!=='lobby'&&m.state!=='reveal')return;
  clearTimeout(m.tm);m.paused=false;
  if(m.qi+1>=m.qs.length){m.state='final';setTimeout(()=>delete M[m.code],6*3600e3)}
  else{m.qi++;m.state='read';m.end=Date.now()+m.rd;m.tm=setTimeout(()=>ask(m),m.rd)}
  broadcast(m);
}
const srv=http.createServer(async(req,res)=>{
  const u=new URL(req.url,'http://x'),pn=u.pathname;
  const out=(c,o)=>{res.writeHead(c,{'content-type':'application/json'});res.end(JSON.stringify(o))};
  try{
    if(req.method==='GET'&&(pn==='/'||pn==='/karvon-sahifa.html')){
      res.writeHead(200,{'content-type':'text/html; charset=utf-8'});return res.end(fs.readFileSync(path.join(__dirname,'karvon-sahifa.html')));
    }
    const am=pn.match(/^\/avatars\/(\d{1,2})\.webp$/);
    if(am&&+am[1]<30){
      let f=AVB&&AVB[+am[1]];
      if(!f)for(const d of [path.join(__dirname,'avatars'),__dirname]){try{f=fs.readFileSync(path.join(d,am[1]+'.webp'));break}catch(e){}}
      if(!f)return out(404,{e:'Topilmadi'});
      res.writeHead(200,{'content-type':'image/webp','cache-control':'public,max-age=604800'});return res.end(f);
    }
    if(pn==='/api/ping'){
      const m=M[u.searchParams.get('code')],pid=u.searchParams.get('pid');
      if(!m||(pid&&!m.p[pid]))return out(404,{e:'Topilmadi'});
      return out(200,{ok:1,state:m.state});
    }
    if(pn==='/api/stream'){
      const m=M[u.searchParams.get('code')];if(!m)return out(404,{e:'Poyga topilmadi'});
      const pp=u.searchParams.get('pid');if(pp&&!m.p[pp])return out(404,{e:'Profil topilmadi'});
      const pid=u.searchParams.get('pid'),isA=!!m.owner&&who(u.searchParams.get('t'))===m.owner;
      res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-cache',connection:'keep-alive','x-accel-buffering':'no'});
      const c={res,pid,adm:isA};m.cl.push(c);
      res.write('data: '+JSON.stringify(view(m,pid,isA))+'\n\n');
      const hb=setInterval(()=>res.write(': hb\n\n'),20000);
      req.on('close',()=>{clearInterval(hb);m.cl=m.cl.filter(x=>x!==c)});return;
    }
    let b={};
    if(req.method!=='GET'){let s='';for await(const ch of req){s+=ch;if(s.length>2e6)throw 'Juda katta'}b=s?JSON.parse(s):{}}
    const t=req.headers['x-token'];
    if(pn==='/api/login'){
      const now=Date.now();fails=fails.filter(x=>now-x<6e4);
      if(fails.length>=8)return out(429,{e:'Koʻp urinish. 1 daqiqadan keyin urining'});
      const aid=findAcc(b.login,b.password);
      if(!aid){fails.push(now);return out(401,{e:'Login yoki parol notoʻgʻri'})}
      const tk=crypto.randomBytes(24).toString('hex');D.tk[tk]=aid;
      const ks=Object.keys(D.tk);if(ks.length>60)ks.slice(0,ks.length-60).forEach(k=>delete D.tk[k]);
      save().catch(()=>{});return out(200,{token:tk,acc:aid});
    }
    if(pn==='/api/join'){
      const m=M[str(b.code,8)];if(!m||m.state==='final')throw 'Bunday faol poyga yoʻq';
      if(Object.keys(m.p).length>=300)throw 'Poyga toʻlgan';
      const pid=crypto.randomBytes(6).toString('hex');m.p[pid]={n:null,v:null,st:-1,tid:crypto.randomBytes(4).toString('hex'),s:0,g:0,a:{}};return out(200,{pid});
    }
    if(pn==='/api/throw'){
      const m=M[str(b.code,8)],p=m&&m.p[b.pid];if(!p||!p.n)throw 'Poyga topilmadi';
      if(!['lobby','reveal','final'].includes(m.state))throw 'Hozir stiker yuborib boʻlmaydi';
      if(!Number.isInteger(b.st)||b.st<0||b.st>=20)throw 'Stiker topilmadi';
      const to=Object.values(m.p).find(x=>x.n&&x.tid===b.to);if(!to||to===p)throw 'Oluvchi topilmadi';
      const now=Date.now();if(p.tt&&now-p.tt<700)throw 'Sekinroq';p.tt=now;
      const ev='event: throw\ndata: '+JSON.stringify({to:to.tid,ft:p.tid,tn:to.n,from:p.n,fv:p.v,st:b.st})+'\n\n';
      for(const c of m.cl)if(c.adm||c.pid===b.pid||(m.p[c.pid]&&m.p[c.pid].tid===to.tid))c.res.write(ev);
      return out(200,{ok:1});
    }
    if(pn==='/api/sticker'){
      const m=M[str(b.code,8)],p=m&&m.p[b.pid];if(!p||!p.n)throw 'Poyga topilmadi';
      if(!Number.isInteger(b.st)||b.st<-1||b.st>=20)throw 'Stiker topilmadi';
      const now=Date.now();if(p.t&&now-p.t<400)throw 'Sekinroq';p.t=now;
      p.st=b.st;bcSoon(m);return out(200,{ok:1});
    }
    if(pn==='/api/name'||pn==='/api/answer'){
      const m=M[str(b.code,8)],p=m&&m.p[b.pid];if(!p)throw 'Poyga topilmadi';
      if(pn==='/api/name'){
        const n=str(b.name,20).replace(/\s+/g,' ');
        if(n.length<2)throw 'Ism kamida 2 ta belgi boʻlsin';
        const dup=board(m).find(x=>x.n.toLowerCase()===n.toLowerCase());
        if(dup){
          // Bu ism bilan oldin kirgan oʻyinchi hozir ulanmagan boʻlsa — egasi qaytgan: oldingi profil (ball bilan) tiklanadi
          if(m.cl.some(c=>c.pid===dup.id))throw 'Bu ism band, boshqasini yozing';
          if(dup.id!==b.pid){delete m.p[b.pid];bcSoon(m)}
          return out(200,{ok:1,pid:dup.id});
        }
        const av=b.v;if(!Number.isInteger(av)||av<0||av>29)throw 'Avatar tanlang';p.n=n;p.v=av;bcSoon(m);return out(200,{ok:1});
      }
      if(!p.n)throw 'Avval ismingizni yozing';
      const c=b.c|0,now=Date.now();
      if(m.state!=='question'||now>m.end+800||p.a[m.qi]||c<0||c>3)throw 'Javob qabul qilinmadi';
      const ms=Math.min(m.lim,Math.max(0,m.lim-(m.end-now))),ok=c===m.qs[m.qi].a;
      p.a[m.qi]={c,pts:(ok?100+Math.round(900*(1-ms/m.lim)):0)*(m.qs[m.qi].x2?2:1)};
      if(board(m).every(x=>m.p[x.id].a[m.qi]))reveal(m);else broadcast(m);
      return out(200,{ok:1});
    }
    const acc=who(t);if(!acc)return out(401,{e:'Kirish talab qilinadi'});
    const AC=D.acc[acc]||(D.acc[acc]={sets:[]});
    if(pn.startsWith('/api/accounts')){
      if(acc!==OWNER)return out(403,{e:'Faqat bosh ustoz akkauntlarni boshqara oladi'});
      if(pn==='/api/accounts'&&req.method==='GET')return out(200,{list:accList()});
      if(pn==='/api/accounts/create'){
        const l=str(b.login,30).toLowerCase(),pw=String(b.password||'');
        if(!/^[a-z0-9._-]{3,20}$/.test(l))throw 'Login 3–20 ta belgi: kichik harf, raqam, nuqta, chiziq';
        if(ACCTS.some(a=>a.id.toLowerCase()===l)||D.users[l])throw 'Bu login band';
        if(pw.length<4||pw.length>60)throw 'Parol kamida 4 ta belgi boʻlsin';
        D.users[l]={...hashPw(pw),created:Date.now()};D.acc[l]={sets:[]};
        try{await save()}catch(e){delete D.users[l];delete D.acc[l];throw 'Saqlab boʻlmadi, qayta urinib koʻring'}
        return out(200,{list:accList()});
      }
      const id=str(b.id,30).toLowerCase();
      if(!D.users[id])throw 'Akkaunt topilmadi (ichki akkauntlarni bu yerdan oʻzgartirib boʻlmaydi)';
      const dropTk=()=>Object.keys(D.tk).forEach(k=>{if(D.tk[k]===id)delete D.tk[k]});
      if(pn==='/api/accounts/delete'){
        const u=D.users[id],a=D.acc[id];delete D.users[id];delete D.acc[id];dropTk();
        try{await save()}catch(e){D.users[id]=u;D.acc[id]=a;throw 'Saqlab boʻlmadi, qayta urinib koʻring'}
        return out(200,{list:accList()});
      }
      if(pn==='/api/accounts/password'){
        const pw=String(b.password||'');if(pw.length<4||pw.length>60)throw 'Parol kamida 4 ta belgi boʻlsin';
        const u=D.users[id];D.users[id]={...hashPw(pw),created:u.created};dropTk();
        try{await save()}catch(e){D.users[id]=u;throw 'Saqlab boʻlmadi, qayta urinib koʻring'}
        return out(200,{list:accList()});
      }
      return out(404,{e:'Topilmadi'});
    }
    if(pn==='/api/sets'){
      if(req.method==='PUT'){
        const old=AC.sets;AC.sets=cleanSets(b.sets);
        try{await save()}catch(e){AC.sets=old;console.error('Saqlash xatosi:',e.message);throw 'Saqlab boʻlmadi, qayta urinib koʻring'}
      }
      return out(200,{sets:AC.sets,acc,owner:acc===OWNER,store:REMOTE?'remote':'file'});
    }
    if(pn==='/api/match'){
      const s=AC.sets.find(x=>x.id===b.setId);if(!s||!s.qs.length)throw 'Mavzuda savol yoʻq';
      let code;do{code=String(crypto.randomInt(1000,10000))}while(M[code]);
      const qs=sh(s.qs).map(q=>{const i=sh([0,1,2,3]);return{q:q.q,o:i.map(k=>q.o[k]),a:i.indexOf(q.a)}});
      const dn=Number.isInteger(b.dbl)?Math.max(0,Math.min(qs.length,b.dbl)):Math.min(qs.length,2);
      sh([...qs.keys()]).slice(0,dn).forEach(k=>{qs[k].x2=true});
      M[code]={code,owner:acc,name:s.name,lim:Math.min(60,Math.max(8,(b.lim|0)||20))*1000,rd:Math.min(15,Math.max(3,(b.rd|0)||6))*1000,qs,auto:b.mode==='auto',rs:Math.min(30,Math.max(5,(b.rs|0)||10))*1000,state:'lobby',qi:-1,p:{},cl:[]};
      return out(200,{code});
    }
    if(pn==='/api/host'){
      const m=M[str(b.code,8)];if(!m||m.owner!==acc)throw 'Poyga topilmadi';
      if(b.action==='next')next(m);
      else if(b.action==='ask')ask(m);
      else if(b.action==='pause'){if(m.state==='reveal'&&m.auto&&!m.paused){clearTimeout(m.tm);m.paused=true;m.pl=Math.max(0,m.end-Date.now());broadcast(m)}}
      else if(b.action==='resume'){if(m.paused){m.paused=false;m.end=Date.now()+m.pl;m.tm=setTimeout(()=>next(m),m.pl);broadcast(m)}}
      else if(b.action==='reveal')reveal(m);
      else if(b.action==='end'){reveal(m);clearTimeout(m.tm);m.state='final';broadcast(m)}
      return out(200,{ok:1});
    }
    out(404,{e:'Topilmadi'});
  }catch(e){out(400,{e:typeof e==='string'?e:'Xatolik yuz berdi'})}
});
load().then(()=>srv.listen(PORT,()=>console.log('Karvon: http://localhost:'+PORT+'  (admin: /#admin)  saqlash: '+(REMOTE?'doimiy baza':'fayl (vaqtinchalik)'))))
  .catch(e=>{console.error('Maʼlumotlarni oʻqib boʻlmadi, server toʻxtatildi:',e.message);process.exit(1)});
