export const MODEL_HISTORY = `
window.fakeHistory = async (kind) => {
  const {defaults,uid}=await import('/src/domain/store.ts');
  const data=defaults(),e=data.exercises.find(e=>e.name==='Chest Press');
  const makeSet=(reps=12)=>({id:uid(),target:10,load:e.load,rest:60,restTaken:60,duration:reps*1000+300,
    finished:true,reps:Array.from({length:reps},(_,i)=>({id:uid(),at:(i+1)*1000,duration:1000,source:'manual'}))});
  for(let n=0;n<3;n++){
    const count=kind==='plan'?[6,7,6][n]:3;
    data.sessions.push({id:uid(),exerciseId:e.id,targetSets:5,date:new Date(Date.now()-(30-n)*86400000).toISOString(),
      completedAt:new Date(Date.now()-(30-n)*86400000+60000).toISOString(),sets:Array.from({length:count},()=>makeSet())});
  }
  if(kind==='declined'){
    data.sessions[2].sets.at(-1).coach={status:'ready',message:'Consider increasing.',suggestions:[{
      id:uid(),type:'load',exerciseId:e.id,value:Math.round((e.load+e.increment)*100)/100,reason:'Targets met.',
      state:'denied',userResponse:'No, keep this weight.',decidedAt:new Date().toISOString()}]};
  }
  const set=makeSet(kind==='missed'?5:12),session={id:uid(),exerciseId:e.id,targetSets:5,date:new Date().toISOString(),completedAt:null,sets:[set]};
  if(kind!=='plan')data.sessions.push(session);
  return {data,e,session,set};
};
`;
