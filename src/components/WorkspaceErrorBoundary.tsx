import { Component, type ErrorInfo, type ReactNode } from "react";
import type { Language } from "../i18n";
import { getDatabaseError } from "../lib/erp";
import { classifyError, logAppError } from "../lib/errorLog";

type Props = { title: string; language: Language; children: ReactNode };
type State = { error: Error | null };

export default class WorkspaceErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[MS Factory ERP] ${this.props.title} workspace crashed`, error, info.componentStack);
    void logAppError(error, "react-boundary", { title: this.props.title, componentStack: info.componentStack });
  }

  render() {
    const { error } = this.state;
    const ar = this.props.language === "ar";
    const chunkLoadFailed = !!error && classifyError(error.message).category === "chunk-load";
    if (error) {
      return <section className="module-panel" role="alert" aria-live="assertive">
        <div className="auth-message error">
          <strong>{ar ? `حدث خطأ أثناء فتح قسم ${this.props.title}` : `The ${this.props.title} section encountered an error`}</strong>
          <p>{getDatabaseError(error,this.props.language)}</p>
        </div>
        <button type="button" className="catalog-button" onClick={() => chunkLoadFailed ? window.location.reload() : this.setState({ error: null })}>
          {chunkLoadFailed ? (ar ? "إعادة تحميل التطبيق" : "Reload app") : (ar ? "إعادة المحاولة" : "Try again")}
        </button>
      </section>;
    }
    return this.props.children;
  }
}
