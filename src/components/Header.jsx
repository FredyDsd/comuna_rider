import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import {
  getNotificationPermission,
  getNotificationPrefs,
  saveNotificationPrefs,
  requestBrowserNotificationPermission,
  showBrowserNotification,
} from '../lib/browserNotifications';
import {
  DEFAULT_NOTIFICATION_PREFS,
  SCHEDULE_PRESETS,
  getSchedulePresetId,
  loadUserNotificationPrefs,
  upsertUserNotificationPrefs,
} from '../lib/pushUtils';
import {
  isIosSafari,
  isNativeAndroid,
  isStandalonePwa,
} from '../lib/nativePlatform';
import {
  checkNativePushPermission,
  requestAndRegisterNativePush,
} from '../lib/nativePush';
import { useModalBackHandler } from '../lib/useModalBackHandler';

export default function Header({ title = 'Cadetes Jujuy' }) {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, profile, roleInfo, canUseCadeteTools, isAdmin, isSuperAdmin } = useAuth();

  const nativeAndroid = isNativeAndroid();
  const iosSafari = isIosSafari();

  const [isNotifModalOpen, setIsNotifModalOpen] = useState(false);
  const [isInstallModalOpen, setIsInstallModalOpen] = useState(false);
  const [deferredInstallPrompt, setDeferredInstallPrompt] = useState(null);
  const [isStandalone, setIsStandalone] = useState(() => isStandalonePwa());

  const [notifPermission, setNotifPermission] = useState(() => getNotificationPermission());
  const [nativePermission, setNativePermission] = useState('prompt');
  const [notifPrefs, setNotifPrefs] = useState(() => getNotificationPrefs());
  const [serverPrefs, setServerPrefs] = useState(() => ({ ...DEFAULT_NOTIFICATION_PREFS }));
  const [savingServerPrefs, setSavingServerPrefs] = useState(false);
  const [notifFeedback, setNotifFeedback] = useState(null);
  const [installFeedback, setInstallFeedback] = useState('');
  const [requestingNotif, setRequestingNotif] = useState(false);

  const syncNotifState = useCallback(async () => {
    setNotifPermission(getNotificationPermission());
    setNotifPrefs(getNotificationPrefs());
    if (nativeAndroid) {
      const perm = await checkNativePushPermission();
      setNativePermission(perm);
    }
  }, [nativeAndroid]);

  const refreshServerPrefs = useCallback(async () => {
    if (!user?.id || !isSupabaseConfigured) return;
    const res = await loadUserNotificationPrefs(supabase, user.id);
    setServerPrefs(res.prefs);
  }, [user?.id]);

  useEffect(() => {
    syncNotifState();
    const handlePrefsChange = (e) => {
      if (e?.detail) {
        setNotifPrefs(e.detail);
      } else {
        setNotifPrefs(getNotificationPrefs());
      }
      setNotifPermission(getNotificationPermission());
    };
    window.addEventListener('comuna-notif-prefs-changed', handlePrefsChange);
    window.addEventListener('focus', syncNotifState);
    return () => {
      window.removeEventListener('comuna-notif-prefs-changed', handlePrefsChange);
      window.removeEventListener('focus', syncNotifState);
    };
  }, [syncNotifState]);

  useEffect(() => {
    refreshServerPrefs();
  }, [refreshServerPrefs]);

  useEffect(() => {
    if (nativeAndroid) return undefined;

    const handleBeforeInstallPrompt = (e) => {
      e.preventDefault();
      setDeferredInstallPrompt(e);
    };
    const handleAppInstalled = () => {
      setDeferredInstallPrompt(null);
      setIsStandalone(true);
      setIsInstallModalOpen(false);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, [nativeAndroid]);

  const closeNotifModal = useCallback(() => {
    setIsNotifModalOpen(false);
    setNotifFeedback(null);
  }, []);

  const closeInstallModal = useCallback(() => {
    setIsInstallModalOpen(false);
    setInstallFeedback('');
  }, []);

  useModalBackHandler(isNotifModalOpen, closeNotifModal);
  useModalBackHandler(isInstallModalOpen, closeInstallModal);

  const isWebNotifActive =
    !nativeAndroid &&
    notifPermission === 'granted' &&
    notifPrefs.enabled &&
    (notifPrefs.controles || (canUseCadeteTools && notifPrefs.sos));

  const isNativeNotifActive =
    nativeAndroid &&
    Boolean(user?.id) &&
    nativePermission === 'granted' &&
    (serverPrefs.controles_enabled ||
      (canUseCadeteTools &&
        (serverPrefs.sos_enabled ||
          serverPrefs.announcements_enabled ||
          serverPrefs.shifts_enabled ||
          serverPrefs.feria_enabled)));

  const isNotifActive = nativeAndroid ? isNativeNotifActive : isWebNotifActive;
  const activePermissionState = nativeAndroid ? nativePermission : notifPermission;

  const handleOpenNotifModal = async () => {
    setNotifFeedback(null);
    setIsNotifModalOpen(true);
    await syncNotifState();
    await refreshServerPrefs();
  };

  const handleRequestPermission = async () => {
    if (requestingNotif) return;
    setRequestingNotif(true);
    setNotifFeedback(null);
    try {
      if (nativeAndroid) {
        const res = await requestAndRegisterNativePush({
          promptIfNeeded: true,
          isAuthenticated: Boolean(user?.id),
        });
        await syncNotifState();
        setNotifFeedback({ type: res.ok ? 'ok' : 'warn', text: res.message });
      } else {
        const res = await requestBrowserNotificationPermission();
        await syncNotifState();
        setNotifFeedback({ type: res.ok ? 'ok' : 'warn', text: res.message });
        if (res.ok) {
          await showBrowserNotification(
            {
              title: '🔔 Notificaciones activadas',
              body: canUseCadeteTools
                ? 'Vas a recibir alertas de controles y SOS en Jujuy.'
                : 'Vas a recibir alertas de controles en Jujuy.',
              tag: 'comuna-notif-enabled',
              url: '/',
            },
            { onNavigate: (url) => navigate(url) }
          );
        }
      }
    } finally {
      setRequestingNotif(false);
    }
  };

  const handleTestNotification = async () => {
    const sent = await showBrowserNotification(
      {
        title: '🔔 Prueba de notificación',
        body: canUseCadeteTools
          ? 'Así te avisaremos cuando haya un nuevo control o alerta SOS.'
          : 'Así te avisaremos cuando haya un nuevo control en Jujuy.',
        tag: 'comuna-notif-test',
        url: '/?layer=controles',
      },
      { onNavigate: (url) => navigate(url) }
    );
    setNotifFeedback(
      sent
        ? { type: 'ok', text: 'Notificación de prueba enviada.' }
        : { type: 'warn', text: 'No se pudo mostrar la notificación en este navegador.' }
    );
  };

  const handleUpdateServerPref = async (patch) => {
    const nextLocal = { ...serverPrefs, ...patch };
    setServerPrefs(nextLocal);

    if (!nativeAndroid) {
      const localBrowserPatch = {};
      if ('controles_enabled' in patch) localBrowserPatch.controles = patch.controles_enabled;
      if ('sos_enabled' in patch) localBrowserPatch.sos = patch.sos_enabled;
      if (Object.keys(localBrowserPatch).length > 0) {
        saveNotificationPrefs(localBrowserPatch);
      }
    }

    if (!user?.id || !isSupabaseConfigured) return;

    setSavingServerPrefs(true);
    const res = await upsertUserNotificationPrefs(supabase, user.id, nextLocal);
    setSavingServerPrefs(false);
    setServerPrefs(res.prefs);

    if (!res.synced && res.error) {
      setNotifFeedback({
        type: 'warn',
        text: 'No pudimos guardar en la nube. Verificá tu conexión e intentá otra vez.',
      });
    }
  };

  const handleTriggerPwaInstall = async () => {
    if (!deferredInstallPrompt) return;
    try {
      await deferredInstallPrompt.prompt();
      const choice = await deferredInstallPrompt.userChoice;
      if (choice?.outcome === 'accepted') {
        setInstallFeedback('Instalando acceso rápido en tu inicio...');
      }
    } catch {
      setInstallFeedback('Usá el menú del navegador (⋮) y elegí "Instalar aplicación".');
    } finally {
      setDeferredInstallPrompt(null);
    }
  };

  const initials = profile?.full_name
    ? profile.full_name
        .split(' ')
        .map((n) => n[0])
        .join('')
        .slice(0, 2)
        .toUpperCase()
    : user?.email
    ? user.email.slice(0, 2).toUpperCase()
    : 'CR';

  const isOnline = !user || profile?.status !== 'paused';
  const isOnProfile = location.pathname === '/perfil';
  const isPendingVerification = profile?.verification_status === 'pending' && !canUseCadeteTools;
  const safeTitle =
    !canUseCadeteTools &&
    (title === 'Turnos' || title === 'Novedades' || title === 'Feria' || title === 'Directorio')
      ? 'Comuna Jujuy'
      : title;

  const activePresetId = getSchedulePresetId(serverPrefs);
  const showInstallBtn = !nativeAndroid && !isStandalone;

  return (
    <header className="fixed top-0 w-full z-50 bg-primary-container text-on-primary-container pt-safe shadow-[0_1px_8px_rgba(0,0,0,0.08)]">
      <div className="h-16 px-space-md flex items-center justify-between gap-2 max-w-md mx-auto">
        <button
          type="button"
          onClick={() => navigate('/')}
          className="flex items-center gap-space-sm min-w-0 text-left"
        >
          <div className="h-9 w-9 rounded-full bg-white flex items-center justify-center flex-shrink-0 shadow-sm">
            <span className="material-symbols-outlined text-primary text-2xl font-bold">two_wheeler</span>
          </div>
          <div className="flex flex-col min-w-0">
            <div className="flex items-center gap-space-xs">
              <span className="font-label-lg text-label-lg tracking-tight truncate">Cadetes Jujuy</span>
              <span className="px-1.5 py-0.5 rounded-full bg-on-primary-container/20 font-label-sm text-label-sm uppercase tracking-wider font-extrabold flex-shrink-0">
                SSJ
              </span>
            </div>
            <div className="flex items-center gap-1 text-on-primary-container/90">
              <span className="material-symbols-outlined text-xs leading-none">location_on</span>
              <span className="font-body-sm text-body-sm truncate">
                {profile?.zone ? `${profile.zone} • Jujuy` : 'San Salvador de Jujuy'}
              </span>
              <span className="material-symbols-outlined text-xs leading-none">expand_more</span>
            </div>
          </div>
        </button>

        <div className="flex items-center gap-1.5 flex-shrink-0">
          <div className="flex flex-col items-end mr-0.5">
            <span className="font-label-sm text-label-sm font-extrabold uppercase text-on-primary-container/90">
              {safeTitle}
            </span>
            {user ? (
              <span className="inline-flex items-center gap-1 font-label-sm text-label-sm text-tertiary-fixed">
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    isPendingVerification
                      ? 'bg-amber-300 animate-pulse'
                      : isOnline
                      ? 'bg-tertiary-fixed animate-pulse'
                      : 'bg-amber-300'
                  }`}
                ></span>
                {isPendingVerification
                  ? '⏳ Verificación Pendiente'
                  : isSuperAdmin
                  ? 'Super Admin'
                  : isAdmin
                  ? 'Admin'
                  : canUseCadeteTools
                  ? isOnline
                    ? `${roleInfo.name} • En Ruta`
                    : 'En Pausa'
                  : 'Ciudadano'}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 font-label-sm text-label-sm text-on-primary-container/80">
                <span className="w-1.5 h-1.5 rounded-full bg-white/60"></span>
                Ciudadano (N1)
              </span>
            )}
          </div>

          {showInstallBtn && (
            <button
              type="button"
              id="btn-header-install"
              title="Instalar App (Android APK o PWA)"
              aria-label="Instalar App"
              onClick={() => {
                setInstallFeedback('');
                setIsInstallModalOpen(true);
              }}
              className="w-8 h-8 rounded-full bg-on-primary-container/15 hover:bg-on-primary-container/25 flex items-center justify-center transition-transform active:scale-95"
            >
              <span className="material-symbols-outlined text-[19px]">install_mobile</span>
            </button>
          )}

          <button
            type="button"
            id="btn-header-notifications"
            title={
              nativeAndroid
                ? 'Notificaciones Push Android (FCM)'
                : 'Notificaciones (Controles y SOS)'
            }
            aria-label="Configurar notificaciones"
            onClick={handleOpenNotifModal}
            className="relative w-8 h-8 rounded-full bg-on-primary-container/15 hover:bg-on-primary-container/25 flex items-center justify-center transition-transform active:scale-95"
          >
            <span className="material-symbols-outlined text-[19px]">
              {activePermissionState === 'denied'
                ? 'notifications_off'
                : isNotifActive
                ? 'notifications_active'
                : 'notifications'}
            </span>
            {isNotifActive && (
              <span
                aria-hidden="true"
                className="absolute top-1 right-1 w-2 h-2 rounded-full bg-emerald-400 ring-2 ring-primary-container"
              />
            )}
          </button>

          <button
            type="button"
            id="btn-header-profile"
            title="Mi Perfil y Estado del Cadete"
            onClick={() => navigate('/perfil')}
            className={`relative flex items-center justify-center p-0.5 rounded-full ring-2 transition-transform active:scale-95 ${
              isOnProfile ? 'ring-tertiary-fixed scale-105' : 'ring-on-primary-container/40'
            }`}
          >
            {profile?.avatar_url ? (
              <img
                alt="Mi Perfil"
                className="w-8 h-8 rounded-full object-cover"
                src={profile.avatar_url}
              />
            ) : (
              <div className="w-8 h-8 rounded-full bg-surface-container-highest text-on-surface flex items-center justify-center font-bold text-xs uppercase">
                {user ? initials : <span className="material-symbols-outlined text-base text-primary">person</span>}
              </div>
            )}
          </button>
        </div>
      </div>

      {/* MODAL INSTALAR APP (PWA + ANDROID APK) */}
      {isInstallModalOpen && (
        <div
          className="fixed inset-0 z-[185] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={closeInstallModal}
        >
          <div
            className="w-full max-w-md bg-surface-container-lowest text-on-surface rounded-3xl shadow-2xl border border-outline-variant/40 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-primary-container text-on-primary-container px-5 py-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="material-symbols-outlined text-2xl">install_mobile</span>
                <div className="min-w-0">
                  <h2 className="font-headline-md text-headline-md font-extrabold leading-tight">
                    Instalar Comuna Rider
                  </h2>
                  <p className="font-body-sm text-xs opacity-90 truncate">
                    Llevá el mapa y las alertas siempre a mano
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeInstallModal}
                aria-label="Cerrar modal de instalación"
                className="w-8 h-8 rounded-full bg-on-primary-container/15 hover:bg-on-primary-container/25 flex items-center justify-center flex-shrink-0"
              >
                <span className="material-symbols-outlined text-lg">close</span>
              </button>
            </div>

            <div className="p-5 space-y-3.5 max-h-[82dvh] overflow-y-auto">
              {/* Tarjeta APK Android */}
              <div className="p-4 rounded-2xl bg-gradient-to-br from-primary/10 to-primary/5 border border-primary/25 space-y-2.5">
                <div className="flex items-center gap-2">
                  <span className="material-symbols-outlined text-primary text-xl">android</span>
                  <h3 className="font-label-md text-sm font-extrabold text-on-surface">
                    APK Android (Recomendado para motos)
                  </h3>
                </div>
                <p className="text-xs text-secondary leading-relaxed">
                  Recibí alertas <strong>SOS</strong>, <strong>Controles</strong> y{' '}
                  <strong>Avisos</strong> en segundo plano, incluso con la pantalla apagada o usando
                  PedidosYa / Maps encima.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    closeInstallModal();
                    navigate('/app');
                  }}
                  className="w-full min-h-[44px] rounded-full bg-primary text-on-primary font-label-md text-xs font-extrabold flex items-center justify-center gap-1.5 shadow-sm active:scale-95"
                >
                  <span className="material-symbols-outlined text-lg">download</span>
                  <span>Descargar APK Android</span>
                </button>
              </div>

              {/* Tarjeta PWA Web */}
              <div className="p-4 rounded-2xl bg-surface-container-low border border-outline-variant/40 space-y-2.5">
                <div className="flex items-center gap-2">
                  <span className="material-symbols-outlined text-on-surface text-xl">
                    add_to_home_screen
                  </span>
                  <h3 className="font-label-md text-sm font-extrabold text-on-surface">
                    Versión Web Rápida (PWA / iPhone)
                  </h3>
                </div>

                {deferredInstallPrompt ? (
                  <>
                    <p className="text-xs text-secondary">
                      Agregá Comuna Rider a tu pantalla de inicio en 1 toque sin descargar archivos.
                    </p>
                    <button
                      type="button"
                      onClick={handleTriggerPwaInstall}
                      className="w-full min-h-[44px] rounded-full bg-on-surface text-surface font-label-md text-xs font-extrabold flex items-center justify-center gap-1.5 active:scale-95"
                    >
                      <span className="material-symbols-outlined text-lg">install_desktop</span>
                      <span>Instalar acceso rápido</span>
                    </button>
                  </>
                ) : iosSafari ? (
                  <p className="text-xs text-secondary leading-relaxed">
                    En Safari (iPhone/iPad), tocá el icono <strong>Compartir</strong> y luego elegí{' '}
                    <strong>Agregar a inicio</strong>.
                  </p>
                ) : (
                  <p className="text-xs text-secondary leading-relaxed">
                    Abrí el menú del navegador (⋮) y tocá <strong>Instalar aplicación</strong> o{' '}
                    <strong>Agregar a pantalla principal</strong>.
                  </p>
                )}

                {installFeedback && (
                  <p className="text-xs font-semibold text-emerald-800 bg-emerald-500/15 px-3 py-2 rounded-xl">
                    {installFeedback}
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL DE NOTIFICACIONES (ANDROID FCM Y WEB/PWA) */}
      {isNotifModalOpen && (
        <div
          className="fixed inset-0 z-[180] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={closeNotifModal}
        >
          <div
            className="w-full max-w-md bg-surface-container-lowest text-on-surface rounded-3xl shadow-2xl border border-outline-variant/40 overflow-hidden flex flex-col max-h-[88dvh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-primary-container text-on-primary-container px-5 py-4 flex items-center justify-between gap-3 flex-shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="material-symbols-outlined text-2xl">
                  {activePermissionState === 'denied'
                    ? 'notifications_off'
                    : isNotifActive
                    ? 'notifications_active'
                    : 'notifications'}
                </span>
                <div className="min-w-0">
                  <h2 className="font-headline-md text-headline-md font-extrabold leading-tight">
                    {nativeAndroid ? 'Alertas Push Android' : 'Notificaciones'}
                  </h2>
                  <p className="font-body-sm text-xs opacity-90 truncate">
                    {activePermissionState === 'unsupported'
                      ? 'No soportadas en este dispositivo'
                      : activePermissionState === 'denied'
                      ? 'Bloqueadas en el sistema'
                      : activePermissionState === 'granted'
                      ? nativeAndroid
                        ? user?.id
                          ? 'FCM activo en segundo plano'
                          : 'Permiso otorgado • Iniciá sesión para vincular'
                        : notifPrefs.enabled
                        ? 'Activas en este dispositivo'
                        : 'Pausadas por vos'
                      : 'Desactivadas • Tocá para activar'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeNotifModal}
                aria-label="Cerrar panel de notificaciones"
                className="w-8 h-8 rounded-full bg-on-primary-container/15 hover:bg-on-primary-container/25 flex items-center justify-center flex-shrink-0"
              >
                <span className="material-symbols-outlined text-lg">close</span>
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto">
              {/* Estado de permiso del sistema / navegador */}
              {activePermissionState !== 'granted' ? (
                <div className="space-y-3">
                  <p className="font-body-md text-body-md text-secondary">
                    {nativeAndroid
                      ? 'Autorizá las notificaciones del teléfono para enterarte al instante incluso con la pantalla apagada.'
                      : 'Activá los avisos para enterarte al instante mientras tenés la app abierta en segundo plano.'}
                  </p>

                  {activePermissionState === 'denied' && (
                    <div className="p-3 rounded-xl bg-error-container/35 border border-error/25 text-xs text-on-surface">
                      {nativeAndroid ? (
                        <>
                          Android bloqueó el permiso. Abrí <strong>Ajustes → Apps → Comuna Rider</strong>{' '}
                          y activá <strong>Notificaciones</strong>.
                        </>
                      ) : (
                        <>
                          El navegador bloqueó el permiso. Tocá el candado junto a la dirección,
                          cambiá <strong>Notificaciones</strong> a <strong>Permitir</strong> y recargá.
                        </>
                      )}
                    </div>
                  )}

                  {activePermissionState === 'unsupported' && (
                    <div className="p-3 rounded-xl bg-surface-container text-xs text-secondary">
                      En iPhone/iPad (Safari), primero tocá <strong>Compartir → Agregar a inicio</strong>{' '}
                      y abrí la app desde el icono instalado.
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={requestingNotif || activePermissionState === 'unsupported'}
                    onClick={handleRequestPermission}
                    className="w-full h-11 rounded-full bg-primary text-on-primary font-label-md text-label-md font-extrabold flex items-center justify-center gap-2 shadow-sm active:scale-95 disabled:opacity-60"
                  >
                    <span className="material-symbols-outlined text-lg">notifications_active</span>
                    <span>
                      {requestingNotif
                        ? 'Solicitando permiso...'
                        : nativeAndroid
                        ? 'Activar notificaciones push'
                        : 'Activar notificaciones'}
                    </span>
                  </button>
                </div>
              ) : (
                !nativeAndroid && (
                  <div className="flex items-center justify-between p-3 rounded-2xl bg-surface-container-low border border-outline-variant/40">
                    <div>
                      <p className="font-label-md text-label-md font-extrabold text-on-surface">
                        Avisos en este navegador
                      </p>
                      <p className="font-body-sm text-xs text-secondary">
                        {notifPrefs.enabled ? 'Recibiendo avisos en vivo' : 'Avisos pausados'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => saveNotificationPrefs({ enabled: !notifPrefs.enabled })}
                      className={`px-3.5 h-8 rounded-full font-label-sm text-xs font-extrabold transition-colors ${
                        notifPrefs.enabled
                          ? 'bg-emerald-600 text-white'
                          : 'bg-surface-container-highest text-secondary'
                      }`}
                    >
                      {notifPrefs.enabled ? 'Activas' : 'Pausadas'}
                    </button>
                  </div>
                )
              )}

              {/* Categorías y franja horaria (persistidas en BD si hay sesión) */}
              {user?.id ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="font-label-md text-xs font-extrabold uppercase tracking-wider text-secondary">
                      Categorías de alerta
                    </h3>
                    {savingServerPrefs && (
                      <span className="text-[11px] font-semibold text-primary">Guardando...</span>
                    )}
                  </div>

                  <div className="space-y-2">
                    <label className="flex items-center justify-between p-3 rounded-2xl bg-surface-container-low border border-outline-variant/40 cursor-pointer">
                      <div className="flex items-center gap-2.5 pr-3">
                        <span className="material-symbols-outlined text-primary">local_police</span>
                        <div>
                          <span className="font-label-md text-label-md font-bold block text-on-surface">
                            Controles Policiales
                          </span>
                          <span className="font-body-sm text-xs text-secondary">
                            Operativos de tránsito y grúas (Nivel 1+)
                          </span>
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={Boolean(serverPrefs.controles_enabled)}
                        onChange={(e) =>
                          handleUpdateServerPref({ controles_enabled: e.target.checked })
                        }
                        className="w-5 h-5 accent-primary"
                      />
                    </label>

                    {canUseCadeteTools && (
                      <>
                        <label className="flex items-center justify-between p-3 rounded-2xl bg-error-container/15 border border-error/25 cursor-pointer">
                          <div className="flex items-center gap-2.5 pr-3">
                            <span className="material-symbols-outlined text-error">emergency</span>
                            <div>
                              <span className="font-label-md text-label-md font-bold block text-on-surface">
                                Alertas SOS en Vivo
                              </span>
                              <span className="font-body-sm text-xs text-secondary">
                                Sonido prioritario cuando un compañero pide auxilio
                              </span>
                            </div>
                          </div>
                          <input
                            type="checkbox"
                            checked={Boolean(serverPrefs.sos_enabled)}
                            onChange={(e) =>
                              handleUpdateServerPref({ sos_enabled: e.target.checked })
                            }
                            className="w-5 h-5 accent-error"
                          />
                        </label>

                        <label className="flex items-center justify-between p-3 rounded-2xl bg-surface-container-low border border-outline-variant/40 cursor-pointer">
                          <div className="flex items-center gap-2.5 pr-3">
                            <span className="material-symbols-outlined text-primary">campaign</span>
                            <div>
                              <span className="font-label-md text-label-md font-bold block text-on-surface">
                                Avisos Oficiales
                              </span>
                              <span className="font-body-sm text-xs text-secondary">
                                Comunicados importantes de Administración
                              </span>
                            </div>
                          </div>
                          <input
                            type="checkbox"
                            checked={Boolean(serverPrefs.announcements_enabled)}
                            onChange={(e) =>
                              handleUpdateServerPref({ announcements_enabled: e.target.checked })
                            }
                            className="w-5 h-5 accent-primary"
                          />
                        </label>

                        <label className="flex items-center justify-between p-3 rounded-2xl bg-surface-container-low border border-outline-variant/40 cursor-pointer">
                          <div className="flex items-center gap-2.5 pr-3">
                            <span className="material-symbols-outlined text-secondary">
                              calendar_clock
                            </span>
                            <div>
                              <span className="font-label-md text-label-md font-bold block text-on-surface">
                                Turnos Publicados (Mudo)
                              </span>
                              <span className="font-body-sm text-xs text-secondary">
                                Notificación silenciosa cuando ceden o permutan turnos
                              </span>
                            </div>
                          </div>
                          <input
                            type="checkbox"
                            checked={Boolean(serverPrefs.shifts_enabled)}
                            onChange={(e) =>
                              handleUpdateServerPref({ shifts_enabled: e.target.checked })
                            }
                            className="w-5 h-5 accent-primary"
                          />
                        </label>

                        <label className="flex items-center justify-between p-3 rounded-2xl bg-surface-container-low border border-outline-variant/40 cursor-pointer">
                          <div className="flex items-center gap-2.5 pr-3">
                            <span className="material-symbols-outlined text-secondary">
                              storefront
                            </span>
                            <div>
                              <span className="font-label-md text-label-md font-bold block text-on-surface">
                                Feria «Mulitas emprendedoras» (Mudo)
                              </span>
                              <span className="font-body-sm text-xs text-secondary">
                                Notificación silenciosa de nuevas publicaciones
                              </span>
                            </div>
                          </div>
                          <input
                            type="checkbox"
                            checked={Boolean(serverPrefs.feria_enabled)}
                            onChange={(e) =>
                              handleUpdateServerPref({ feria_enabled: e.target.checked })
                            }
                            className="w-5 h-5 accent-primary"
                          />
                        </label>
                      </>
                    )}
                  </div>

                  {/* Selector de franja horaria (hora Jujuy UTC-3) */}
                  <div className="p-3 rounded-2xl bg-surface-container-low border border-outline-variant/40 space-y-2.5">
                    <div>
                      <p className="font-label-md text-xs font-extrabold text-on-surface">
                        Horario de alertas (hora Jujuy)
                      </p>
                      <p className="text-[11px] text-secondary">
                        Fuera de este horario se activa el descanso nocturno automático.
                      </p>
                    </div>

                    <div className="grid grid-cols-3 gap-1.5">
                      {SCHEDULE_PRESETS.map((preset) => {
                        const selected = activePresetId === preset.id;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() =>
                              handleUpdateServerPref({
                                quiet_hours_enabled: preset.quiet_hours_enabled,
                                active_from_hour: preset.active_from_hour,
                                active_to_hour: preset.active_to_hour,
                              })
                            }
                            className={`px-2 py-2 rounded-xl text-[11px] font-extrabold border transition-colors ${
                              selected
                                ? 'bg-primary text-on-primary border-primary shadow-xs'
                                : 'bg-surface-container-lowest text-on-surface border-outline-variant/40 hover:bg-surface-container'
                            }`}
                          >
                            {preset.label}
                          </button>
                        );
                      })}
                    </div>

                    {serverPrefs.quiet_hours_enabled && canUseCadeteTools && (
                      <label className="flex items-center justify-between pt-2 border-t border-outline-variant/30 cursor-pointer">
                        <span className="text-xs font-bold text-on-surface pr-3">
                          Recibir SOS también de madrugada
                        </span>
                        <input
                          type="checkbox"
                          checked={Boolean(serverPrefs.sos_ignore_quiet_hours)}
                          onChange={(e) =>
                            handleUpdateServerPref({ sos_ignore_quiet_hours: e.target.checked })
                          }
                          className="w-5 h-5 accent-error"
                        />
                      </label>
                    )}
                  </div>
                </div>
              ) : nativeAndroid ? (
                activePermissionState === 'granted' && (
                  <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 space-y-2.5">
                    <div className="flex items-start gap-2.5">
                      <span className="material-symbols-outlined text-emerald-700 text-xl flex-shrink-0">
                        check_circle
                      </span>
                      <div className="min-w-0">
                        <p className="font-label-md text-label-md font-extrabold text-on-surface">
                          Permiso activado en Android
                        </p>
                        <p className="text-xs text-secondary leading-relaxed mt-0.5">
                          Iniciá sesión para vincular este teléfono a tu cuenta y configurar las
                          categorías y horarios de alertas.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        closeNotifModal();
                        navigate('/perfil');
                      }}
                      className="w-full h-10 rounded-full bg-primary text-on-primary font-label-md text-xs font-extrabold flex items-center justify-center gap-1.5 shadow-sm active:scale-95"
                    >
                      <span className="material-symbols-outlined text-base">person</span>
                      <span>Iniciar sesión en Perfil</span>
                    </button>
                  </div>
                )
              ) : (
                notifPermission === 'granted' && (
                  <div className="space-y-2">
                    <label className="flex items-center justify-between p-3 rounded-2xl bg-surface-container-low border border-outline-variant/40 cursor-pointer">
                      <div className="flex items-center gap-2.5 pr-3">
                        <span className="material-symbols-outlined text-primary">local_police</span>
                        <div>
                          <span className="font-label-md text-label-md font-bold block text-on-surface">
                            Controles Policiales y Grúas
                          </span>
                          <span className="font-body-sm text-xs text-secondary">
                            Avisa cuando se carga un nuevo control en Jujuy
                          </span>
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={Boolean(notifPrefs.controles)}
                        onChange={(e) => saveNotificationPrefs({ controles: e.target.checked })}
                        className="w-5 h-5 accent-primary"
                      />
                    </label>
                    <p className="text-[11px] text-secondary px-1">
                      Iniciá sesión en <strong>Perfil</strong> para guardar tus horarios y categorías
                      de alertas en la nube.
                    </p>
                  </div>
                )
              )}

              {!nativeAndroid && notifPermission === 'granted' && (
                <button
                  type="button"
                  onClick={handleTestNotification}
                  className="w-full h-10 rounded-full bg-surface-container text-on-surface font-label-md text-xs font-extrabold flex items-center justify-center gap-1.5 hover:bg-surface-container-high active:scale-95"
                >
                  <span className="material-symbols-outlined text-base text-primary">
                    send_to_mobile
                  </span>
                  Probar notificación
                </button>
              )}

              {!nativeAndroid && (
                <button
                  type="button"
                  onClick={() => {
                    closeNotifModal();
                    navigate('/app');
                  }}
                  className="w-full p-3 rounded-2xl bg-primary/8 border border-primary/20 text-left flex items-center justify-between gap-2 hover:bg-primary/12 transition-colors"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-extrabold text-primary">
                      ¿Querés alertas con la pantalla apagada?
                    </p>
                    <p className="text-[11px] text-secondary">
                      Descargá el APK Android oficial con push en segundo plano.
                    </p>
                  </div>
                  <span className="material-symbols-outlined text-primary text-lg flex-shrink-0">
                    arrow_forward
                  </span>
                </button>
              )}

              {notifFeedback && (
                <p
                  className={`text-xs font-semibold px-3 py-2 rounded-xl ${
                    notifFeedback.type === 'ok'
                      ? 'bg-emerald-500/15 text-emerald-800'
                      : 'bg-amber-500/15 text-amber-900'
                  }`}
                >
                  {notifFeedback.text}
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
