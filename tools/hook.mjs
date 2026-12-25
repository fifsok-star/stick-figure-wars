// Puts the hooks for world.js into a freshly built index.html:   node tools/hook.mjs
// The game bundle is minified and its names change with every build, so each hook is described by an
// example of the code; short names in the example match any name, and the same name must match everywhere.
// Safe to run twice. Stops without writing anything if one of the places cannot be found.
import fs from 'fs'; import path from 'path'; import crypto from 'crypto'; import { fileURLToPath } from 'url';
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), arg = process.argv.slice(2);
const IN = arg[0] || path.join(ROOT, 'index.html'), OUT = arg[1] || IN;
let s = fs.readFileSync(IN, 'utf8');
const ver = crypto.createHash('md5').update(fs.readFileSync(path.join(ROOT, 'world.js'))).digest('hex').slice(0, 8);
const KEEP = new Set('Math Infinity const let for of return if else function new Set continue void window THREE null SFWW true false this typeof in'.split(' '));
// "..." is its own token: in [...fe.values()] the name fe is a variable, not a property
const TOK = /"[^"]*"|\.\.\.|\.[A-Za-z_$][\w$]*|\d[\w.]*|[A-Za-z_$][\w$]*|[\s\S]/g, isName = (t) => /^[A-Za-z_$]/.test(t) && !KEEP.has(t);
const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function find(ex) {
  const names = []; let re = '';
  for (const t of ex.match(TOK)) {
    if (!isName(t)) { re += esc(t); continue; }
    const i = names.indexOf(t);
    if (i >= 0) re += '\\' + (i + 1) + '(?![\\w$])'; else { names.push(t); re += '(?<![\\w$]|(?<!\\.\\.)\\.)([A-Za-z_$][\\w$]*)'; }
  }
  const all = [...s.matchAll(new RegExp(re, 'g'))];
  return { all, map: (m) => Object.fromEntries(names.map((n, i) => [n, m[i + 1]])) };
}
const problems = [];
// names of things the module needs
const N = {};
function name(ex, ...want) { const f = find(ex); if (!f.all.length) { problems.push('name: ' + ex.slice(0, 70)); return; } 
  for (const w of want) {
    const v = new Set(f.all.map((x) => f.map(x)[w]));
    if (v.size > 1 || (w !== 't' && /^[etna]$/.test([...v][0]))) problems.push(`name ${w}: unclear (${[...v]})`); else N[w] = [...v][0];
  }
}
function hook(why, ex, to) {
  const f = find(ex);
  if (f.all.length !== 1) { problems.push(`hook (${f.all.length} matches): ${why}`); return; }
  const m = f.map(f.all[0]), out = to.match(TOK).map((t) => (t in m ? m[t] : t)).join('');
  s = s.slice(0, f.all[0].index) + out + s.slice(f.all[0].index + f.all[0][0].length);
}

if (s.includes('SFWWorld')) { // already hooked: only refresh the version of world.js
  s = s.replace(/world\.js\?v=\w+/, 'world.js?v=' + ver).replace(/\/\*net\*\/"[^"]*"/, `/*net*/"${ver.slice(0, 6)}"`);
  fs.writeFileSync(OUT, s); console.log('already hooked, world.js', ver); process.exit(0);
}

name('function Ua(e,t){return(!Ta||Ai!==bt.length)&&r0(),Ta.cells[', 'Ua', 'bt');
name('function _a(){Ai=-1}', '_a');
name('function S2(e,t){if(!e)return;const n=wo&&wo.geometry.attributes.position,a=bo&&bo.geometry.attributes.position;', 'S2', 'wo', 'bo');
name('const o=_o&&_o.geometry.attributes.position,s=Uo&&Uo.geometry.attributes.position;if(e.mt&&o)', '_o', 'Uo');
name('function C0(e){S2(e,(t,n)=>{t[n*3]=0,t[n*3+1]=-60', 'C0');
name('function dt(e){ct&&(Fa.push({t:Le(),', 'dt', 'ct', 'Le');
name('new THREE.Mesh(t,ut);for(const r of tr(', 'ut');
name('In=new THREE.LineBasicMaterial({color:ze.ink})', 'In');
name('n.instanceMatrix.setUsage(THREE.DynamicDrawUsage),pt.add(n)', 'pt');
name('if(Oa){const u=Oa.userData.i;Oa.userData.i=(u+1)%Oa.count,', 'Oa');
name('const f=$t[e.hid];f&&e.role==="wall"&&!f.col&&(f.dead++,f.dead>=f.walls*.4&&R2(f))', '$t', 'R2');
name('for(const o of e.slice(2))Ls(zo[o|0])', 'Ls', 'zo');
name('if(!zo.length||j0())return;const i=[],c=new Set;', 'j0');
name('function Je(e,t,n){const a=mt?Tt(e,t):0;let o=a;', 'Je', 'mt', 'Tt');
name('return o===a&&Wn.length?o-h0(e,t):o', 'Wn', 'h0');
name('function tn(e,t,n,a,o,s,i){let c=i;if(S0=null,', 'tn');
name('if(Math.hypot(e-ye.position.x,n-ye.position.z)>45)return;', 'ye');
name('if(!p.alive){if(p.deadT+=e,p.vx=p.vz=0,', 'p');
name('if(Xo.push(e),R0=!0,n){', 'Xo', 'R0');
name('if(st&&q5(e),Wc-=e,', 'st');
name('for(const n of[...fe.values()])n.bot&&', 'fe');
name('const f=Qa[Ws=(Ws+1)%Qa.length];f&&(f.s.position.set(e+i.x*.12,', 'Qa', 'Ws');
name('xt("crash",a,o)', 'xt');
name('function $p(e,t){const n=e.m;if(!n)return;', 't');
const animDt = N.t;

const api = `SFWW&&SFWW.init({boxes:()=>bt,near:Ua,dirty:_a,each:S2,hide:C0,kill:Ls,fall:R2,send:dt,group:()=>pt,mat:()=>ut,ink:()=>In,marks:()=>Oa,house:e=>$t[e],byId:e=>zo[e],off:j0,floor:Je,terrain:(e,t)=>(mt?Tt(e,t):0)-(Wn.length?h0(e,t):0),ray:tn,camera:()=>ye.position,me:()=>p,now:Le,navDirty:()=>{R0=!0},isHost:()=>!!st,online:()=>!!ct,humans:()=>[...fe.values()].filter(e=>e.human).map(e=>e.id),broken:()=>Xo.map(e=>e.bid),meshes:()=>({wall:wo,wallE:bo,model:_o,modelE:Uo}),sound:(e,t,n)=>xt(e,t,n),dust:(e,t,n)=>{const a=Qa[Ws=(Ws+1)%Qa.length];a&&(a.s.position.set(e,t,n),a.t=0,a.s.visible=!0,a.vx=0,a.vy=.6,a.vz=0)}}),window.__patyki={world:SFWW,`;
if (!problems.length) {
  // the api object uses the outer names only, e/t/n/a are its own parameters
  const own = new Set(['e', 't', 'n', 'a']);
  const text = api.match(TOK).map((t, i, all) => (!own.has(t) && t in N && all[i + 1] !== ':' ? N[t] : t)).join('');
  const at = s.split('window.__patyki={');
  if (at.length !== 2) problems.push('window.__patyki'); else s = at.join(text);
}
hook('walking: short steps, no tunnelling', 'e.x+=e.vx*t,e.z+=e.vz*t,Dh(e),qt&&!e.drop', 'SFWW?SFWW.slide(e,t,Dh):(e.x+=e.vx*t,e.z+=e.vz*t,Dh(e)),qt&&!e.drop');
hook('bots pushed apart', 'n.bot&&P5(n,e);A5()}for(const n of fe.values())', 'n.bot&&P5(n,e);SFWW?SFWW.apart(fe.values(),A5):A5()}for(const n of fe.values())');
hook('vehicle gun hits a box', 'N2(b,k,v,u,d,h),M&&Rt(e)&&C2(M,i.dmg*1.5)', 'N2(b,k,v,u,d,h),M&&Rt(e)&&C2(M,i.dmg*1.5,b,k,v)');
hook('bullet hits a box', 'N2(u,d,h,j,W,T),R&&Rt(e)&&C2(R,i.dmg*lu(b,i))', 'N2(u,d,h,j,W,T),R&&Rt(e)&&C2(R,i.dmg*lu(b,i),u,d,h)');
hook('bullet damage', 'function C2(e,t){j0()||!e.hp||', 'function C2(e,t,x_,y_,z_){if(SFWW&&x_!==void 0&&SFWW.bullet(e,t,x_,y_,z_))return;j0()||!e.hp||');
hook('destroying a box', 'function Ls(e,t){if(!e||e.dead||e.stump||e.glass)return;', 'function Ls(e,t){SFWW&&(e=SFWW.parent(e),e&&e.cv&&SFWW.uncarve(e));if(!e||e.dead||e.stump||e.glass)return;SFWW&&!t&&SFWW.burst(e);');
hook('less instant rubble', 'Math.min(n?14:6,2+l', 'Math.min(SFWW?n?5:2:n?14:6,2+l');
hook('explosion damage', 'function Pl(e,t,n,a,o,s){if(!zo.length||j0())return;const i=[],c=new Set;for(let r=e-a;r<=e+a+Xn;r+=Xn)for(let l=n-a;l<=n+a+Xn;l+=Xn)for(const f of Ua(Math.min(r,e+a),Math.min(l,n+a))){if(c.has(f)||!f.hp||f.dead||f.glass)continue;c.add(f);const u=Math.max(f.x0-e,0,e-f.x1),d=Math.max(f.z0-n,0,n-f.z1),h=Math.max((f.y0||0)-t,0,t-f.h),y=Math.hypot(u,h,d);y>=a||(f.hp-=o*(1-y/a),f.hp<=0&&i.push(f))}for(const r of i)Ls(r);',
  'function Pl(e,t,n,a,o,s){if(!zo.length||j0())return;SFWW&&SFWW.blastBegin(e,t,n);const i=[],c=new Set;for(let r=e-a;r<=e+a+Xn;r+=Xn)for(let l=n-a;l<=n+a+Xn;l+=Xn)for(const f of Ua(Math.min(r,e+a),Math.min(l,n+a))){if(c.has(f)||!f.hp||f.dead||f.glass)continue;c.add(f);const u=Math.max(f.x0-e,0,e-f.x1),d=Math.max(f.z0-n,0,n-f.z1),h=Math.max((f.y0||0)-t,0,t-f.h),y=Math.hypot(u,h,d);y>=a||SFWW&&SFWW.hit(f,e,t,n,a,o,y,i)||(f.hp-=o*(1-y/a),f.hp<=0&&i.push(f))}for(const r of i)Ls(r);SFWW&&SFWW.blastEnd(s);');
hook('helicopter hull', 'Bf(e,o.r*.8),e.hitW', 'Bf(e,o.r*.8),SFWW&&SFWW.hull(e,o.hx,o.hz*.9,Bf),e.hitW');
hook('ground vehicle hull', 'Bf(e,o.r),qt&&', 'Bf(e,o.r),SFWW&&SFWW.hull(e,o.hx,o.hz,Bf),qt&&');
hook('stump height', 'e.h=Math.min(e.h*.45,.35+f*.75)', 'e.h=Math.min(e.h*.45,.35+f*(e.low?.08:.75))');
hook('dead body at a wall', 'n.root.position.x+=e.kx*J,n.root.position.z+=e.kz*J,', 'SFWW?SFWW.corpse(e,n.root.position):(n.root.position.x+=e.kx*J,n.root.position.z+=e.kz*J),');
hook('weapon at a wall', 'else n.aim.position.z=0;for(let H=0;H<2;H++){const L=e.ph+H*Math.PI', `else n.aim.position.z=0;SFWW&&(n.aim.rotation.x+=SFWW.raise(e,${animDt}));for(let H=0;H<2;H++){const L=e.ph+H*Math.PI`);
hook('new round', 'function qp(){if(!Xo.length&&', 'function qp(){SFWW&&SFWW.reset();if(!Xo.length&&');
hook('special props break whole', 'E2[b[5]]&&(v.hp=v.mhp=E2[b[5]]),bt.push(v)', 'E2[b[5]]&&(v.hp=v.mhp=E2[b[5]]),v.nc=1,bt.push(v)');
hook('network message', 'a==="bx")for(const o of e.slice(2))', 'a==="ho")SFWW&&SFWW.net(e[2]);else if(a==="bx")for(const o of e.slice(2))');
hook('any explosion', 'function X0(e){if(Yo(e.x,e.y,e.z,e.type,', 'function X0(e){SFWW&&e.type==="he"&&SFWW.boom(e.x,e.y,e.z,8);if(Yo(e.x,e.y,e.z,e.type,');
hook('every frame', 'Xd(Math.min(o,.25)),Yd(),j2(o),Wp(),', 'Xd(Math.min(o,.25)),Yd(),SFWW&&SFWW.tick(o),j2(o),Wp(),');
hook('new map', 'for(let n=0;n<Et.count;n++)Et.setColorAt(', 'SFWW&&SFWW.newMap();for(let n=0;n<Et.count;n++)Et.setColorAt(');
hook('house collapses', 'function R2(e){if(!e.col){e.col=!0,', 'function R2(e){if(!e.col){SFWW&&SFWW.collapse(e);e.col=!0,');
hook('grenades in short steps', 'a.imp?Math.max(1,Math.ceil(Math.hypot(a.vx,a.vy,a.vz)*e/.5)):a.sk===5&&!a.st?3:1,s=e/o', 'a.imp?Math.max(1,Math.ceil(Math.hypot(a.vx,a.vy,a.vz)*e/.3)):Math.max(a.sk===5&&!a.st?3:1,Math.ceil(Math.hypot(a.vx,a.vy,a.vz)*e/.2)),s=e/o');
hook('bots: a hole must be high enough', '(e.y0||0)>ti)continue;const t=e.x1-e.x0,n=', '(e.y0||0)>(e.pr?1.7:ti))continue;const t=e.x1-e.x0,n=');
// bug in the game itself: the right wheel angle and the wreck model shared the name "wr", so blowing up a
// vehicle that had moved threw an error on every such explosion. Skipped once the source is fixed.
if (/\.wl=0,[\w$]+\.wr=0/.test(s)) {
  hook('wreck bug 1', 'e.wl=0,e.wr=0', 'e.wl=0,e.wrr=0'); hook('wreck bug 2', 'e.wr+=', 'e.wrr+=');
  hook('wreck bug 3', '<0?e.wl:e.wr)', '<0?e.wl:e.wrr)'); hook('wreck bug 4', '?e.wr:e.wl', '?e.wrr:e.wl');
}
if (problems.length) { console.error('Nothing written. Not found:\n - ' + problems.join('\n - ')); process.exit(1); }
s = s.replace('(function(){"use strict";const ', '(function(){"use strict";const SFWW=window.SFWWorld||null;const ');
s = s.replace(/(v:)([\w$]+)(,lv:\[)/, (m, a, b, c) => { N.net = b; return m; });
const before = s; s = s.replace(new RegExp('const ' + esc(N.net || '?') + '="[^"]*"'), () => `const ${N.net}=/*net*/"${ver.slice(0, 6)}"`);
if (before === s) { console.error('Nothing written: network version not found'); process.exit(1); }
s = s.replace(/<script src="models\.js[^>]*><\/script>/, (m) => m + `\n<script src="world.js?v=${ver}"></script>`);
if (!s.includes('SFWW=window.SFWWorld') || !s.includes('world.js?v=')) { console.error('Nothing written: page structure changed'); process.exit(1); }
fs.writeFileSync(OUT, s); console.log('hooked, world.js', ver);
