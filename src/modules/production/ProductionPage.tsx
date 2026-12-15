import type { Language } from "../../i18n";
import InternalProductionPage from "./InternalProductionPage";
import SubcontractingPage from "./SubcontractingPage";
import QualityPage from "./QualityPage";

type Kind="inHouse"|"subcontracting"|"quality";

export default function ProductionPage({language,kind,canWrite=false,isActive=true}:{language:Language;kind:Kind;canWrite?:boolean;isActive?:boolean}){
 return kind==="quality" ? <QualityPage language={language} isActive={isActive}/> : kind==="inHouse"
  ? <InternalProductionPage language={language} canWrite={canWrite} isActive={isActive}/>
  : <SubcontractingPage language={language} canWrite={canWrite} isActive={isActive}/>;
}
