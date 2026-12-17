import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useNavigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import Layout from './components/Layout';
import WelcomeGate from './components/WelcomeGate';
import {
  hasOAuthCallbackParams,
  isGateVerified,
  markGateVerified,
  shouldBypassWelcomeGate,
} from './lib/welcomeGateUtils';
import { isNativeAndroid, isPluginAvailable } from './lib/nativePlatform';
import { initNativePushListeners, syncRegisteredPushToken } from './lib/nativePush';
import { sanitizeInternalDeepLink } from './lib/pushUtils';
import { isSupabaseConfigured, supabase } from './lib/supabase';

const MapaPage = lazy(() => import('./pages/MapaPage'));
const TurnosPage = lazy(() => import('./pages/TurnosPage'));
const NoticiasPage = lazy(() => import('./pages/NoticiasPage'));
const DirectorioPage = lazy(() => import('./pages/DirectorioPage'));
const PerfilPage = lazy(() => import('./pages/PerfilPage'));
const ModeradorPage = lazy(() => import('./pages/ModeradorPage'));
const DescargaAppPage = lazy(() => import('./pages/DescargaAppPage'));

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

function NativeAppBridge() {
  const navigate = useNavigate();
  const { user, loading } = useAuth();
  const [pendingPushUrl, setPendingPushUrl] = useState(null);
  const userIdRef = useRef(null);
  userIdRef.current = user?.id || null;

  useEffect(() => {
    if (!isNativeAndroid()) return undefined;

    let active = true;
    let removePushListeners = null;
    let appUrlHandle = null;

    initNativePushListeners({
      getUserId: () => userIdRef.current,
      onForegroundNotification: (notif) => {
        window.dispatchEvent(new CustomEvent('comuna-native-push-foreground', { detail: notif }));
      },
      onDeepLink: (url) => {
        if (active) {
          setPendingPushUrl(sanitizeInternalDeepLink(url));
        }
      },
    }).then((cleanup) => {
      if (!active) {
        cleanup?.();
      } else {
        removePushListeners = cleanup;
      }
    });

    if (isPluginAvailable('App')) {
      import('@capacitor/app')
        .then(({ App }) => {
          if (!active) return null;
          return App.addListener('appUrlOpen', async ({ url }) => {
            const rawUrl = String(url || '').trim();
            if (!rawUrl) return;

            if (rawUrl.toLowerCase().startsWith('comunarider://auth-callback')) {
              if (isPluginAvailable('Browser')) {
                import('@capacitor/browser')
                  .then(({ Browser }) => Browser.close())
                  .catch(() => {});
              }
              try {
                const parsed = new URL(rawUrl);
                const code = parsed.searchParams.get('code');
                if (code && isSupabaseConfigured) {
                  await supabase.auth.exchangeCodeForSession(code);
                } else if (parsed.hash && isSupabaseConfigured) {
                  const hashParams = new URLSearchParams(parsed.hash.replace(/^#/, ''));
                  const accessToken = hashParams.get('access_token');
                  const refreshToken = hashParams.get('refresh_token');
                  if (accessToken && refreshToken) {
                    await supabase.auth.setSession({
                      access_token: accessToken,
                      refresh_token: refreshToken,
                    });
                  }
                }
              } catch (err) {
                console.warn('[Comuna Rider] Error procesando callback OAuth nativo:', err);
              }
              markGateVerified();
              navigate('/perfil', { replace: true });
              return;
            }

            if (/^https:\/\/comunarider\.vercel\.app/i.test(rawUrl)) {
              setPendingPushUrl(sanitizeInternalDeepLink(rawUrl));
            }
          });
        })
        .then((handle) => {
          if (!active) {
            handle?.remove?.();
          } else {
            appUrlHandle = handle;
          }
        })
        .catch(() => {});
    }

    return () => {
      active = false;
      removePushListeners?.();
      appUrlHandle?.remove?.();
    };
  }, [navigate]);

  useEffect(() => {
    if (!loading && pendingPushUrl) {
      const target = pendingPushUrl;
      setPendingPushUrl(null);
      navigate(target);
    }
  }, [loading, pendingPushUrl, navigate]);

  useEffect(() => {
    if (!loading && user?.id && isNativeAndroid()) {
      syncRegisteredPushToken(user.id);
    }
  }, [loading, user?.id]);

  return null;
}

export default function App() {
  const [gatePassed, setGatePassed] = useState(() => {
    if (typeof window === 'undefined') return false;
    return (
      shouldBypassWelcomeGate(window.location, { isNative: isNativeAndroid() }) ||
      isGateVerified()
    );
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
        <NativeAppBridge />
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
              <Route path="app" element={<DescargaAppPage />} />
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
