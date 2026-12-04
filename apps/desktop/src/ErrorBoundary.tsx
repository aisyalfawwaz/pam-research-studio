import { Component } from "react";
import type { ErrorInfo, ReactNode } from "react";

interface Props {
  label?: string;
  children: ReactNode;
}

interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[PAM Studio boundary: ${this.props.label || "view"}]`, error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="error-boundary-panel" role="alert">
        <h3>
          {this.props.label
            ? `${this.props.label} encountered a rendering error`
            : "Workspace view encountered an error"}
        </h3>
        <p>
          Saved project data and scientific runs remain intact. Reset this panel
          to continue working.
        </p>
        <pre>{this.state.error.message}</pre>
        <button
          type="button"
          className="default-button"
          onClick={() => this.setState({ error: null })}
        >
          Recover view
        </button>
      </div>
    );
  }
}
