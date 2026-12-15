import React, { Suspense, lazy, useEffect, useState } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import Layout from './components/Layout';
import WelcomeGate from './components/WelcomeGate';
import {
  hasOAuthCallbackParams,
  isGateVerified,
  markGateVerified,
} from './lib/welcomeGateUtils';

const MapaPage = lazy(() => import('./pages/MapaPage'));
const TurnosPage = lazy(() => import('./pages/TurnosPage'));
const NoticiasPage = lazy(() => import('./pages/NoticiasPage'));
const DirectorioPage = lazy(() => import('./pages/DirectorioPage'));
const PerfilPage = lazy(() => import('./pages/PerfilPage'));
const ModeradorPage = lazy(() => import('./pages/ModeradorPage'));

function RouteLoader() {
  return (
    <div className="flex flex-col items-center justify-center py-20 gap-2 text-secondary">
      <span className="material-symbols-outlined text-3xl text-primary animate-spin">
        progress_activity
      </span>
      <span className="font-body-sm text-body-sm font-semibold">Cargando pantalla...</span>
    </div>
  );
}

function CadeteOnlyRoute({ children }) {
  const { canUseCadeteTools, loading } = useAuth();
  if (loading) return null;
  if (!canUseCadeteTools) {
    return <Navigate to="/perfil" replace />;
  }
  return children;
}

function AdminOnlyRoute({ children }) {
  const { isAdmin, loading } = useAuth();
  if (loading) return null;
  if (!isAdmin) {
    return <Navigate to="/perfil" replace />;
  }
  return children;
}

export default function App() {
  const [gatePassed, setGatePassed] = useState(() => {
    if (typeof window === 'undefined') return false;
    return hasOAuthCallbackParams(window.location) || isGateVerified();
  });

  useEffect(() => {
    if (typeof window !== 'undefined' && hasOAuthCallbackParams(window.location)) {
      markGateVerified();
    }
  }, []);

  if (!gatePassed) {
    return <WelcomeGate onVerified={() => setGatePassed(true)} />;
  }

  return (
    <AuthProvider>
      <BrowserRouter>
        <Suspense fallback={<RouteLoader />}>
          <Routes>
            <Route path="/" element={<Layout />}>
              <Route index element={<MapaPage />} />
              <Route path="mapa" element={<Navigate to="/" replace />} />
              <Route
                path="turnos"
                element={
                  <CadeteOnlyRoute>
                    <TurnosPage />
                  </CadeteOnlyRoute>
                }
              />
              <Route
                path="novedades"
                element={
                  <CadeteOnlyRoute>
                    <NoticiasPage />
                  </CadeteOnlyRoute>
                }
              />
              <Route path="noticias" element={<Navigate to="/novedades" replace />} />
              <Route path="calculadora" element={<Navigate to="/novedades" replace />} />
              <Route
                path="directorio"
                element={
                  <CadeteOnlyRoute>
                    <DirectorioPage />
                  </CadeteOnlyRoute>
                }
              />
              <Route path="perfil" element={<PerfilPage />} />
              <Route
                path="moderador"
                element={
                  <AdminOnlyRoute>
                    <ModeradorPage />
                  </AdminOnlyRoute>
                }
              />
              {/* Fallback */}
              <Route path="*" element={<Navigate to="/" replace />} />
            </Route>
          </Routes>
        </Suspense>
      </BrowserRouter>
    </AuthProvider>
  );
}
