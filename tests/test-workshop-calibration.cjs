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
const sandbox = vm.createContext({document, window:{CourseVideo:{init(){calls.push('init');},openLesson(i){calls.push(i);},pause(){calls.push('pause');}},scrollTo(){}},location:{href:'http://localhost/workshop.html?kalibrasi',search:'?kalibrasi'},URL,
  localStorage:{getItem(k){return store.get(k)??null;},setItem(k,v){store.set(k,v);},removeItem(k){store.delete(k);}},
  fetch:()=>new Promise(()=>{}), navigator:{}, requestAnimationFrame(){},cancelAnimationFrame(){}, performance:{now:()=>0},console,confirm:()=>true});
store.set('crochetpy-workshop-v1-calib', JSON.stringify([{id:1,rasio:.2,tekuk:30,label:'good',img:''},{id:2,level:2,rasio:.5,tekuk:10,label:'bad',jepit:.4,tekukB:20,label2:'good',img:''}]));
store.set('crochetpy-workshop-v1', JSON.stringify({name:'Q',hand:'right',level:6}));
vm.runInContext(fs.readFileSync('workshop.js','utf8'),sandbox,{filename:'workshop.js'});
// Calibration mode with saved snapshots (old and new shape) must finish init and bind the controls.
assert.equal(typeof events['calibShoot:click'],'function','JEPRET is bound');
assert.equal(element('calibPanel').hidden,false,'calibration panel is shown');
console.log('PASS: calibration mode boots with saved snapshots and binds its controls.');
