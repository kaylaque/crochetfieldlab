const fs = require('fs');
const vm = require('vm');
const assert = require('assert');

const elements = new Map(), events = {}, calls = [];
function element(id) {
  if (!elements.has(id)) elements.set(id, {
    id, hidden:false, disabled:false, textContent:'', value:'', children:[], style:{},
    classList:{toggle(){},add(){},remove(){}},
    addEventListener(type, fn){events[id+':'+type]=fn;},
    append(...children){this.children.push(...children);}, replaceChildren(...children){this.children=children;},
    setAttribute(){}, focus(){}
  });
  return elements.get(id);
}
const document = {
  hidden:false, getElementById:element,
  createElement(){return element('created-'+Math.random());},
  createTextNode(text){return {textContent:text};},
  querySelector(){return {checked:true, value:'right'};},
  addEventListener(type,fn){events['document:'+type]=fn;}
};
const store = new Map();
const sandbox = vm.createContext({document, window:{CourseVideo:{init(){calls.push('init');},openLesson(i){calls.push(i);},pause(){calls.push('pause');}},scrollTo(){}},location:{href:'http://localhost/workshop.html?langkah',search:'?langkah'},URL,
  localStorage:{getItem(k){return store.get(k)??null;},setItem(k,v){store.set(k,v);},removeItem(k){store.delete(k);}},
  fetch:()=>new Promise(()=>{}), navigator:{}, requestAnimationFrame(){},cancelAnimationFrame(){}, performance:{now:()=>0},console,confirm:()=>true});
vm.runInContext(fs.readFileSync('workshop.js','utf8'),sandbox,{filename:'workshop.js'});
// Replay the coach recordings through the sub-step matcher, in order, and make sure
// every level with sub-steps can be completed step by step.
const data = JSON.parse(fs.readFileSync('steps.json','utf8'));
for (const s of data.steps) if (s.examples) s.examples = s.examples.map((e) => Float32Array.from(e));
sandbox.__steps = data;
vm.runInContext('stepData = __steps; player.name = "T"; player.hand = "right";', sandbox);
const recs = JSON.parse(fs.readFileSync('docs/calibration/2026-12-01-recordings.json','utf8')).recordings;
const code = (r) => (r.step || '').trim().split(' ')[0];
for (const level of [2, 3, 5]) {
  vm.runInContext(`player.level = ${level}; holdDone = false; stepIndex = 0; stepHoldStart = 0; stepLastOk = 0;`, sandbox);
  const steps = vm.runInContext(`activeSteps(${level}).map((s) => s.code)`, sandbox);
  let t = 0;
  for (const c of steps) {
    for (const r of recs.filter((x) => code(x) === c)) {
      for (const f of r.frames) {
        t += 100;
        sandbox.__hands = f.hands.map((h) => ({ side: h.side, pts: h.pts }));
        vm.runInContext(`updateSteps(__hands.length >= 2, 'Pastikan kedua tangan terlihat di kamera', __hands, ${t})`, sandbox);
      }
    }
  }
  const done = vm.runInContext('holdDone', sandbox), idx = vm.runInContext('stepIndex', sandbox);
  assert.equal(done, true, `level ${level}: all ${steps.length} sub-steps completed from the recordings (reached ${idx})`);
}
// Doing the steps out of order must not complete a level: play slip knot backwards.
vm.runInContext('player.level = 2; holdDone = false; stepIndex = 0; stepHoldStart = 0; stepLastOk = 0;', sandbox);
let t2 = 0;
for (const c of ['2f', '2e', '2d']) for (const r of recs.filter((x) => code(x) === c)) for (const f of r.frames) {
  t2 += 100; sandbox.__hands = f.hands; vm.runInContext(`updateSteps(__hands.length >= 2, '', __hands, ${t2})`, sandbox);
}
assert.equal(vm.runInContext('stepIndex', sandbox), 0, 'later sub-steps do not count while 2a is expected');
// A helper PIN in ?langkah mode skips one sub-step instead of the whole level.
vm.runInContext('player.level = 2; renderLevels(); holdDone = false; stepIndex = 2;', sandbox);
sandbox.crypto = globalThis.crypto; sandbox.TextEncoder = TextEncoder;
sandbox.__skip = async () => {
  element('coachPin').value = 'syifapy';
  await vm.runInContext('submitCoachPin({ preventDefault() {} })', sandbox);
};
console.log('PASS: recorded sub-steps complete slip knot, chain and single crochet in order; out-of-order does not.');

(async () => {
  await sandbox.__skip();
  assert.equal(vm.runInContext('stepIndex', sandbox), 3, 'helper skips 2c to 2d');
  assert.equal(vm.runInContext('player.level', sandbox), 2, 'level does not change on a skipped sub-step');
  console.log('PASS: helper skips one sub-step in ?langkah mode.');
})().catch((e) => { console.error(e); process.exit(1); });
