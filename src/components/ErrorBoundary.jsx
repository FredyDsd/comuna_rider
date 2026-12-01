import React from 'react';
import { logClientError } from '../lib/errorUtils';

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      errorMessage: String(error?.message || 'Error inesperado de pantalla.'),
    };
  }

  componentDidCatch(error, errorInfo) {
    logClientError({
      scope: 'react.error_boundary',
      error,
      route: typeof window !== 'undefined' ? window.location.pathname : '/',
      meta: errorInfo?.componentStack?.slice(0, 600) || null,
    });
  }

  handleRetry = () => {
    this.setState({ hasError: false, errorMessage: '' });
    window.location.reload();
  };

  handleResetCache = async () => {
    try {
      const keysToClear = [];
      for (let i = 0; i < localStorage.length; i += 1) {
        const k = localStorage.key(i);
        if (k && k.startsWith('comuna_rider_')) {
          keysToClear.push(k);
        }
      }
      keysToClear.forEach((k) => localStorage.removeItem(k));
      sessionStorage.clear();

      if ('caches' in window) {
        const names = await caches.keys();
        await Promise.all(names.map((n) => caches.delete(n)));
      }
    } catch {
      // Ignora fallos de limpieza en modo privado
    }
    window.location.href = '/';
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen bg-surface flex items-center justify-center p-5">
        <div className="w-full max-w-sm bg-surface-container-lowest rounded-3xl p-6 shadow-xl border border-surface-container text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-error-container text-error flex items-center justify-center mx-auto">
            <span className="material-symbols-outlined text-3xl">warning</span>
          </div>
          <div className="space-y-1">
            <h1 className="font-headline-md text-headline-md text-on-surface font-extrabold">
              Algo salió mal en la pantalla
            </h1>
            <p className="font-body-sm text-body-sm text-secondary">
              Podés reintentar o limpiar el caché local si la app se actualizó recién.
            </p>
          </div>
          <div className="flex flex-col gap-2 pt-1">
            <button
              type="button"
              onClick={this.handleRetry}
              className="w-full h-11 rounded-full bg-primary-container text-on-primary-container font-label-md text-label-md font-extrabold shadow-sm active:scale-95"
            >
              Reintentar ahora
            </button>
            <button
              type="button"
              onClick={this.handleResetCache}
              className="w-full h-11 rounded-full bg-surface-container text-on-surface font-label-md text-label-md font-bold active:scale-95"
            >
              Limpiar caché temporal
            </button>
          </div>
        </div>
      </div>
    );
  }
}
