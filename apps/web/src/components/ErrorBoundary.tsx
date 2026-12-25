import React from "react";
import { translateNow } from "@openreel/i18n/translate";
import { noteError, noteProblem, openProblemReport } from "../services/problem-log";
import "./problem-report/problem-report.css";


interface ErrorBoundaryProps {
  children: React.ReactNode;
  fallback?: React.ReactNode;
  onError?: (error: Error, errorInfo: React.ErrorInfo) => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends React.Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
    console.error("[ErrorBoundary] Component error:", error, errorInfo);
    noteProblem("crash");
    noteError(error);
    this.props.onError?.(error, errorInfo);
  }

  handleRetry = (): void => {
    this.setState({ hasError: false, error: null });
  };

  render(): React.ReactNode {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback;
      }

      return (
        <div role="alert" className="cb-crash-part">
          <p>{translateNow("This part stopped working. Your video is still here.")}</p>
          <div className="cb-crash-row">
            <button type="button" onClick={this.handleRetry}>{translateNow("Try again")}</button>
            <button type="button" data-quiet onClick={openProblemReport}>{translateNow("Something wrong?")}</button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

interface PanelErrorBoundaryProps {
  name: string;
  children: React.ReactNode;
  /** For overlays mounted outside a panel slot, where the message would disturb layout. */
  silent?: boolean;
}

export const PanelErrorBoundary: React.FC<PanelErrorBoundaryProps> = ({
  name,
  children,
  silent,
}) => (
  <ErrorBoundary
    fallback={
      silent ? <></> : <div role="alert" className="cb-crash-part">
        <p>{translateNow("{name} stopped working. Reload the page to get it back.", { name: translateNow(name) })}</p>
        <div className="cb-crash-row"><button type="button" data-quiet onClick={openProblemReport}>{translateNow("Something wrong?")}</button></div>
      </div>
    }
  >
    {children}
  </ErrorBoundary>
);
