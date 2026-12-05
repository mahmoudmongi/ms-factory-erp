import { useState } from "react";
import type { Language } from "../i18n";
import { localDateString } from "../lib/erp";

type Period="today"|"week"|"month"|"year"|"custom"|"all";
export default function DateRangeFilter({language,onChange}:{language:Language;onChange:(from:string,to:string)=>void}){
 const ar=language==="ar";
 const [period,setPeriod]=useState<Period>("custom");
 const [from,setFrom]=useState(()=>{const now=new Date();return localDateString(new Date(now.getFullYear(),now.getMonth()-5,1));});
 const [to,setTo]=useState(()=>localDateString());
 function choose(next:Period){
  setPeriod(next);
  if(next==="all"){setFrom("");setTo("");onChange("","");return;}
  if(next==="custom"){onChange(from,to);return;}
  const now=new Date(),start=new Date(now),end=new Date(now);
  if(next==="week"){const day=(now.getDay()+6)%7;start.setDate(now.getDate()-day);}
  if(next==="month")start.setDate(1);
  if(next==="year"){start.setMonth(0,1);}
  const a=localDateString(start),b=localDateString(end);setFrom(a);setTo(b);onChange(a,b);
 }
 function update(a:string,b:string){setFrom(a);setTo(b);onChange(a,b);}
 return <div className="erp-period-filter" dir={ar?"rtl":"ltr"}>
  <button type="button" className={period==="all"?"selected":""} onClick={()=>choose("all")}>{ar?"مسح الفلتر":"Clear filter"}</button>
  {(["today","week","month","year","custom"] as Period[]).map(key=><button type="button" key={key} className={period===key?"selected":""} onClick={()=>choose(key)}>{({today:ar?"اليوم":"Today",week:ar?"الأسبوع":"Week",month:ar?"الشهر":"Month",year:ar?"السنة":"Year",custom:ar?"فترة مخصصة":"Custom period",all:ar?"مسح الفلتر":"Clear filter"})[key]}</button>)}
  {period==="custom"&&<><label>{ar?"من":"From"}<input type="date" value={from} onChange={e=>update(e.target.value,to)}/></label><label>{ar?"إلى":"To"}<input type="date" value={to} min={from||undefined} onChange={e=>update(from,e.target.value)}/></label></>}
 </div>;
}
