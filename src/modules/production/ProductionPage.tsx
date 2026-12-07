import type { Language } from "../../i18n";
import InternalProductionPage from "./InternalProductionPage";
import SubcontractingPage from "./SubcontractingPage";
import QualityPage from "./QualityPage";

type Kind="inHouse"|"subcontracting"|"quality";

export default function ProductionPage({language,kind}:{language:Language;kind:Kind}){
 return kind==="quality" ? <QualityPage language={language}/> : kind==="inHouse"
  ? <InternalProductionPage language={language}/>
  : <SubcontractingPage language={language}/>;
}
