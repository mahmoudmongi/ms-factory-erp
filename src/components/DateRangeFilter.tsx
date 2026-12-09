import { useEffect, useRef, useState } from "react";
import type { Language } from "../i18n";
import { localDateString } from "../lib/erp";
import DateInput from "./DateInput";

type Period="today"|"week"|"month"|"year"|"custom"|"all";
export default function DateRangeFilter({language,onChange,onExport}:{language:Language;onChange:(from:string,to:string)=>void;onExport?:()=>void}){
 const ar=language==="ar";
 const [period,setPeriod]=useState<Period>("all");
 const [from,setFrom]=useState("");
 const [to,setTo]=useState("");
 const onChangeRef=useRef(onChange);onChangeRef.current=onChange;
 const initialRange=useRef({from,to});
 useEffect(()=>{onChangeRef.current(initialRange.current.from,initialRange.current.to);},[]);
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
 return <div className="erp-period-filter" dir="ltr">
  <div className="erp-period-bar">
  {onExport&&<button type="button" onClick={onExport}>{ar?"تصدير Excel":"Export Excel"}</button>}
  <button type="button" className={period==="all"?"selected":""} onClick={()=>choose("all")}>{ar?"مسح الفلاتر":"Clear filters"}</button>
  <button type="button" className={period==="custom"?"selected":""} onClick={()=>choose("custom")}>{ar?"تحديد الفترة":"Select period"}</button>
  <button type="button" className={period==="year"?"selected":""} onClick={()=>choose("year")}>{ar?"السنة":"Year"}</button>
  <button type="button" className={period==="month"?"selected":""} onClick={()=>choose("month")}>{ar?"الشهر":"Month"}</button>
  <button type="button" className={period==="week"?"selected":""} onClick={()=>choose("week")}>{ar?"الأسبوع":"Week"}</button>
  <button type="button" className={period==="today"?"selected":""} onClick={()=>choose("today")}>{ar?"اليوم":"Today"}</button>
  </div>
  {period==="custom"&&<div className="erp-period-dates"><label dir={ar?"rtl":"ltr"}>{ar?"من":"From"}<DateInput type="date" value={from} onChange={e=>update(e.target.value,to)}/></label><label dir={ar?"rtl":"ltr"}>{ar?"إلى":"To"}<DateInput type="date" value={to} min={from||undefined} onChange={e=>update(from,e.target.value)}/></label></div>}
 </div>;
}
