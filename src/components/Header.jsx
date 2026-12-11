import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import {
  getNotificationPermission,
  getNotificationPrefs,
  saveNotificationPrefs,
  requestBrowserNotificationPermission,
  showBrowserNotification,
} from '../lib/browserNotifications';
import { useModalBackHandler } from '../lib/useModalBackHandler';

export default function Header({ title = 'Cadetes Jujuy' }) {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, profile, roleInfo, canUseCadeteTools, isAdmin, isSuperAdmin } = useAuth();

  const [isNotifModalOpen, setIsNotifModalOpen] = useState(false);
  const [notifPermission, setNotifPermission] = useState(() => getNotificationPermission());
  const [notifPrefs, setNotifPrefs] = useState(() => getNotificationPrefs());
  const [notifFeedback, setNotifFeedback] = useState(null);
  const [requestingNotif, setRequestingNotif] = useState(false);

  const syncNotifState = useCallback(() => {
    setNotifPermission(getNotificationPermission());
    setNotifPrefs(getNotificationPrefs());
  }, []);

  useEffect(() => {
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

  const closeNotifModal = useCallback(() => {
    setIsNotifModalOpen(false);
    setNotifFeedback(null);
  }, []);

  useModalBackHandler(isNotifModalOpen, closeNotifModal);

  const isNotifActive =
    notifPermission === 'granted' &&
    notifPrefs.enabled &&
    (notifPrefs.controles || (canUseCadeteTools && notifPrefs.sos));

  const handleOpenNotifModal = () => {
    syncNotifState();
    setNotifFeedback(null);
    setIsNotifModalOpen(true);
  };

  const handleRequestPermission = async () => {
    if (requestingNotif) return;
    setRequestingNotif(true);
    setNotifFeedback(null);
    try {
      const res = await requestBrowserNotificationPermission();
      syncNotifState();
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

  return (
    <header className="fixed top-0 w-full z-50 bg-primary-container text-on-primary-container pt-safe shadow-[0_1px_8px_rgba(0,0,0,0.08)]">
      <div className="h-16 px-space-md flex items-center justify-between gap-space-sm max-w-md mx-auto">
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

        <div className="flex items-center gap-space-sm flex-shrink-0">
          <div className="flex flex-col items-end">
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

          <button
            type="button"
            id="btn-header-notifications"
            title="Notificaciones del navegador (Controles y SOS)"
            aria-label="Notificaciones del navegador"
            onClick={handleOpenNotifModal}
            className="relative w-9 h-9 rounded-full bg-on-primary-container/15 hover:bg-on-primary-container/25 flex items-center justify-center transition-transform active:scale-95"
          >
            <span className="material-symbols-outlined text-[20px]">
              {notifPermission === 'denied'
                ? 'notifications_off'
                : isNotifActive
                ? 'notifications_active'
                : 'notifications'}
            </span>
            {isNotifActive && (
              <span
                aria-hidden="true"
                className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-emerald-400 ring-2 ring-primary-container"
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

      {isNotifModalOpen && (
        <div
          className="fixed inset-0 z-[180] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={closeNotifModal}
        >
          <div
            className="w-full max-w-md bg-surface-container-lowest text-on-surface rounded-3xl shadow-2xl border border-outline-variant/40 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-primary-container text-on-primary-container px-5 py-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="material-symbols-outlined text-2xl">
                  {notifPermission === 'denied'
                    ? 'notifications_off'
                    : isNotifActive
                    ? 'notifications_active'
                    : 'notifications'}
                </span>
                <div className="min-w-0">
                  <h2 className="font-headline-md text-headline-md font-extrabold leading-tight">
                    Notificaciones del Navegador
                  </h2>
                  <p className="font-body-sm text-xs opacity-90 truncate">
                    {notifPermission === 'unsupported'
                      ? 'No soportadas en este navegador'
                      : notifPermission === 'denied'
                      ? 'Bloqueadas en el navegador'
                      : notifPermission === 'granted'
                      ? notifPrefs.enabled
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

            <div className="p-5 space-y-4">
              {notifPermission !== 'granted' ? (
                <div className="space-y-3">
                  <p className="font-body-md text-body-md text-secondary">
                    Activá los avisos del navegador para enterarte al instante cuando publiquen{' '}
                    <strong className="text-on-surface">Controles policiales / grúas</strong>
                    {canUseCadeteTools ? (
                      <>
                        {' '}
                        o una <strong className="text-error">Alerta SOS</strong>
                      </>
                    ) : null}{' '}
                    mientras tenés la app abierta en segundo plano.
                  </p>

                  {notifPermission === 'denied' && (
                    <div className="p-3 rounded-xl bg-error-container/35 border border-error/25 text-xs text-on-surface">
                      El navegador bloqueó el permiso. Tocá el icono del candado o ajustes junto a la
                      barra de direcciones, cambiá <strong>Notificaciones</strong> a{' '}
                      <strong>Permitir</strong> y recargá la página.
                    </div>
                  )}

                  {notifPermission === 'unsupported' && (
                    <div className="p-3 rounded-xl bg-surface-container text-xs text-secondary">
                      En iPhone/iPad (Safari), primero tocá <strong>Compartir → Agregar a inicio</strong>{' '}
                      y abrí la app desde el icono instalado.
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={requestingNotif || notifPermission === 'unsupported'}
                    onClick={handleRequestPermission}
                    className="w-full h-11 rounded-full bg-primary text-on-primary font-label-md text-label-md font-extrabold flex items-center justify-center gap-2 shadow-sm active:scale-95 disabled:opacity-60"
                  >
                    <span className="material-symbols-outlined text-lg">notifications_active</span>
                    <span>{requestingNotif ? 'Solicitando permiso...' : 'Activar notificaciones'}</span>
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center justify-between p-3 rounded-2xl bg-surface-container-low border border-outline-variant/40">
                    <div>
                      <p className="font-label-md text-label-md font-extrabold text-on-surface">
                        Estado general
                      </p>
                      <p className="font-body-sm text-xs text-secondary">
                        {notifPrefs.enabled ? 'Recibiendo avisos en tiempo real' : 'Avisos pausados'}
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

                    {canUseCadeteTools && (
                      <label className="flex items-center justify-between p-3 rounded-2xl bg-error-container/15 border border-error/25 cursor-pointer">
                        <div className="flex items-center gap-2.5 pr-3">
                          <span className="material-symbols-outlined text-error">emergency</span>
                          <div>
                            <span className="font-label-md text-label-md font-bold block text-on-surface">
                              Alertas SOS en Vivo
                            </span>
                            <span className="font-body-sm text-xs text-secondary">
                              Aviso prioritario cuando un compañero pide auxilio
                            </span>
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={Boolean(notifPrefs.sos)}
                          onChange={(e) => saveNotificationPrefs({ sos: e.target.checked })}
                          className="w-5 h-5 accent-error"
                        />
                      </label>
                    )}
                  </div>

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
                </div>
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
