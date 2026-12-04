import {recordPattern} from "./store.mjs";

export function validateWorkflow(raw) {
  const {steps,everyMinutes=0}=raw;
  if(!Number.isSafeInteger(everyMinutes) || (everyMinutes!==0 && (everyMinutes<15 || everyMinutes>10080)) ||
     !Array.isArray(steps) || steps.length<1 || steps.length>12)return null;
  const safe=[];
  for(const step of steps){
    if(!step || typeof step!=="object" || !recordPattern.test(typeof step.key==="string"?step.key:""))return null;
    if(step.action==="set" && step.value && typeof step.value==="object" && !Array.isArray(step.value)){
      if(Buffer.byteLength(JSON.stringify(step.value))>16384)return null;
      safe.push({action:"set",key:step.key,value:step.value});
    } else if(step.action==="copy" && recordPattern.test(typeof step.from==="string"?step.from:"")){
      safe.push({action:"copy",from:step.from,key:step.key});
    } else return null;
  }
  return {everyMinutes,steps:safe};
}
