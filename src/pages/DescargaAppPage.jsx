import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  DEFAULT_APK_DOWNLOAD_URL,
  compareAppVersion,
} from '../lib/pushUtils';
import {
  isIosSafari,
  isNativeAndroid,
  isStandalonePwa,
  openExternalUrl,
} from '../lib/nativePlatform';

const ANDROID_STEPS = [
  {
    step: 1,
    title: 'Descargá el instalador APK',
    detail:
      'Tocá el botón rojo de abajo para bajar el archivo comuna-rider.apk directo desde nuestro repositorio oficial en GitHub.',
    icon: 'download',
  },
  {
    step: 2,
    title: 'Permití orígenes desconocidos',
    detail:
      'Al abrir el archivo, Android te pedirá habilitar "Instalar apps desconocidas" para tu navegador (Chrome o Archivos). Activá el permiso y volvé atrás.',
    icon: 'admin_panel_settings',
  },
  {
    step: 3,
    title: 'Aceptá en Google Play Protect',
    detail:
      'Como la app se distribuye por fuera de Play Store para evitar demoras, si aparece un cartel de Play Protect tocá "Más detalles" y luego "Instalar de todas formas".',
    icon: 'verified_user',
  },
];

export default function DescargaAppPage() {
  const navigate = useNavigate();
  const [manifest, setManifest] = useState(null);
  const [loadingManifest, setLoadingManifest] = useState(true);
  const [deferredPrompt, setDeferredPrompt] = useState(null);
  const [pwaInstalled, setPwaInstalled] = useState(() => isStandalonePwa());
  const [installMessage, setInstallMessage] = useState('');

  const nativeAndroid = isNativeAndroid();
  const iosSafari = isIosSafari();

  useEffect(() => {
    let active = true;
    fetch('/app-version.json', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data) setManifest(data);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingManifest(false);
      });

    const handleBeforeInstallPrompt = (e) => {
      e.preventDefault();
      if (active) setDeferredPrompt(e);
    };

    const handleAppInstalled = () => {
      if (active) {
        setDeferredPrompt(null);
        setPwaInstalled(true);
        setInstallMessage('¡Comuna Rider quedó instalada en tu pantalla de inicio!');
      }
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      active = false;
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const versionInfo = compareAppVersion(1, manifest);
  const downloadUrl = versionInfo.downloadUrl || DEFAULT_APK_DOWNLOAD_URL;

  const handleInstallPwa = async () => {
    if (!deferredPrompt) return;
    try {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice?.outcome === 'accepted') {
        setInstallMessage('Instalando la aplicación web en tu dispositivo...');
      }
    } catch {
      setInstallMessage('Usá el menú del navegador y tocá "Instalar aplicación".');
    } finally {
      setDeferredPrompt(null);
    }
  };

  const handleDownloadApk = () => {
    openExternalUrl(downloadUrl);
  };

  return (
    <div className="space-y-4 py-2 pb-6">
      {/* Tarjeta principal de descarga */}
      <section className="rounded-3xl bg-gradient-to-br from-primary-container via-primary to-[#b8001f] text-on-primary-container p-5 shadow-lg relative overflow-hidden">
        <div className="flex items-start gap-3.5">
          <div className="w-14 h-14 rounded-2xl bg-white/15 backdrop-blur-sm border border-white/25 flex items-center justify-center flex-shrink-0 shadow-sm">
            <span className="material-symbols-outlined text-3xl text-white">android</span>
          </div>
          <div className="min-w-0 flex-1">
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-white/20 text-[11px] font-extrabold uppercase tracking-wider mb-1.5">
              App Oficial Jujuy
            </span>
            <h1 className="font-headline-md text-xl font-extrabold leading-tight">
              Comuna Rider en tu Android
            </h1>
            <p className="text-xs text-white/90 mt-1 leading-relaxed">
              Recibí alertas <strong>SOS</strong>, <strong>Controles policiales</strong> y{' '}
              <strong>Avisos oficiales</strong> incluso con la pantalla apagada o usando otra app.
            </p>
          </div>
        </div>

        <div className="mt-4 p-3 rounded-2xl bg-black/20 border border-white/15 flex items-center justify-between gap-2 text-xs">
          <div>
            <span className="text-white/75 block font-semibold">Última versión disponible</span>
            <strong className="text-sm font-extrabold">
              {loadingManifest
                ? 'Verificando...'
                : `v${versionInfo.latestVersionName} (Build ${versionInfo.latestVersionCode})`}
            </strong>
          </div>
          <span className="px-2.5 py-1 rounded-full bg-emerald-400/20 border border-emerald-300/30 text-emerald-100 font-bold text-[11px]">
            Gratuita • Sin anuncios
          </span>
        </div>

        {versionInfo.changelog && (
          <p className="mt-2.5 text-xs text-white/90 bg-white/10 rounded-xl px-3 py-2">
            <strong>Novedades:</strong> {versionInfo.changelog}
          </p>
        )}

        <div className="mt-4 flex flex-col gap-2.5">
          <button
            type="button"
            id="btn-download-apk"
            onClick={handleDownloadApk}
            className="w-full min-h-[48px] rounded-full bg-white text-primary font-label-lg text-sm font-extrabold flex items-center justify-center gap-2 shadow-md active:scale-95 transition-transform"
          >
            <span className="material-symbols-outlined text-xl">download_for_offline</span>
            <span>Descargar APK Android</span>
          </button>

          <button
            type="button"
            onClick={() => navigate('/')}
            className="w-full min-h-[44px] rounded-full bg-white/15 hover:bg-white/25 text-white font-label-md text-xs font-extrabold flex items-center justify-center gap-1.5 transition-colors"
          >
            <span className="material-symbols-outlined text-base">map</span>
            <span>Ir al Mapa Web</span>
          </button>
        </div>
      </section>

      {/* Canales de notificación */}
      <section className="bg-surface-container-lowest rounded-2xl border border-outline-variant/40 p-4 shadow-sm space-y-3">
        <div className="flex items-center gap-2">
          <span className="material-symbols-outlined text-primary">notifications_active</span>
          <h2 className="font-headline-sm text-base font-extrabold text-on-surface">
            3 niveles de alertas en segundo plano
          </h2>
        </div>
        <div className="space-y-2 text-xs">
          <div className="p-2.5 rounded-xl bg-error-container/25 border border-error/20 flex items-start gap-2.5">
            <span className="material-symbols-outlined text-error text-lg flex-shrink-0">emergency</span>
            <div>
              <strong className="text-on-surface block">Urgente • SOS Emergencia (Nivel 2+)</strong>
              <span className="text-secondary">
                Sonido propio y vibración prioritaria cuando un compañero necesita auxilio.
              </span>
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-surface-container-low border border-outline-variant/30 flex items-start gap-2.5">
            <span className="material-symbols-outlined text-primary text-lg flex-shrink-0">
              local_police
            </span>
            <div>
              <strong className="text-on-surface block">
                Informativo • Controles y Avisos
              </strong>
              <span className="text-secondary">
                Controles policiales (desde Nivel 1) y comunicados del Admin (Nivel 2+).
              </span>
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-surface-container-low border border-outline-variant/30 flex items-start gap-2.5">
            <span className="material-symbols-outlined text-secondary text-lg flex-shrink-0">
              notifications_paused
            </span>
            <div>
              <strong className="text-on-surface block">
                Silencioso • Turnos y Feria (Nivel 2+)
              </strong>
              <span className="text-secondary">
                Resumen discreto sin ruido y con descanso automático nocturno de 01:00 a 08:00 hs.
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Pasos visuales Play Protect */}
      <section className="bg-surface-container-lowest rounded-2xl border border-outline-variant/40 p-4 shadow-sm space-y-3">
        <div className="flex items-center gap-2">
          <span className="material-symbols-outlined text-primary">checklist</span>
          <h2 className="font-headline-sm text-base font-extrabold text-on-surface">
            Cómo instalar el APK en 3 pasos
          </h2>
        </div>

        <ol className="space-y-2.5">
          {ANDROID_STEPS.map((item) => (
            <li
              key={item.step}
              className="flex items-start gap-3 p-3 rounded-2xl bg-surface-container-low border border-outline-variant/30"
            >
              <div className="w-8 h-8 rounded-full bg-primary text-on-primary font-extrabold text-sm flex items-center justify-center flex-shrink-0">
                {item.step}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="material-symbols-outlined text-base text-primary">
                    {item.icon}
                  </span>
                  <h3 className="font-label-md text-sm font-extrabold text-on-surface">
                    {item.title}
                  </h3>
                </div>
                <p className="text-xs text-secondary mt-1 leading-relaxed">{item.detail}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      {/* Alternativa Web / PWA e iOS */}
      {!nativeAndroid && (
        <section className="bg-surface-container-lowest rounded-2xl border border-outline-variant/40 p-4 shadow-sm space-y-3">
          <div className="flex items-center gap-2">
            <span className="material-symbols-outlined text-primary">install_mobile</span>
            <h2 className="font-headline-sm text-base font-extrabold text-on-surface">
              ¿Usás iPhone o preferís versión Web (PWA)?
            </h2>
          </div>

          {pwaInstalled ? (
            <p className="text-xs font-semibold text-emerald-800 bg-emerald-500/15 px-3 py-2.5 rounded-xl">
              Ya estás usando Comuna Rider instalada como aplicación web.
            </p>
          ) : deferredPrompt ? (
            <button
              type="button"
              onClick={handleInstallPwa}
              className="w-full min-h-[44px] rounded-full bg-on-surface text-surface font-label-md text-xs font-extrabold flex items-center justify-center gap-2 active:scale-95"
            >
              <span className="material-symbols-outlined text-lg">add_to_home_screen</span>
              <span>Instalar acceso rápido (PWA)</span>
            </button>
          ) : iosSafari ? (
            <div className="p-3 rounded-xl bg-surface-container-low text-xs text-secondary space-y-1">
              <p className="font-bold text-on-surface">Instalación en iPhone / iPad (Safari):</p>
              <p>
                1. Tocá el botón <strong>Compartir</strong> en la barra inferior.
              </p>
              <p>
                2. Elegí <strong>Agregar a inicio</strong> y luego abrí el icono desde tu pantalla.
              </p>
            </div>
          ) : (
            <p className="text-xs text-secondary leading-relaxed">
              También podés instalar la versión web sin bajar archivos: abrí el menú del navegador
              (⋮) y elegí <strong>Instalar aplicación</strong> o <strong>Agregar a pantalla principal</strong>.
            </p>
          )}

          {installMessage && (
            <p className="text-xs font-semibold text-emerald-800 bg-emerald-500/15 px-3 py-2 rounded-xl">
              {installMessage}
            </p>
          )}
        </section>
      )}
    </div>
  );
}
