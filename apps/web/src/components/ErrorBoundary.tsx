// Catches a screen that fails to draw, so the app shows a calm message with the error instead of a
// blank page. It resets when the address changes, so moving to another screen recovers.

import { Component, type ReactNode } from "react";

export class ErrorBoundary extends Component<{ children: ReactNode; resetKey: string }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error(error);
  }

  componentDidUpdate(prev: { resetKey: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="page" role="alert" style={{ justifyContent: "center", alignItems: "flex-start", gap: 16, maxWidth: 640 }}>
        <p className="serif" style={{ margin: 0, fontSize: 24 }}>This screen couldn’t be drawn.</p>
        <p className="quiet" style={{ margin: 0, fontSize: 14, overflowWrap: "anywhere" }}>{error.message || String(error)}</p>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" className="btn primary" onClick={() => location.reload()}>Reload</button>
          <button type="button" className="btn" onClick={() => { history.pushState(null, "", "/"); this.setState({ error: null }); dispatchEvent(new PopStateEvent("popstate")); }}>Go to Today</button>
        </div>
      </div>
    );
  }
}
