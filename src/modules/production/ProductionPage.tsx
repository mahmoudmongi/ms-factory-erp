import type { Language } from "../../i18n";
import InternalProductionPage from "./InternalProductionPage";
import SubcontractingPage from "./SubcontractingPage";
import QualityPage from "./QualityPage";

type Kind="inHouse"|"subcontracting"|"quality";

export default function ProductionPage({language,kind,isActive=true}:{language:Language;kind:Kind;isActive?:boolean}){
 return kind==="quality" ? <QualityPage language={language} isActive={isActive}/> : kind==="inHouse"
  ? <InternalProductionPage language={language} isActive={isActive}/>
  : <SubcontractingPage language={language} isActive={isActive}/>;
}
