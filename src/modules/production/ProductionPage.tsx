import type { Language } from "../../i18n";
import InternalProductionPage from "./InternalProductionPage";
import SubcontractingPage from "./SubcontractingPage";
import QualityPage from "./QualityPage";

type Kind="inHouse"|"subcontracting"|"quality";

export default function ProductionPage({language,kind,canWrite=true}:{language:Language;kind:Kind;canWrite?:boolean}){
 return kind==="quality" ? <QualityPage language={language} canWrite={canWrite}/> : kind==="inHouse"
  ? <InternalProductionPage language={language}/>
  : <SubcontractingPage language={language}/>;
}
