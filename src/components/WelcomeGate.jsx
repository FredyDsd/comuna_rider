import React, { useEffect, useRef, useState } from 'react';
import { fetchWithTimeout } from '../lib/errorUtils';
import { getWelcomeSplashAsset, markGateVerified } from '../lib/welcomeGateUtils';

const TURNSTILE_SCRIPT_SRC =
  'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
const TEST_TURNSTILE_SITE_KEY = '1x00000000000000000000AA';

let turnstileScriptPromise = null;

function loadTurnstileScript() {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Entorno sin navegador'));
  }
  if (window.turnstile && typeof window.turnstile.render === 'function') {
    return Promise.resolve(window.turnstile);
  }
  if (turnstileScriptPromise) {
    return turnstileScriptPromise;
  }

  turnstileScriptPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src^="https://challenges.cloudflare.com/turnstile/"]`);
    if (existing) {
      if (window.turnstile && typeof window.turnstile.render === 'function') {
        resolve(window.turnstile);
        return;
      }
      existing.addEventListener('load', () => resolve(window.turnstile), { once: true });
      existing.addEventListener(
        'error',
        () => {
          turnstileScriptPromise = null;
          reject(new Error('No se pudo cargar Cloudflare Turnstile.'));
        },
        { once: true }
      );
      return;
    }

    const script = document.createElement('script');
    script.src = TURNSTILE_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      if (window.turnstile && typeof window.turnstile.render === 'function') {
        resolve(window.turnstile);
      } else {
        turnstileScriptPromise = null;
        reject(new Error('Cloudflare Turnstile no se inicializó correctamente.'));
      }
    };
    script.onerror = () => {
      turnstileScriptPromise = null;
      reject(new Error('No se pudo cargar el script de Cloudflare Turnstile.'));
    };
    document.head.appendChild(script);
  });

  return turnstileScriptPromise;
}

export default function WelcomeGate({ onVerified }) {
  const [asset, setAsset] = useState(() => getWelcomeSplashAsset());
  const [status, setStatus] = useState('idle'); // 'idle' | 'verifying' | 'verified'
  const [isInteractive, setIsInteractive] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [scriptReady, setScriptReady] = useState(false);
  const [exiting, setExiting] = useState(false);

  const widgetContainerRef = useRef(null);
  const widgetIdRef = useRef(null);
  const needsResetRef = useRef(false);
  const onVerifiedRef = useRef(onVerified);
  onVerifiedRef.current = onVerified;

  const configuredSiteKey = (import.meta.env.VITE_TURNSTILE_SITE_KEY || '').trim();
  const isDevFallback = !configuredSiteKey && import.meta.env.DEV;
  const siteKey = configuredSiteKey || (import.meta.env.DEV ? TEST_TURNSTILE_SITE_KEY : '');

  // Actualiza automáticamente la imagen si el reloj cruza las 06:00 o 20:00
  useEffect(() => {
    const interval = setInterval(() => {
      const next = getWelcomeSplashAsset();
      setAsset((prev) => (prev.theme === next.theme ? prev : next));
    }, 60 * 1000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    if (!siteKey) return undefined;

    let cancelled = false;
    let exitTimer = null;

    loadTurnstileScript()
      .then((turnstile) => {
        if (cancelled || !widgetContainerRef.current) return;

        widgetIdRef.current = turnstile.render(widgetContainerRef.current, {
          sitekey: siteKey,
          execution: 'execute',
          appearance: 'interaction-only',
          theme: 'dark',
          language: 'es',
          action: 'enter_app',
          callback: async (token) => {
            if (cancelled) return;
            setIsInteractive(false);
            try {
              const response = await fetchWithTimeout(
                '/api/verify-turnstile',
                {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ token }),
                },
                8000
              );
              const data = await response.json().catch(() => null);

              if (response.ok && data?.ok) {
                markGateVerified();
                setStatus('verified');
                setExiting(true);
                exitTimer = setTimeout(() => {
                  if (!cancelled) {
                    onVerifiedRef.current?.();
                  }
                }, 220);
                return;
              }

              setErrorMessage(
                data?.error || 'No se pudo completar la verificación. Intentá de nuevo.'
              );
              setStatus('idle');
              needsResetRef.current = true;
            } catch {
              setErrorMessage(
                'Sin conexión o tiempo de espera agotado al verificar. Intentá nuevamente.'
              );
              setStatus('idle');
              needsResetRef.current = true;
            }
          },
          'before-interactive-callback': () => {
            if (!cancelled) setIsInteractive(true);
          },
          'after-interactive-callback': () => {
            if (!cancelled) setIsInteractive(false);
          },
          'error-callback': () => {
            if (cancelled) return;
            setIsInteractive(false);
            setStatus('idle');
            needsResetRef.current = true;
            setErrorMessage('Error en la verificación de seguridad. Tocá para reintentar.');
          },
          'expired-callback': () => {
            if (cancelled) return;
            setIsInteractive(false);
            setStatus('idle');
            needsResetRef.current = true;
            setErrorMessage('La verificación venció. Tocá el botón nuevamente.');
          },
          'timeout-callback': () => {
            if (cancelled) return;
            setIsInteractive(false);
            setStatus('idle');
            needsResetRef.current = true;
            setErrorMessage('Tiempo agotado en Turnstile. Tocá para reintentar.');
          },
        });

        setScriptReady(true);
      })
      .catch((err) => {
        if (!cancelled) {
          setErrorMessage(
            err?.message || 'No se pudo iniciar Cloudflare Turnstile. Recargá la página.'
          );
        }
      });

    return () => {
      cancelled = true;
      if (exitTimer) clearTimeout(exitTimer);
      if (widgetIdRef.current !== null && window.turnstile?.remove) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // Ignora error de desmontaje
        }
        widgetIdRef.current = null;
      }
    };
  }, [siteKey]);

  const handleEnterClick = () => {
    setErrorMessage('');

    if (!siteKey) {
      setErrorMessage('Falta configurar VITE_TURNSTILE_SITE_KEY en el servidor.');
      return;
    }

    if (!scriptReady || !window.turnstile || widgetIdRef.current === null) {
      setErrorMessage('Cargando verificación de seguridad, intentá en un segundo...');
      return;
    }

    setStatus('verifying');
    try {
      if (needsResetRef.current) {
        window.turnstile.reset(widgetIdRef.current);
      }
      needsResetRef.current = true;
      window.turnstile.execute(widgetIdRef.current);
    } catch {
      setStatus('idle');
      setErrorMessage('No se pudo ejecutar Turnstile. Intentá nuevamente.');
    }
  };

  return (
    <div
      className={`fixed inset-0 z-[100] h-[100dvh] w-full overflow-hidden bg-[#0a0c10] flex items-center justify-center transition-opacity duration-200 ${
        exiting ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      {/* Fondo difuminado para pantallas anchas */}
      <img
        src={asset.imageSrc}
        alt=""
        aria-hidden="true"
        className="absolute inset-0 w-full h-full object-cover scale-110 blur-2xl opacity-45 pointer-events-none select-none"
      />

      {/* Escenario principal 9:16 */}
      <div className="relative h-full w-full max-w-[calc(100dvh*9/16)] overflow-hidden shadow-[0_0_60px_rgba(0,0,0,0.85)]">
        <img
          src={asset.imageSrc}
          alt={asset.alt}
          fetchPriority="high"
          decoding="async"
          className="w-full h-full object-cover object-center select-none pointer-events-none"
        />

        {isDevFallback && (
          <div className="absolute top-3 right-3 z-20 bg-black/60 backdrop-blur-md text-[10px] font-semibold text-white/85 px-2.5 py-1 rounded-full border border-white/15 pointer-events-none">
            Turnstile Demo ({asset.theme})
          </div>
        )}

        {/* Contenedor de estado / desafío interactivo de Cloudflare Turnstile */}
        <div className="absolute bottom-[15%] left-1/2 -translate-x-1/2 z-20 w-[min(92%,340px)] flex flex-col items-center gap-2">
          {errorMessage && (
            <div
              role="alert"
              className="w-full rounded-xl bg-red-950/90 backdrop-blur-md border border-red-400/40 px-3 py-2 text-center text-xs font-semibold text-red-100 shadow-lg flex items-center justify-center gap-1.5"
            >
              <span className="material-symbols-outlined text-sm text-red-300 flex-shrink-0">
                error
              </span>
              <span>{errorMessage}</span>
            </div>
          )}

          {/* Siempre montado (nunca display:none) para permitir desafíos interactivos de Turnstile */}
          <div
            className={`transition-all duration-200 flex flex-col items-center ${
              isInteractive || status === 'verifying'
                ? 'bg-black/80 backdrop-blur-md border border-white/15 rounded-2xl px-3.5 py-3 shadow-2xl opacity-100'
                : 'opacity-0 pointer-events-none h-0 overflow-hidden'
            }`}
          >
            {isInteractive && (
              <span className="text-[11px] font-bold tracking-wide text-white/90 mb-2">
                Verificación de seguridad
              </span>
            )}
            <div ref={widgetContainerRef} />
          </div>
        </div>

        {/* Botón real superpuesto exactamente sobre la posición del botón en la imagen */}
        <button
          type="button"
          onClick={handleEnterClick}
          disabled={status === 'verifying' || status === 'verified'}
          aria-busy={status === 'verifying'}
          className="absolute left-1/2 -translate-x-1/2 top-[86.2%] h-[7.8%] w-[60%] min-w-[230px] max-w-[300px] z-30 rounded-2xl bg-[#ea0029] hover:bg-[#ff163d] active:scale-[0.97] disabled:opacity-90 text-white font-extrabold tracking-wide text-[clamp(14px,2.1vh,18px)] shadow-[0_0_28px_rgba(234,0,41,0.58)] border border-white/15 flex items-center justify-center gap-2 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white cursor-pointer"
        >
          {status === 'verifying' ? (
            <>
              <span className="material-symbols-outlined text-xl animate-spin">
                progress_activity
              </span>
              <span>VERIFICANDO...</span>
            </>
          ) : (
            <>
              <span>INGRESAR AL SITIO</span>
              <span className="material-symbols-outlined text-xl">arrow_forward</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
}
