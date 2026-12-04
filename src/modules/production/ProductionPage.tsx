import type { Language } from "../../i18n";
import InternalProductionPage from "./InternalProductionPage";
import SubcontractingPage from "./SubcontractingPage";

type Kind="inHouse"|"subcontracting";

export default function ProductionPage({language,kind}:{language:Language;kind:Kind}){
 return kind==="inHouse"
  ? <InternalProductionPage language={language}/>
  : <SubcontractingPage language={language}/>;
}
