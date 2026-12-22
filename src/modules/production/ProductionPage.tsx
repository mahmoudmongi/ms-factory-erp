import { lazy, Suspense } from "react";
import type { Language } from "../../i18n";

const InternalProductionPage = lazy(() => import("./InternalProductionPage"));
const SubcontractingPage = lazy(() => import("./SubcontractingPage"));
const QualityPage = lazy(() => import("./QualityPage"));

type Kind="inHouse"|"subcontracting"|"quality";

export default function ProductionPage({language,kind,canWrite=false,createOnly=false,isActive=true,initialOrderId="",initialJobId="",compactLayout=true,onOrderOpened,onJobOpened}:{language:Language;kind:Kind;canWrite?:boolean;createOnly?:boolean;isActive?:boolean;initialOrderId?:string;initialJobId?:string;compactLayout?:boolean;onOrderOpened?:()=>void;onJobOpened?:()=>void}){
 const fallback=<div className="page-loading"><span>{language==="ar"?"جارٍ تجهيز الصفحة…":"Preparing page…"}</span><span className="page-loading-bar"><i/></span></div>;
 return kind==="quality" ? <Suspense fallback={fallback}><QualityPage language={language} isActive={isActive}/></Suspense> : kind==="inHouse"
  ? <Suspense fallback={fallback}><InternalProductionPage language={language} canWrite={canWrite} createOnly={createOnly} isActive={isActive} initialOrderId={initialOrderId} onOrderOpened={onOrderOpened}/></Suspense>
  : <Suspense fallback={fallback}><SubcontractingPage language={language} canWrite={canWrite} compactLayout={compactLayout} isActive={isActive} initialJobId={initialJobId} onJobOpened={onJobOpened}/></Suspense>;
}
