// Synthetic sensors are integration fixtures, not hardware certification.
export const KEY = "gym-bro-v1";
export const PHONE_VIEWPORTS: readonly (readonly [number, number, number, number, number])[] = [
  [402, 681, 0, 0, 0],
  [402, 874, 62, 34, 0],
  [756, 352, 0, 0, 0],
  [874, 402, 0, 21, 62],
];
export const SILENT_AUDIO_INIT = `
window.savedState = async () => {
  const db = await new Promise((resolve,reject) => {
    const request=indexedDB.open('gym-bro',1);
    request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
  });
  try {
    const transaction=db.transaction(['meta','sessions'],'readonly');
    const read=request=>new Promise((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
    const [meta,sessions]=await Promise.all([read(transaction.objectStore('meta').get('gym-bro-v1')),read(transaction.objectStore('sessions').getAll())]);
    return meta ? {...meta.data,sessions:meta.order.map(id=>sessions.find(s=>s.id===id))} : null;
  } finally { db.close(); }
};
if(window.speechSynthesis)Object.defineProperty(speechSynthesis,'speak',{value:()=>{},configurable:true});
for(const name of ['AudioContext','webkitAudioContext']){
  const Native=window[name];
  if(Native)window[name]=class extends Native{
    constructor(...args){
      super(...args);
      const output=this.createGain();output.gain.value=0;output.connect(this.destination);
      Object.defineProperty(this,'destination',{value:output});
    }
  };
}
`;
export const SENSOR_INIT =
  SILENT_AUDIO_INIT +
  `
Object.defineProperty(navigator,'gpu',{value:undefined,configurable:true});
window.DeviceMotionEvent = class {
  static requestPermission() { window.permissionRequests = (window.permissionRequests || 0) + 1; return Promise.resolve(window.motionPermission || 'granted'); }
};
window.emitMotion = (t, x, y=0, z=0, gravity=false) => {
  const e = new Event('devicemotion');
  Object.defineProperty(e, 'timeStamp', {value:t});
  Object.defineProperty(e, gravity ? 'accelerationIncludingGravity' : 'acceleration', {value:{x,y,z}});
  dispatchEvent(e);
};
window.cycle = (base=1000, axis=0) => {
  const values = [0,1.4,2,1.4,0,-1.4,-2,-1.4,0,1.4,2,1.4,0,0];
  values.forEach((v,i) => {
    const xyz=[0,0,0]; xyz[axis]=v;
    emitMotion(base+i*80,...xyz);
  });
};
window.settle = (base=0) => Array.from({length:11},(_,i)=>emitMotion(base+i*100,0));
window.emitPose = (t, beta, alpha=0, gamma=0) => {
  const e=new Event('deviceorientation');
  for(const [key,value] of Object.entries({timeStamp:t,alpha,beta,gamma}))Object.defineProperty(e,key,{value});
  dispatchEvent(e);
};
window.emitGyro = (t, beta, x=3) => {
  const e=new Event('devicemotion');
  Object.defineProperty(e,'timeStamp',{value:t});
  Object.defineProperty(e,'rotationRate',{value:{alpha:0,beta,gamma:0}});
  Object.defineProperty(e,'acceleration',{value:{x,y:0,z:0}});
  dispatchEvent(e);
};
`;
