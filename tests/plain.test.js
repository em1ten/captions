// Step-by-step test of "No names": one plain stream of words, with a fake Safari recognizer.
// Run: npm i playwright-core && node tests/plain.test.js [path-to-index.html]
const {chromium,devices}=require('playwright-core');const path=require('path');
const PAGE='file://'+path.resolve(process.argv[2]||path.join(__dirname,'../index.html'));
const FAKE=`(()=>{window.__log=[];class FR{constructor(){window.__rec=this;this.res=[];this.on=false}
 start(){const ok=Date.now()-(window.__tapAt||0)<1000;window.__log.push('start:'+(ok?'ok':'NO-GESTURE'));if(!ok)return;
   if(document.activeElement&&document.activeElement.tagName=='INPUT'){setTimeout(()=>{this.onerror&&this.onerror({error:'audio-capture'});this.onend&&this.onend()},20);return}
   this.on=true;setTimeout(()=>{this.onstart&&this.onstart()},10)}
 stop(){if(!this.on)return;this.on=false;window.__log.push('stop');setTimeout(()=>this.onend&&this.onend(),30)}
 abort(){const was=this.on;this.on=false;window.__log.push('abort');if(was)setTimeout(()=>this.onend&&this.onend(),30)}
 say(t,f){if(!this.on){window.__log.push('say-ignored:'+t);return false}const last=this.res[this.res.length-1];if(last&&!last.f){last.t=t;last.f=f}else this.res.push({t,f});
   const results=this.res.map(r=>{const a=[{transcript:r.t}];a.isFinal=r.f;return a});const ri=this.res.findIndex(r=>!r.sent);this.onresult&&this.onresult({resultIndex:ri<0?0:ri,results});this.res.forEach(r=>{if(r.f)r.sent=true});return true}
 end(){if(!this.on)return;this.on=false;this.onend&&this.onend()}}
 window.webkitSpeechRecognition=FR;['pointerdown','click','keydown'].forEach(ev=>document.addEventListener(ev,()=>{window.__tapAt=Date.now()},true));window.SpeechRecognition=undefined;
 document.addEventListener('focusin',e=>{if(e.target.tagName=='INPUT'&&window.__rec&&window.__rec.on){window.__log.push('keyboard-kills');const r=window.__rec;r.on=false;setTimeout(()=>{r.onerror&&r.onerror({error:'audio-capture'});r.onend&&r.onend()},20)}});})()`;
(async()=>{const b=await chromium.launch({executablePath:process.env.CHROME||'/usr/bin/google-chrome',args:['--no-sandbox']});
let bad=0;const check=(c,m)=>{console.log((c?'PASS ':'FAIL ')+m);if(!c)bad++};
for(const [dev,tag] of [['iPad (gen 7)','ipad'],['iPhone 13','phone']]){console.log('=== '+tag);
 const ctx=await b.newContext({...devices[dev]});await ctx.addInitScript(FAKE);const p=await ctx.newPage();const errs=[];p.on('pageerror',e=>errs.push(e.message));
 const txt=async()=>(await p.locator('#log').innerText()).replace(/\n+/g,' | ');const W=ms=>p.waitForTimeout(ms);
 const say=(t,f)=>p.evaluate(([t,f])=>window.__rec.say(t,f),[t,f]);
 await p.goto(PAGE);await W(200);
 check((await p.locator('.namesToggle').innerText())=='Turn names off','1 the start screen offers "Turn names off"');
 await p.tap('.namesToggle');await W(150);
 check(await p.evaluate(()=>document.body.classList.contains('plain'))&&(await p.locator('.namesToggle').innerText())=='Turn names on','2 one tap turns names off');
 check(await p.locator('#chips').isHidden(),'3 no name buttons at the bottom');
 await p.tap('#go');await W(150);await say('hello everyone',false);await W(50);await say('hello everyone',true);await W(100);
 await say('how are you all today',true);await W(100);
 const t4=await txt();check(t4=='hello everyone how are you all today','4 words show with no names: '+t4);
 check(await p.locator('#now').isHidden(),'5 no "talking" bar');
 await W(4200);await say('a new paragraph after a pause',true);await W(100);
 check((await txt())=='hello everyone how are you all today | a new paragraph after a pause','6 a pause starts a new paragraph: '+await txt());
 await say('one more line',true);check(await p.evaluate(()=>document.getElementById('dot').classList.contains('heard')),'6b the listening light lights up when it hears words');
 await W(600);check(!(await p.evaluate(()=>document.getElementById('dot').classList.contains('heard'))),'6c and dims again when quiet');
 for(let i=0;i<14;i++){await say('line number '+i+' of a long chat that keeps going',true);await W(30)}
 await p.evaluate(()=>{const l=document.getElementById('log');l.scrollTop=0;l.dispatchEvent(new Event('scroll'))});await W(150);
 await say('words while she reads back',true);await W(150);
 check(await p.locator('#latest').isVisible()&&(await p.evaluate(()=>document.getElementById('log').scrollTop))<50,'6d scrolling up to reread stays put and shows "Back to latest"');
 await p.screenshot({path:`/tmp/plain-${tag}-scroll.png`});
 await p.tap('#latest');await W(150);
 check(!(await p.locator('#latest').isVisible())&&(await p.evaluate(()=>{const l=document.getElementById('log');return l.scrollHeight-l.scrollTop-l.clientHeight<5})),'6e "Back to latest" goes back down to the newest words');
 await p.screenshot({path:`/tmp/plain-${tag}.png`});
 await p.tap('#go');await W(100);await p.reload();await W(200);
 check(await p.evaluate(()=>document.body.classList.contains('plain')),'7 the choice is remembered next time');
 await p.tap('#openSet');await W(100);check((await p.locator('#mode button[aria-pressed=true]').innerText())=='No names','8 Settings shows "No names" chosen');
 await p.tap('#set [data-close]');await W(100);
 await p.tap('.namesToggle');await W(150);
 check(!(await p.evaluate(()=>document.body.classList.contains('plain')))&&await p.locator('#chips').isVisible(),'9 "Turn names on" brings the names back');
 check(errs.length==0,'10 no page errors: '+errs.join('; '));
 await ctx.close()}
await b.close();console.log(bad?`${bad} FAILED`:'ALL PASS');process.exit(bad?1:0)})();
