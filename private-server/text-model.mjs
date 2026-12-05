export const modelName=/^[a-z][a-z0-9-]{0,39}$/;
const labelPattern=/^[a-zA-Z0-9][a-zA-Z0-9 _-]{0,23}$/;
const termPattern=/^[\p{L}\p{N}\p{M}]{2,24}$/u;
const flavor="swayam-text-nb-1";
const terms=text=>[...text.normalize("NFKC").toLowerCase().matchAll(/[\p{L}\p{N}\p{M}]+/gu)]
  .map(x=>x[0]).filter(x=>termPattern.test(x)).slice(0,96);

export function train(examples){
  if(!Array.isArray(examples)||examples.length<4||examples.length>48)return null;
  const labels=[...new Set(examples.map(x=>x?.label))];
  if(labels.length<2||labels.length>5||labels.some(l=>typeof l!=="string"||!labelPattern.test(l)))return null;
  labels.sort();
  const docs=labels.map(()=>0), vocab=new Map(),seen=new Set();
  for(const example of examples){
    const {label,text}=example;
    if(typeof text!=="string"||text.length>300)return null;
    const words=terms(text);
    if(!words.length||seen.has(words.join(" ")))return null;
    seen.add(words.join(" "));
    const i=labels.indexOf(label);docs[i]++;
    for(const t of words){
      if(!vocab.has(t))vocab.set(t,labels.map(()=>0));
      vocab.get(t)[i]++;
    }
  }
  if(docs.some(n=>n<2))return null;
  const freq=a=>a.reduce((sum,n)=>sum+n,0);
  const rows=[...vocab].sort((a,b)=>freq(b[1])-freq(a[1])||(a[0]<b[0]?-1:1)).slice(0,140)
    .map(([t,counts])=>[t,...counts]);
  return {kind:flavor,labels,docs,rows};
}

export function validModel(m){
  const asCount=n=>Number.isInteger(n)&&n>=0&&n<=4608;
  return m?.kind===flavor&&Array.isArray(m.labels)&&m.labels.length>=2&&m.labels.length<=5&&
    new Set(m.labels).size===m.labels.length&&m.labels.every(l=>typeof l==="string"&&labelPattern.test(l))&&
    Array.isArray(m.docs)&&m.docs.length===m.labels.length&&m.docs.every(n=>asCount(n)&&n>=2&&n<=48)&&
    Array.isArray(m.rows)&&m.rows.length>0&&m.rows.length<=140&&m.rows.every(row=>Array.isArray(row)&&
      row.length===m.labels.length+1&&typeof row[0]==="string"&&termPattern.test(row[0])&&row.slice(1).every(asCount))&&
    new Set(m.rows.map(r=>r[0])).size===m.rows.length;
}

export function classify(model,text){
  if(!validModel(model)||typeof text!=="string"||!text.trim()||text.length>300)return null;
  const totals=model.docs.map(()=>0);
  const words=new Map(model.rows.map(([t,...cs])=>{
    cs.forEach((count,i)=>totals[i]+=count);
    return [t,cs];
  }));
  const known=terms(text).map(t=>words.get(t)).filter(Boolean);
  if(!known.length)return {label:null,matched:0};
  const scores=model.docs.map((n,i)=>Math.log(n)+known.reduce((sum,cs)=>
    sum+Math.log((cs[i]+1)/(totals[i]+words.size)),0));
  const ranks=scores.map((_,i)=>i).sort((a,b)=>scores[b]-scores[a]);
  return {label:scores[ranks[0]]-scores[ranks[1]]<1e-9?null:model.labels[ranks[0]],matched:known.length};
}
