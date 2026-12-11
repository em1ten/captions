// Step-by-step test of the add-person flow with a fake Safari recognizer. Run: npm i playwright-core && node tests/flow.test.js (set CHROME to a Chrome path).
const {chromium,devices}=require('playwright-core');
// Fake Safari recognizer: start() only works with a recent tap; a focused text box (keyboard) kills listening;
// results are one growing cumulative result like iOS.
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
 const say=(t,f)=>p.evaluate(([t,f])=>window.__rec.say(t,f),[t,f]);const listening=()=>p.evaluate(()=>window.__rec&&window.__rec.on);
 await p.goto('file://'+require('path').resolve(process.argv[2]||require('path').join(__dirname,'../index.html')));await W(200);
 await p.tap('#go');await W(100);check(await listening(),'1 Start begins listening');
 await say('Hello Mum how are you',false);await say('Hello Mum how are you today',true);await W(50);
 check((await txt()).includes('Person 1 | Hello Mum how are you today'),'2 words appear under Person 1');
 await say('I wanted to ask',false);
 await p.tap('text=+ Add person');await W(200);
 check(await p.evaluate(()=>document.activeElement.id)=='nameIn','3 name box ready for typing');
 check((await txt()).includes('Person 1 | Hello Mum how are you today I wanted to ask'),'4 half-finished words kept for Person 1');
 await p.keyboard.type('Anna');await p.tap('#nameOk');await W(200);
 check(await listening(),'5 listening again after Done');
 check(await p.locator('#resume').isHidden(),'6 no pause banner');
 await say('I am fine thanks',false);await say('I am fine thanks love',true);await W(50);
 check((await txt()).endsWith('Anna | I am fine thanks love'),'7 new words go to Anna');
 // switch mid-sentence, iOS cumulative result
 await say('Shall we',false);await p.tap('#chips button:has-text("Person 1")');await W(100);
 check(await listening(),'8 still listening after switching person (no restart)');
 await say('Shall we have tea now',false);await say('Shall we have tea now',true);await W(50);
 const t8=await txt();check(t8.includes('Anna | I am fine thanks love Shall we')&&t8.endsWith('Person 1 | have tea now'),'9 sentence split at the tap with no repeats: '+t8.slice(-80));
 // Safari stops on its own; restart without a tap fails like real iOS
 await W(5500);await p.evaluate(()=>window.__rec.end());await W(3800);
 console.log('dbg',await p.evaluate(()=>[navigator.userActivation.isActive,window.__log.slice(-4).join(' '),document.querySelector('#resume').style.display]));const shown=await p.locator('#resume').isVisible();check(shown,'10 big "tap to carry on" shows if Safari stops');
 await p.tap('main');await W(150);check(await listening(),'11 any tap resumes listening');check(await p.locator('#resume').isHidden(),'12 banner gone');
 await say('Back again',true);await W(50);check((await txt()).endsWith('Back again'),'13 words flow after resume');
 // rename via chip, then Settings open/close
 await p.tap('#chips button[aria-pressed=true]');await W(150);await p.fill('#nameIn','Emile');await p.tap('#nameOk');await W(150);
 check(await listening(),'14 listening after renaming');check((await p.locator('#chips').innerText()).includes('Emile'),'15 new name shown');
 await p.tap('#openSet');await W(100);await p.tap('#set [data-close]');await W(150);check(await listening(),'16 listening after Settings');
 // fix who said
 await p.tap('.blk .who >> nth=0');await W(150);await p.tap('#reChips button:has-text("Anna")');await W(150);
 check(await listening(),'17 listening after fixing who said something');
 await p.tap('#newc');await p.tap('#newc');await W(100);check((await txt()).startsWith('Tap Start'),'18 New conversation clears');
 await say('Fresh start',true);await W(50);check((await txt()).endsWith('Fresh start')&&!(await txt()).includes('Back again'),'19 no old words come back after clearing');
 await p.tap('#go');await W(100);check(!(await listening())&&(await p.locator('#go').innerText())=='Start','20 Stop stops');
 console.log('log:',await p.evaluate(()=>window.__log.join(' ')));console.log('ERRORS',errs);if(errs.length)bad++;
 await p.screenshot({path:require('path').join(require('os').tmpdir(),tag+'-final.png')});await ctx.close()}
console.log(bad?'FAILURES: '+bad:'ALL PASS');await b.close()})();
