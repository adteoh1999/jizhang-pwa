/* my ledger · C · zoom out from the wallet snap | Inter outlines, see licenses/Inter-OFL.txt */
// 开场 C 款的画面（用户 2026-12-20 选）。普通 script、不是模组：放在 index.html 的 #splash 后面，第一次上色前就画好第一格，不等 app.js。
// 画完、要不要退由 js/splash.js 决定，两边靠 window.__splashC 接：{ at 开始的时间, done 播完的 promise, held 还有手指按着, tapAt 最后一次按下或放开的时间, stop() }。
// 下面到「以下是 App 自己的部分」为止，逐字照素材原档（tests/splash-c 用指纹锁住），不要改。
(() => {
'use strict';
const el = document.getElementById('splash');
if (!el || !window.Path2D || document.documentElement.classList.contains('no-splash')) return;
const [mark,stud,...letters]=[
  "M0 55 C0 23 23 0 56 0 H199 Q217 0 220 4 C195 10 97 18 66 22 C36 26 17 37 9 54 C24 34 47 32 78 28 C123 23 197 18 229 9 Q250 23 250 53 V79 H189 A23 23 0 0 0 189 125 H250 V138 C250 168 228 189 198 189 H54 C23 189 0 166 0 135Z",
  "M223 85 H226.8 V88.2 C231.6 88.9 234.7 92 234.9 96 H230.2 C229.8 93.5 227.9 92.2 224.4 92.2 C221.7 92.2 219.8 93.4 219.8 95.4 C219.8 97.6 221.8 98.4 226.9 99.6 C232.7 100.9 235.4 103.2 235.4 107.3 C235.4 111.8 232 114.7 226.8 115.3 V118.8 H223 V115.3 C217.9 114.9 214.3 112.1 214.1 106.9 H219 C219.4 109.7 221.4 111.3 224.8 111.3 C228.1 111.3 230.3 110 230.3 107.7 C230.3 105.7 228.7 104.8 223.4 103.7 C217.7 102.3 214.8 100.2 214.8 95.9 C214.8 91.7 218 88.9 223 88.2 Z",
  "M8.57 0L2.56 0L2.56-22.38L8.13-22.38L8.43-16.82L7.99-16.82Q8.51-18.88 9.52-20.18Q10.53-21.48 11.89-22.10Q13.25-22.72 14.75-22.72L14.75-22.72Q17.18-22.72 18.66-21.19Q20.14-19.66 20.84-16.46L20.84-16.46L20.14-16.46Q20.64-18.60 21.77-19.99Q22.90-21.38 24.45-22.05Q26.01-22.72 27.71-22.72L27.71-22.72Q29.77-22.72 31.38-21.82Q32.99-20.92 33.92-19.23Q34.85-17.54 34.85-15.09L34.85-15.09L34.85 0L28.85 0L28.85-13.95Q28.85-15.86 27.82-16.78Q26.79-17.70 25.28-17.70L25.28-17.70Q24.16-17.70 23.33-17.21Q22.50-16.72 22.05-15.84Q21.60-14.95 21.60-13.77L21.60-13.77L21.60 0L15.80 0L15.80-14.11Q15.80-15.76 14.82-16.73Q13.85-17.70 12.31-17.70L12.31-17.70Q11.25-17.70 10.40-17.22Q9.55-16.74 9.06-15.81Q8.57-14.87 8.57-13.53L8.57-13.53L8.57 0Z",
  "M38.54 7.93L38.54 7.93L39.92 3.40L40.66 3.58Q41.86 3.90 42.80 3.76Q43.74 3.62 44.31 3.00Q44.89 2.38 45.01 1.26L45.01 1.26L45.17 0.06L36.76-22.38L43.14-22.38L46.91-10.77Q47.59-8.57 48.02-6.37Q48.45-4.16 49.01-1.76L49.01-1.76L47.61-1.76Q48.15-4.16 48.69-6.38Q49.23-8.59 49.95-10.77L49.95-10.77L53.87-22.38L60.18-22.38L50.67 2.64Q49.99 4.44 48.93 5.77Q47.87 7.09 46.29 7.81Q44.70 8.53 42.46 8.53L42.46 8.53Q41.26 8.53 40.22 8.36Q39.18 8.19 38.54 7.93Z",
  "M70.53-29.83L76.54-29.83L76.54 0L70.53 0L70.53-29.83Z",
  "M90.47 0.44L90.47 0.44Q87.05 0.44 84.57-0.96Q82.09-2.36 80.75-4.94Q79.42-7.53 79.42-11.07L79.42-11.07Q79.42-14.53 80.74-17.14Q82.07-19.74 84.49-21.20Q86.91-22.66 90.17-22.66L90.17-22.66Q92.38-22.66 94.28-21.96Q96.18-21.26 97.62-19.85Q99.06-18.44 99.87-16.32Q100.68-14.19 100.68-11.31L100.68-11.31L100.68-9.63L81.88-9.63L81.88-13.39L97.74-13.39L94.94-12.39Q94.94-14.13 94.41-15.43Q93.88-16.72 92.83-17.43Q91.77-18.14 90.23-18.14L90.23-18.14Q88.67-18.14 87.58-17.42Q86.49-16.70 85.93-15.47Q85.37-14.23 85.37-12.65L85.37-12.65L85.37-9.99Q85.37-8.05 86.02-6.73Q86.67-5.41 87.84-4.74Q89.01-4.08 90.57-4.08L90.57-4.08Q91.63-4.08 92.50-4.38Q93.36-4.68 93.97-5.28Q94.58-5.87 94.90-6.73L94.90-6.73L100.34-5.71Q99.80-3.86 98.46-2.47Q97.12-1.08 95.11-0.32Q93.10 0.44 90.47 0.44Z",
  "M111.68 0.38L111.68 0.38Q109.11 0.38 107.04-0.95Q104.97-2.28 103.77-4.85Q102.57-7.43 102.57-11.15L102.57-11.15Q102.57-14.97 103.81-17.54Q105.05-20.10 107.11-21.38Q109.17-22.66 111.66-22.66L111.66-22.66Q113.56-22.66 114.82-22.02Q116.08-21.38 116.86-20.44Q117.64-19.50 118.02-18.62L118.02-18.62L118.22-18.62L118.22-29.83L124.23-29.83L124.23 0L118.32 0L118.32-3.58L118.02-3.58Q117.62-2.68 116.83-1.77Q116.04-0.86 114.78-0.24Q113.52 0.38 111.68 0.38ZM113.54-4.44L113.54-4.44Q115.06-4.44 116.14-5.29Q117.22-6.13 117.78-7.64Q118.34-9.15 118.34-11.17L118.34-11.17Q118.34-13.21 117.79-14.70Q117.24-16.20 116.16-17.03Q115.08-17.86 113.54-17.86L113.54-17.86Q111.96-17.86 110.88-17.00Q109.81-16.14 109.27-14.63Q108.73-13.13 108.73-11.17L108.73-11.17Q108.73-9.21 109.28-7.69Q109.83-6.17 110.90-5.31Q111.98-4.44 113.54-4.44Z",
  "M138.02 8.85L138.02 8.85Q135.22 8.85 133.14 8.14Q131.06 7.43 129.75 6.19Q128.45 4.94 127.95 3.36L127.95 3.36L133.12 1.92Q133.40 2.54 133.99 3.13Q134.58 3.72 135.56 4.10Q136.54 4.48 137.98 4.48L137.98 4.48Q140.28 4.48 141.60 3.43Q142.91 2.38 142.91 0.16L142.91 0.16L142.91-3.96L142.45-3.96Q142.05-3.06 141.29-2.22Q140.52-1.38 139.29-0.85Q138.06-0.32 136.24-0.32L136.24-0.32Q133.72-0.32 131.66-1.50Q129.59-2.68 128.36-5.10Q127.13-7.53 127.13-11.23L127.13-11.23Q127.13-15.01 128.38-17.56Q129.63-20.10 131.71-21.38Q133.78-22.66 136.26-22.66L136.26-22.66Q138.14-22.66 139.42-22.03Q140.70-21.40 141.50-20.45Q142.29-19.50 142.69-18.62L142.69-18.62L142.95-18.62L142.95-22.38L148.85-22.38L148.85-0.18Q148.85 2.84 147.46 4.84Q146.07 6.85 143.63 7.85Q141.19 8.85 138.02 8.85ZM138.12-4.88L138.12-4.88Q139.66-4.88 140.73-5.65Q141.81-6.41 142.37-7.84Q142.93-9.27 142.93-11.27L142.93-11.27Q142.93-13.25 142.37-14.73Q141.81-16.22 140.73-17.04Q139.66-17.86 138.12-17.86L138.12-17.86Q136.54-17.86 135.47-17.01Q134.40-16.16 133.85-14.67Q133.30-13.19 133.30-11.27L133.30-11.27Q133.30-9.31 133.85-7.88Q134.40-6.45 135.48-5.67Q136.56-4.88 138.12-4.88Z",
  "M162.81 0.44L162.81 0.44Q159.38 0.44 156.90-0.96Q154.42-2.36 153.09-4.94Q151.76-7.53 151.76-11.07L151.76-11.07Q151.76-14.53 153.08-17.14Q154.40-19.74 156.82-21.20Q159.24-22.66 162.51-22.66L162.51-22.66Q164.71-22.66 166.61-21.96Q168.51-21.26 169.95-19.85Q171.40-18.44 172.21-16.32Q173.02-14.19 173.02-11.31L173.02-11.31L173.02-9.63L154.22-9.63L154.22-13.39L170.07-13.39L167.27-12.39Q167.27-14.13 166.74-15.43Q166.21-16.72 165.16-17.43Q164.11-18.14 162.57-18.14L162.57-18.14Q161.01-18.14 159.91-17.42Q158.82-16.70 158.26-15.47Q157.70-14.23 157.70-12.65L157.70-12.65L157.70-9.99Q157.70-8.05 158.35-6.73Q159.00-5.41 160.18-4.74Q161.35-4.08 162.91-4.08L162.91-4.08Q163.97-4.08 164.83-4.38Q165.69-4.68 166.30-5.28Q166.91-5.87 167.23-6.73L167.23-6.73L172.68-5.71Q172.14-3.86 170.80-2.47Q169.45-1.08 167.44-0.32Q165.43 0.44 162.81 0.44Z",
  "M181.85 0L175.84 0L175.84-22.38L181.65-22.38L181.65-18.48L181.89-18.48Q182.51-20.56 183.96-21.62Q185.41-22.68 187.29-22.68L187.29-22.68Q187.75-22.68 188.29-22.63Q188.83-22.58 189.23-22.48L189.23-22.48L189.23-17.12Q188.83-17.26 188.07-17.34Q187.31-17.42 186.63-17.42L186.63-17.42Q185.27-17.42 184.17-16.83Q183.07-16.24 182.46-15.18Q181.85-14.13 181.85-12.73L181.85-12.73L181.85 0Z"
].map(d => new Path2D(d));

/* My Ledger. Time in seconds. All positions are in the original brand's vector space. */
const dark='#1c1c1b';
const clamp=x=>Math.min(1,Math.max(0,x));
const lin=(t,a,b)=>clamp((t-a)/(b-a));
const smooth=x=>x*x*(3-2*x);
const S=(t,a,b)=>smooth(lin(t,a,b));
const O=(t,a,b)=>1-(1-lin(t,a,b))**3;
const bump=(t,a,b)=>Math.sin(Math.PI*lin(t,a,b))**2;
const mix=(a,b,f)=>a+(b-a)*f;
const pi=Math.PI;

function surface(c,w,h){
  const g=c.createLinearGradient(w*.64,0,w*.36,h);
  g.addColorStop(0,'#f0fc76');g.addColorStop(.55,'#eafd53');g.addColorStop(1,'#e3f844');
  c.fillStyle=g;c.fillRect(0,0,w,h);
  for(let [x,y,rx,ry,col] of [[.0,.18,.70,.75,'#f8ff9f63'],[.8,.12,.69,.42,'#f9ffb96b']]){
    c.save();c.translate(w*x,h*y);c.scale(w*rx,h*ry);
    const b=c.createRadialGradient(0,0,0,0,0,1);
    b.addColorStop(0,col);b.addColorStop(1,col.slice(0,7)+'00');
    c.fillStyle=b;c.fillRect(-1,-1,2,2);c.restore();
  }
}
function frame(c,w,h,t,plate){
  if(plate)c.drawImage(plate,0,0);else surface(c,w,h);
  const unit=Math.min(.365*w,.29*h)/400;
  c.save();c.translate(w/2,h/2-69.132*unit); c.scale(unit,unit);
  c.fillStyle=dark;c.strokeStyle=dark;c.lineCap='round';c.lineJoin='round';
  const group=(f)=>{c.save();f();c.restore()};
  function about(x,y,sx,sy=sx,a=0){c.translate(x,y);c.rotate(a);c.scale(sx,sy);c.translate(-x,-y)}
  function icon(){c.translate(-125,-94.5)}
  function badge(s=1,x=100,y=7.5,color=dark){
    group(()=>{c.translate(x,y);c.scale(s,s);c.translate(-224.8,-102);c.fillStyle=color;c.fill(stud)})
  }
  function wallet(){group(()=>{icon();c.fillStyle=dark;c.fill(mark)})}
  function type(start,duration,delay){
    if(t<=start)return;
    group(()=>{
      c.translate(0,219.5); c.scale(2.11066,2);c.translate(-95.899,0);
      for(let i=0;i<letters.length;i++)group(()=>{
        const order=[6,4,2,0,1,3,5,7][i];
        const u=lin(t,start+order*delay,start+order*delay+duration);
        if(!u)return;
        const q=1-(1-u)**3;
        c.globalAlpha=smooth(clamp(u*1.7));c.fillStyle=dark;
        c.beginPath(); c.rect(-60,-36,320,46);c.clip();
        c.translate(0,15*(1-q));about(96,-12,1+.47*(1-q),1);
        c.fill(letters[i]);
      });
    })
  }
  // C: a full-screen close-up reveals that the spotlight is the snap.
  const p=S(t,.28,1.185),q=O(t,.02,.37);
  const scale=Math.exp((1-p)*Math.log(44));
  const focus=1-S(t,.60,1.18);
  const dy=69.132*(1-p);
  group(()=>{
    c.translate(0,dy);c.rotate(-.21*bump(t,.19,1.1));
    c.scale(scale,scale);c.translate(-100*focus,-7.5*focus);
    wallet();
    if(t<.585)group(()=>{
      c.translate(100,7.5);c.scale(1/scale,1/scale);
      const R=(1+q*.23)*100+1850*S(t,.27,.65)**2;
      c.beginPath();c.rect(-4800,-4800,9600,9600);c.moveTo(R,0);c.arc(0,0,R,0,pi*2,true);
      c.fillStyle=dark;c.fill('evenodd');
    });
    const z=S(t,.355,.717);
    badge(mix((4.1+.65*q)/scale,1,z),100,7.5);
  });
  type(.983,.295,.020);
  c.restore();
}

// ---- 以下是 App 自己的部分 ----
const BAR_LIT = '#F2FC85';   // 画面转亮后的状态栏颜色＝js/appearance.js 的 SPLASH_BAR_LIT（tests/splash-markup 对照）
const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const FADE = .3;                       // 减少动态效果：不拉镜头，第一格原地淡成定稿
const LIT_AT = still ? FADE / 2 : .62; // 画面最上面转亮的时间（手机直向量到 0.61–0.65 秒）
const END = still ? .9 : 1.65;         // 秒；1.65 是原档的长度
const canvas = el.querySelector('canvas');
const plate = document.createElement('canvas');
const final = still ? document.createElement('canvas') : null;
const ctx = canvas.getContext('2d', { alpha: false });
const bg = plate.getContext('2d');
let raf = 0, timer = 0, ended = false, lastTime = 0, markDone;
const down = new Set();   // 还按着的手指
const api = { at: performance.now(), done: new Promise((r) => { markDone = r; }), get held() { return down.size > 0; }, tapAt: undefined, stop };
const release = (e) => { if (down.delete(e.pointerId)) api.tapAt = performance.now(); };

function draw(t) {
  lastTime = t;
  frame(ctx, canvas.width, canvas.height, still ? 0 : t, plate);
  if (!still) return;
  ctx.globalAlpha = Math.min(1, t / FADE);
  ctx.drawImage(final, 0, 0);
  ctx.globalAlpha = 1;
}
function measure() {
  const w = Math.max(1, canvas.clientWidth), h = Math.max(1, canvas.clientHeight);
  const scale = Math.min(window.devicePixelRatio || 1, 2.5, 1950 / Math.max(w, h));   // 上限照原档
  for (const c of [canvas, plate, final]) {
    if (c) { c.width = Math.max(1, Math.round(w * scale)); c.height = Math.max(1, Math.round(h * scale)); }
  }
  surface(bg, plate.width, plate.height);
  if (final) frame(final.getContext('2d'), final.width, final.height, 2, plate);
  draw(lastTime);
}
// 状态栏跟着画面转亮：iOS 18 以前看两个 theme-color，iOS 26 看贴着最上面那层的底色。开场已经在退（没有 splash-bar）就不碰
function light() {
  const cls = document.documentElement.classList;
  if (!cls.contains('splash-bar') || cls.contains('splash-lit')) return;
  cls.add('splash-lit');   // boot 再套一次外观时靠它知道已经转亮（js/appearance.js syncThemeColor）
  el.style.backgroundColor = BAR_LIT;
  for (const m of document.querySelectorAll('meta[name="theme-color"]')) m.setAttribute('content', BAR_LIT);
}
const isLit = () => document.documentElement.classList.contains('splash-lit');
// .splash 的底色＝画面最上面一排在 f（0 第一格的黑 → 1 定稿）的颜色；iOS 26 起，系统照它填状态栏那条
function tint(f) {
  if (!document.documentElement.classList.contains('splash-bar')) return;
  el.style.backgroundColor = `rgb(${[28, 28, 27].map((c, i) => Math.round(mix(c, [242, 253, 134][i], f))).join(', ')})`;
}
function finish() {
  if (ended) return;
  ended = true;
  cancelAnimationFrame(raf);
  clearTimeout(timer);
  markDone();
}
// 画不出来也不能卡住 App：记一行、当成播完
const safely = (fn) => { try { fn(); } catch (e) { finish(); console.warn('开场画不出来', e); } };
const jump = () => safely(() => {
  if (ended) return;
  const lit = isLit();
  draw(END);
  light();
  if (lit) tint(1);   // 减少动态、已经转亮但还淡到一半
  finish();
});
function tick(now) {
  if (ended) return;
  safely(() => {
    const t = Math.max(0, (now - api.at) / 1000);
    const lit = isLit();
    draw(t);
    if (t >= LIT_AT) light();
    if (still) tint(lin(t, 0, FADE));
    else if (lit) tint(1);   // 系统换色会自己淡 0.1 秒、比画面慢；下一格再换一点点，它就直接到位
    if (t < END) raf = requestAnimationFrame(tick);
    else finish();
  });
}
const resize = () => safely(measure);
function stop() {
  finish();
  window.removeEventListener('resize', resize);
  for (const k of ['pointerup', 'pointercancel']) window.removeEventListener(k, release, true);
  for (const c of [canvas, plate, final]) if (c) c.width = c.height = 0;   // 还回画布用的记忆体
}

window.__splashC = api;
window.addEventListener('resize', resize);
// 点一下＝跳过：直接到定稿。js/splash.js 靠 held、tapAt 挡住连点和按着不放，不会按到底下的首页。
// 放开挂在 window：滑鼠拖到开场外面、视窗外面才放也收得到；右键不算（跳出选单后收不到放开）
el.addEventListener('pointerdown', (e) => { if (e.button === 0) { down.add(e.pointerId); api.tapAt = performance.now(); } });
for (const k of ['pointerup', 'pointercancel']) window.addEventListener(k, release, true);
el.addEventListener('click', () => { api.tapAt = performance.now(); jump(); });
safely(measure);
if (!ended) {
  timer = setTimeout(jump, 2250);   // 在背景时 rAF 不来：照原档 2.25 秒保底
  raf = requestAnimationFrame(tick);
}
})();
