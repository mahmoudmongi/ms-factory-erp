import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Language } from "../i18n";
import { localDateString } from "../lib/erp";
import DateInput from "./DateInput";
import { FileSpreadsheet } from "lucide-react";

type Period="today"|"week"|"month"|"year"|"custom"|"all";
export default function DateRangeFilter({language,onChange,onExport,exportDisabled,exportTitle,afterExport,onClearAll,clearAllLabel,value,initialFrom,initialTo,hideClear}:{language:Language;onChange:(from:string,to:string)=>void;onExport?:()=>void;exportDisabled?:boolean;exportTitle?:string;afterExport?:ReactNode;onClearAll?:()=>void;clearAllLabel?:string;value?:{from:string;to:string};initialFrom?:string;initialTo?:string;hideClear?:boolean}){
 const ar=language==="ar";
 const [period,setPeriod]=useState<Period>("all");
 const [open,setOpen]=useState(false);
 const [from,setFrom]=useState("");
 const [to,setTo]=useState("");
 const onChangeRef=useRef(onChange);onChangeRef.current=onChange;
 const initialRange=useRef({from,to});
 const startFrom=value?.from??initialFrom??"";
 const startTo=value?.to??initialTo??"";
 const firstRangeSyncRef=useRef(true);
 const invalidRange=Boolean(from&&to&&to<from);
 function emit(a:string,b:string){if(a&&b&&b<a)return;onChange(a,b);}
 // Adopt initial/controlled start values on mount (before the mount sync
 // below emits them, so supplied values are preserved instead of reset to
 // blank), then keep following controlled changes without re-emitting.
 useEffect(()=>{
  if(firstRangeSyncRef.current){
   firstRangeSyncRef.current=false;
   if(startFrom||startTo){initialRange.current={from:startFrom,to:startTo};setFrom(startFrom);setTo(startTo);setPeriod("custom");}
   return;
  }
  setFrom(startFrom);setTo(startTo);
 },[startFrom,startTo]);
 useEffect(()=>{onChangeRef.current(initialRange.current.from,initialRange.current.to);},[]);
 function parseLocal(value:string){const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(value);return m?new Date(Number(m[1]),Number(m[2])-1,Number(m[3])):null;}
 function stepMonth(date:Date){const day=date.getDate();date.setDate(1);date.setMonth(date.getMonth()-1);date.setDate(Math.min(day,new Date(date.getFullYear(),date.getMonth()+1,0).getDate()));}
 function stepYear(date:Date){const day=date.getDate();date.setDate(1);date.setFullYear(date.getFullYear()-1);date.setDate(Math.min(day,new Date(date.getFullYear(),date.getMonth()+1,0).getDate()));}
 function choose(next:Period){
  // Clicking the active chip again steps the whole range one period back:
  // Today -> previous day, Week -> previous week, Month/Year likewise.
  if(next===period&&(next==="today"||next==="week"||next==="month"||next==="year")&&from&&to){
   const a=parseLocal(from),b=parseLocal(to);
   if(a&&b){
    if(next==="today"){a.setDate(a.getDate()-1);b.setDate(b.getDate()-1);}
    else if(next==="week"){a.setDate(a.getDate()-7);b.setDate(b.getDate()-7);}
    else if(next==="month"||next==="year"){(next==="month"?stepMonth:stepYear)(a);(next==="month"?stepMonth:stepYear)(b);}
    const na=localDateString(a),nb=localDateString(b);setFrom(na);setTo(nb);emit(na,nb);return;
   }
  }
  setPeriod(next);
  if(next==="all"){setFrom("");setTo("");emit("","");return;}
  if(next==="custom"){emit(from,to);return;}
  const now=new Date(),start=new Date(now),end=new Date(now);
  if(next==="week"){const day=(now.getDay()+6)%7;start.setDate(now.getDate()-day);}
  if(next==="month")start.setDate(1);
  if(next==="year"){start.setMonth(0,1);}
  const a=localDateString(start),b=localDateString(end);setFrom(a);setTo(b);emit(a,b);
 }
 function update(a:string,b:string){setFrom(a);setTo(b);emit(a,b);}
 const periodLabel=period==="all"?(ar?"كل الفترة":"All time"):period==="custom"&&from&&to?`${from} — ${to}`:period==="custom"?(ar?"فترة مخصصة":"Custom period"):period==="year"?(ar?"السنة":"Year"):period==="month"?(ar?"الشهر":"Month"):period==="week"?(ar?"الأسبوع":"Week"):(ar?"اليوم":"Today");
 return <div className="erp-period-filter" dir="ltr">
  <div className="erp-period-compact">
  {onExport&&<button type="button" className="catalog-button export-excel-button" disabled={exportDisabled} title={exportTitle} onClick={onExport}><FileSpreadsheet size={15}/>{ar?"تصدير Excel":"Export Excel"}</button>}
  {afterExport}
  <button type="button" className={`catalog-button erp-period-toggle${open?" selected":""}`} aria-expanded={open} onClick={()=>setOpen(v=>!v)}>{ar?"الفترة":"Period"}: {periodLabel}</button>
  {onClearAll&&<button type="button" className="catalog-button clear-filters-button" onClick={onClearAll}>{clearAllLabel||(ar?"مسح الفلاتر":"Clear filters")}</button>}
  </div>
  {open&&<div className="erp-period-panel">
  <div className="erp-period-bar">
  {!hideClear&&<button type="button" className={period==="all"?"catalog-button selected clear-filters-button":"catalog-button clear-filters-button"} onClick={()=>choose("all")}>{ar?"مسح الفترة":"Clear period"}</button>}
  <button type="button" className={period==="custom"?"selected":""} onClick={()=>choose("custom")}>{ar?"تحديد الفترة":"Select period"}</button>
  <button type="button" className={period==="year"?"selected":""} onClick={()=>choose("year")} title={ar?"اضغط مرة أخرى للسنة السابقة":"Click again for the previous year"}>{ar?"السنة":"Year"}</button>
  <button type="button" className={period==="month"?"selected":""} onClick={()=>choose("month")} title={ar?"اضغط مرة أخرى للشهر السابق":"Click again for the previous month"}>{ar?"الشهر":"Month"}</button>
  <button type="button" className={period==="week"?"selected":""} onClick={()=>choose("week")} title={ar?"اضغط مرة أخرى للأسبوع السابق":"Click again for the previous week"}>{ar?"الأسبوع":"Week"}</button>
  <button type="button" className={period==="today"?"selected":""} onClick={()=>choose("today")} title={ar?"اضغط مرة أخرى لليوم السابق":"Click again for the previous day"}>{ar?"اليوم":"Today"}</button>
  </div>
  {period==="custom"&&<><div className="erp-period-dates"><label dir={ar?"rtl":"ltr"}>{ar?"من":"From"}<DateInput type="date" value={from} onChange={e=>update(e.target.value,to)}/></label><label dir={ar?"rtl":"ltr"}>{ar?"إلى":"To"}<DateInput type="date" value={to} min={from||undefined} onChange={e=>update(from,e.target.value)}/></label></div>{invalidRange&&<div className="auth-message error" role="alert">{ar?"تاريخ «إلى» يجب أن يكون في نفس يوم «من» أو بعده.":"The end date must be on or after the start date."}</div>}</>}
  </div>}
 </div>;
}
