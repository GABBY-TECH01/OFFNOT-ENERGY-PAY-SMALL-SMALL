import React from 'react';
import { AlertTriangle, Home, RefreshCw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || '',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    if (import.meta.env.DEV) {
      console.error('OFFNOT ENERGY display recovery triggered:', error, info);
    }
  }

  render() {
    if (this.state.hasError) {
      let friendly =
        'We encountered a temporary display issue while updating this page. Please refresh or return to the homepage.';
      if (
        this.state.message.includes('Failed to fetch dynamically imported module') ||
        this.state.message.includes('Importing a module script failed')
      ) {
        friendly =
          'A newer version of this page is available or your connection was interrupted briefly. Please reload to continue.';
      }
      try {
        const parsed = JSON.parse(this.state.message);
        if (parsed?.error) {
          friendly =
            'Your session or request could not be completed. Please sign in again or refresh the page.';
        }
      } catch {
        // Keep calm user-facing copy without exposing developer traces
      }

      return (
        <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 shadow-sm text-center">
            <div className="w-12 h-12 rounded-full bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-400 flex items-center justify-center mx-auto mb-4">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100 mb-2">
              Page Refresh Needed
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 mb-6 leading-relaxed">
              {friendly}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => {
                  try {
                    sessionStorage.removeItem('offnot_chunk_reload_at_v1');
                  } catch {
                    // ignore
                  }
                  window.location.reload();
                }}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-emerald-700 text-white text-sm font-semibold hover:bg-emerald-800 transition-colors cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
                Reload Page
              </button>
              <button
                type="button"
                onClick={() => {
                  try {
                    sessionStorage.removeItem('offnot_nav_state_v1');
                    sessionStorage.removeItem('offnot_admin_tab_v1');
                    sessionStorage.removeItem('offnot_chunk_reload_at_v1');
                  } catch {
                    // ignore
                  }
                  this.setState({ hasError: false, message: '' });
                  window.location.href = '/';
                }}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-sm font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <Home className="w-4 h-4" />
                Go to Home
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
