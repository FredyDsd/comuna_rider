import React, { useState, useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth, DEFAULT_AVATAR_URL, compressAvatarFile } from '../context/AuthContext';
import {
  isSupabaseConfigured,
  saveRuntimeSupabaseConfig,
  clearRuntimeSupabaseConfig,
} from '../lib/supabase';
import { toFriendlyErrorMessage, logClientError } from '../lib/errorUtils';

const ZONES = [
  'Centro y Barrios',
  'Alto Comedero',
  'Palpalá',
  'Nueva Terminal',
  'Cuyaya',
  'Chijra',
  'Los Perales',
];

export default function PerfilPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const photoCardRef = useRef(null);

  const {
    user,
    profile,
    roleInfo,
    loading,
    isBanned,
    hasCustomPhoto,
    canUseCadeteTools,
    isAdmin,
    isSuperAdmin,
    signUpWithEmail,
    signInWithEmail,
    signInWithGoogle,
    updateProfile,
    requestCadeteVerification,
    signOut,
  } = useAuth();

  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [highlightPhotoCard, setHighlightPhotoCard] = useState(false);

  const [authMode, setAuthMode] = useState('login'); // 'login' | 'register'
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [vehicle, setVehicle] = useState('Moto');
  const [zone, setZone] = useState('Centro y Barrios');
  const [whatsapp, setWhatsapp] = useState('+54 9 388 ');
  const [status, setStatus] = useState('online');

  const [submitting, setSubmitting] = useState(false);
  const [googleSubmitting, setGoogleSubmitting] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [errorMsg, setErrorMsg] = useState(null);

  // Configuración rápida de credenciales Supabase si .env aún tiene placeholders (solo dev)
  const [sbUrl, setSbUrl] = useState(import.meta.env.VITE_SUPABASE_URL || '');
  const [sbKey, setSbKey] = useState(import.meta.env.VITE_SUPABASE_ANON_KEY || '');
  const [showConfigForm, setShowConfigForm] = useState(!isSupabaseConfigured);

  useEffect(() => {
    if (profile) {
      setFullName(profile.full_name || '');
      setVehicle(profile.vehicle || 'Moto');
      setZone(profile.zone || 'Centro y Barrios');
      setWhatsapp(profile.whatsapp || '+54 9 388 ');
      setStatus(profile.status || 'online');
    }
  }, [profile]);

  useEffect(() => {
    if (location.state?.highlightPhotoUpload) {
      setHighlightPhotoCard(true);
      const scrollTimer = setTimeout(() => {
        photoCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 120);
      const clearTimer = setTimeout(() => setHighlightPhotoCard(false), 7000);
      navigate(location.pathname, { replace: true, state: {} });
      return () => {
        clearTimeout(scrollTimer);
        clearTimeout(clearTimer);
      };
    }
  }, [location.state, location.pathname, navigate]);

  const handleAuthSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg(null);
    setFeedback(null);
    setSubmitting(true);

    try {
      if (authMode === 'register') {
        const cleanDigits = whatsapp.replace(/\D/g, '');
        const validWa = cleanDigits.length >= 8 ? whatsapp.trim() : '';
        const res = await signUpWithEmail({
          email,
          password,
          fullName: fullName.trim() || 'Vecino Jujuy',
          whatsapp: validWa,
          vehicle,
          zone,
        });
        if (res?.user && !res?.session) {
          setFeedback(
            'Registro exitoso. Revisá tu correo para confirmar la cuenta o iniciá sesión.'
          );
        } else {
          setFeedback('¡Cuenta creada! Completá tus datos abajo.');
        }
      } else {
        await signInWithEmail({ email: email.trim(), password });
        setFeedback('Sesión iniciada correctamente.');
      }
    } catch (err) {
      logClientError({ scope: 'auth.email', error: err, route: '/perfil' });
      setErrorMsg(toFriendlyErrorMessage(err, 'No pudimos iniciar sesión. Revisá tus datos.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleLogin = async () => {
    if (googleSubmitting) return;
    setErrorMsg(null);
    setGoogleSubmitting(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      logClientError({ scope: 'auth.google', error: err, route: '/perfil' });
      setErrorMsg(toFriendlyErrorMessage(err, 'No se pudo iniciar sesión con Google.'));
      setGoogleSubmitting(false);
    }
  };

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    setErrorMsg(null);
    setFeedback(null);
    const cleanName = fullName.trim().slice(0, 60);
    if (cleanName.length < 2) {
      setErrorMsg('Ingresá un nombre o apodo de al menos 2 caracteres.');
      return;
    }
    setSubmitting(true);

    try {
      await updateProfile({
        full_name: cleanName,
        vehicle,
        zone,
        whatsapp: whatsapp.trim().slice(0, 28),
        status,
      });
      setFeedback('Datos de perfil actualizados.');
    } catch (err) {
      logClientError({ scope: 'perfil.save', error: err, route: '/perfil', userId: user?.id });
      setErrorMsg(toFriendlyErrorMessage(err, 'Error al guardar tu perfil.'));
    } finally {
      setSubmitting(false);
    }
  };

  // Enviar solicitud de verificación de Nivel 1 -> Nivel 2 con WhatsApp
  const handleRequestVerification = async (e) => {
    e.preventDefault();
    setErrorMsg(null);
    setFeedback(null);

    const cleanDigits = whatsapp.replace(/\D/g, '');
    if (cleanDigits.length < 8) {
      setErrorMsg('Por favor ingresá un número de WhatsApp válido (ej: +54 9 388 4123456).');
      return;
    }

    setSubmitting(true);
    try {
      await requestCadeteVerification({
        whatsapp: whatsapp.trim().slice(0, 28),
        vehicle,
        zone,
      });
      setFeedback(
        '✅ Solicitud enviada. Los administradores de los grupos de WhatsApp verificarán tu número y activarán tu Nivel 2 (Cadete Verificado).'
      );
    } catch (err) {
      logClientError({
        scope: 'perfil.verify_request',
        error: err,
        route: '/perfil',
        userId: user?.id,
      });
      setErrorMsg(toFriendlyErrorMessage(err, 'No se pudo enviar la solicitud de verificación.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleAvatarUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    setFeedback(null);
    setUploadingAvatar(true);
    try {
      const compressedDataUrl = await compressAvatarFile(file);
      await updateProfile({
        avatar_url: compressedDataUrl,
        verification_status: isAdmin ? 'approved' : 'pending',
        verification_requested_at: new Date().toISOString(),
      });
      setHighlightPhotoCard(false);
      setFeedback(
        isAdmin
          ? '📸 Foto de perfil guardada.'
          : '📸 Foto de perfil cargada y enviada a revisión del Administrador.'
      );
    } catch (err) {
      setErrorMsg(err.message || 'No se pudo cargar tu foto de perfil.');
    } finally {
      setUploadingAvatar(false);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-16 space-y-3">
        <span className="material-symbols-outlined text-4xl text-primary animate-spin">
          progress_activity
        </span>
        <p className="font-body-md text-body-md text-secondary">Cargando...</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col w-full pb-8 space-y-space-md pt-2">
      {/* Cabecera compacta de Mi Perfil */}
      <div className="relative overflow-hidden rounded-xl bg-primary-container text-on-primary-container p-space-md shadow-md">
        <div className="relative z-10 flex items-center justify-between gap-2 flex-wrap">
          <div className="min-w-0">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/20 font-label-sm text-[11px] uppercase tracking-wider font-extrabold mb-1.5">
              <span className="material-symbols-outlined text-xs">
                {isSuperAdmin ? 'crown' : isAdmin ? 'admin_panel_settings' : 'shield_person'}
              </span>
              {isSuperAdmin ? 'Super Admin' : isAdmin ? 'Administrador' : roleInfo.badge}
            </span>
            <h1 className="font-headline-lg-mobile text-headline-lg-mobile font-extrabold truncate">
              {user ? profile?.full_name || user.email : 'Mi Cuenta'}
            </h1>
          </div>

          {profile?.verification_status === 'pending' && !canUseCadeteTools && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-300 text-black font-label-sm text-label-sm font-extrabold">
              <span className="material-symbols-outlined text-xs">schedule</span>
              En Revisión
            </span>
          )}
        </div>
      </div>

      {/* Alerta si la cuenta fue suspendida por un Moderador */}
      {isBanned && (
        <div className="p-4 rounded-xl bg-error-container text-on-error-container border border-error space-y-1 shadow-sm">
          <div className="flex items-center gap-2 font-label-lg text-label-lg font-extrabold">
            <span className="material-symbols-outlined">block</span>
            <span>Cuenta Suspendida</span>
          </div>
          <p className="font-body-sm text-body-sm">
            Tu cuenta fue restringida por incumplir las normas de la comunidad.
          </p>
        </div>
      )}

      {/* Mensajes de Feedback / Error */}
      {feedback && (
        <div className="p-3 rounded-xl bg-tertiary-container/15 text-tertiary font-body-sm text-body-sm font-bold flex items-center gap-2">
          <span className="material-symbols-outlined text-lg">check_circle</span>
          <span>{feedback}</span>
        </div>
      )}

      {errorMsg && (
        <div className="p-3 rounded-xl bg-error-container text-on-error-container font-body-sm text-body-sm font-bold flex items-center gap-2">
          <span className="material-symbols-outlined text-lg">error</span>
          <span>{errorMsg}</span>
        </div>
      )}

      {!user ? (
        /* VISTA NO LOGUEADO: Login y Registro */
        <div className="bg-surface-container-lowest rounded-xl p-space-md shadow-sm space-y-4 border border-surface-container/50">
          <div className="grid grid-cols-2 gap-2 p-1 bg-surface-container-low rounded-full">
            <button
              type="button"
              onClick={() => {
                setAuthMode('login');
                setErrorMsg(null);
              }}
              className={`h-10 rounded-full font-label-md text-label-md font-bold transition-all ${
                authMode === 'login'
                  ? 'bg-primary-container text-on-primary-container shadow-sm'
                  : 'text-secondary'
              }`}
            >
              Iniciar Sesión
            </button>
            <button
              type="button"
              onClick={() => {
                setAuthMode('register');
                setErrorMsg(null);
              }}
              className={`h-10 rounded-full font-label-md text-label-md font-bold transition-all ${
                authMode === 'register'
                  ? 'bg-primary-container text-on-primary-container shadow-sm'
                  : 'text-secondary'
              }`}
            >
              Registrarse
            </button>
          </div>

          <form onSubmit={handleAuthSubmit} className="space-y-3">
            {authMode === 'register' && (
              <>
                <div>
                  <label className="block font-label-sm text-label-sm uppercase text-secondary font-bold mb-1">
                    Nombre o Apodo
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={60}
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Ej: Nico R."
                    className="w-full h-12 px-space-md rounded-xl bg-surface-container-low font-body-md text-body-md text-on-surface focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block font-label-sm text-label-sm uppercase text-secondary font-bold mb-1">
                    Zona Habitual
                  </label>
                  <select
                    value={zone}
                    onChange={(e) => setZone(e.target.value)}
                    className="w-full h-12 px-3 rounded-xl bg-surface-container-low font-body-md text-body-md text-on-surface focus:outline-none"
                  >
                    {ZONES.map((z) => (
                      <option key={z} value={z}>
                        {z}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-label-sm text-label-sm uppercase text-secondary font-bold mb-1">
                    WhatsApp
                  </label>
                  <input
                    type="tel"
                    maxLength={28}
                    value={whatsapp}
                    onChange={(e) => setWhatsapp(e.target.value)}
                    placeholder="+54 9 388 4123456"
                    className="w-full h-12 px-space-md rounded-xl bg-surface-container-low font-body-md text-body-md text-on-surface focus:outline-none"
                  />
                </div>
              </>
            )}

            <div>
              <label className="block font-label-sm text-label-sm uppercase text-secondary font-bold mb-1">
                Correo Electrónico
              </label>
              <input
                type="email"
                required
                maxLength={120}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="usuario@jujuy.com"
                className="w-full h-12 px-space-md rounded-xl bg-surface-container-low font-body-md text-body-md text-on-surface focus:outline-none"
              />
            </div>

            <div>
              <label className="block font-label-sm text-label-sm uppercase text-secondary font-bold mb-1">
                Contraseña
              </label>
              <input
                type="password"
                required
                minLength={6}
                maxLength={72}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Mínimo 6 caracteres"
                className="w-full h-12 px-space-md rounded-xl bg-surface-container-low font-body-md text-body-md text-on-surface focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full h-12 rounded-full bg-primary-container text-on-primary-container font-label-lg text-label-lg font-bold shadow-md active:scale-95 transition-transform flex items-center justify-center gap-2"
            >
              <span className="material-symbols-outlined text-lg">
                {authMode === 'register' ? 'person_add' : 'login'}
              </span>
              {submitting
                ? 'Procesando...'
                : authMode === 'register'
                  ? 'Crear Cuenta'
                  : 'Ingresar con Email'}
            </button>
          </form>

          <div className="relative flex py-1 items-center">
            <div className="flex-grow border-t border-surface-container"></div>
            <span className="flex-shrink mx-3 font-label-sm text-label-sm text-secondary uppercase">
              O
            </span>
            <div className="flex-grow border-t border-surface-container"></div>
          </div>

          <button
            type="button"
            disabled={googleSubmitting || submitting}
            onClick={handleGoogleLogin}
            className="w-full h-12 rounded-full bg-surface-container-low text-on-surface font-label-lg text-label-lg font-bold border border-surface-container-high flex items-center justify-center gap-2 active:scale-95 transition-transform disabled:opacity-60"
          >
            <span className="material-symbols-outlined text-lg text-primary">account_circle</span>
            {googleSubmitting ? 'Redirigiendo a Google...' : 'Continuar con Google'}
          </button>
        </div>
      ) : (
        /* VISTA LOGUEADO EN /perfil: Solo Mi Perfil personal */
        <>
          {!canUseCadeteTools && (
            <div className="bg-surface-container-lowest rounded-xl p-space-md shadow-sm space-y-3 border border-primary/30">
              <div className="flex items-center gap-2">
                <div className="w-9 h-9 rounded-full bg-primary-fixed text-primary flex items-center justify-center flex-shrink-0">
                  <span className="material-symbols-outlined text-lg">two_wheeler</span>
                </div>
                <h2 className="font-headline-md text-headline-md text-on-surface font-extrabold">
                  Validar Cuenta de Cadete
                </h2>
              </div>

              {profile?.verification_status === 'pending' && (
                <div className="p-2.5 rounded-xl bg-amber-500/15 border border-amber-500/40 font-body-sm text-body-sm text-on-surface font-semibold">
                  ⏳ Solicitud en revisión ({profile?.whatsapp || 'sin WhatsApp'}).
                </div>
              )}

              <form onSubmit={handleRequestVerification} className="space-y-3">
                <div>
                  <label className="block font-label-sm text-label-sm uppercase text-secondary font-bold mb-1">
                    Número de WhatsApp
                  </label>
                  <input
                    type="tel"
                    required
                    maxLength={28}
                    value={whatsapp}
                    onChange={(e) => setWhatsapp(e.target.value)}
                    placeholder="+54 9 388 412-3456"
                    className="w-full h-11 px-3 rounded-xl bg-surface-container-low font-body-md text-body-md text-on-surface focus:outline-none border border-surface-container-high"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-label-sm text-label-sm uppercase text-secondary font-bold mb-1">
                      Vehículo
                    </label>
                    <select
                      value={vehicle}
                      onChange={(e) => setVehicle(e.target.value)}
                      className="w-full h-11 px-3 rounded-xl bg-surface-container-low font-body-md text-body-md text-on-surface focus:outline-none"
                    >
                      <option value="Moto">Moto</option>
                      <option value="Bici">Bici</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-label-sm text-label-sm uppercase text-secondary font-bold mb-1">
                      Zona
                    </label>
                    <select
                      value={zone}
                      onChange={(e) => setZone(e.target.value)}
                      className="w-full h-11 px-3 rounded-xl bg-surface-container-low font-body-md text-body-md text-on-surface focus:outline-none"
                    >
                      {ZONES.map((z) => (
                        <option key={z} value={z}>
                          {z}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full h-11 rounded-full bg-primary-container text-on-primary-container font-label-md text-label-md font-extrabold shadow-md active:scale-95 transition-transform flex items-center justify-center gap-2"
                >
                  <span className="material-symbols-outlined text-lg">verified_user</span>
                  {submitting
                    ? 'Enviando...'
                    : profile?.verification_status === 'pending'
                      ? 'Actualizar Solicitud'
                      : 'Solicitar Verificación'}
                </button>
              </form>
            </div>
          )}

          {/* Gestión de Datos Personales */}
          <form
            onSubmit={handleSaveProfile}
            className="bg-surface-container-lowest rounded-xl p-space-md shadow-sm space-y-4 border border-surface-container/50"
          >
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-primary text-xl">tune</span>
              <h2 className="font-headline-md text-headline-md text-on-surface font-extrabold">
                Mis Datos de Perfil
              </h2>
            </div>

            {/* Foto de Perfil Propia */}
            <div
              ref={photoCardRef}
              className={`p-3 rounded-xl border transition-all space-y-2 ${
                highlightPhotoCard
                  ? 'bg-primary-fixed/30 border-primary ring-2 ring-primary/40 shadow-md'
                  : profile?.verification_status === 'rejected'
                    ? 'bg-error-container/25 border-error/50'
                    : 'bg-surface-container-low border-surface-container-high'
              }`}
            >
              {highlightPhotoCard && (
                <p className="font-label-sm text-[11px] text-primary font-extrabold">
                  📸 Subí tu foto de perfil acá.
                </p>
              )}

              <div className="flex items-center gap-3">
                <img
                  src={profile?.avatar_url || DEFAULT_AVATAR_URL}
                  alt="Mi Foto de Perfil"
                  className="w-16 h-16 rounded-full object-cover border-2 border-white shadow-sm flex-shrink-0"
                />
                <div className="flex-1 min-w-0 space-y-1.5">
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-label-sm text-[10px] font-extrabold ${
                      profile?.verification_status === 'rejected'
                        ? 'bg-error-container text-on-error-container'
                        : profile?.verification_status === 'pending' && hasCustomPhoto
                          ? 'bg-amber-300/80 text-amber-950'
                          : hasCustomPhoto
                            ? 'bg-tertiary-container/20 text-tertiary'
                            : 'bg-amber-300/70 text-amber-950'
                    }`}
                  >
                    {isAdmin && hasCustomPhoto
                      ? '📸 Foto aprobada'
                      : profile?.verification_status === 'rejected'
                        ? '❌ Foto rechazada'
                        : profile?.verification_status === 'pending' && hasCustomPhoto
                          ? '⏳ En revisión'
                          : profile?.verification_status === 'approved' && hasCustomPhoto
                            ? '✅ Foto aprobada'
                            : hasCustomPhoto
                              ? '📸 Foto cargada'
                              : '🖼️ Foto por defecto'}
                  </span>

                  {profile?.verification_status === 'rejected' && (
                    <p className="font-body-sm text-[11px] text-error leading-snug font-semibold">
                      Subí una foto clara donde se te reconozca.
                    </p>
                  )}

                  <div>
                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-primary-container text-on-primary-container font-label-sm text-label-sm font-extrabold cursor-pointer active:scale-95">
                      <span className="material-symbols-outlined text-sm">photo_camera</span>
                      <span>{uploadingAvatar ? 'Subiendo...' : 'Cambiar Foto'}</span>
                      <input
                        type="file"
                        accept="image/*"
                        disabled={uploadingAvatar}
                        onChange={handleAvatarUpload}
                        className="hidden"
                      />
                    </label>
                  </div>
                </div>
              </div>
            </div>

            {/* Toggle Disponible / En Pausa */}
            {canUseCadeteTools && (
              <div>
                <label className="block font-label-sm text-label-sm uppercase text-secondary font-bold mb-1.5">
                  Estado de Turno
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setStatus('online')}
                    className={`h-11 rounded-full font-label-md text-label-md font-bold flex items-center justify-center gap-1.5 transition-all ${
                      status === 'online'
                        ? 'bg-tertiary-container text-on-tertiary-container shadow-sm'
                        : 'bg-surface-container-low text-secondary'
                    }`}
                  >
                    <span className="w-2 h-2 rounded-full bg-current"></span>
                    Disponible
                  </button>
                  <button
                    type="button"
                    onClick={() => setStatus('paused')}
                    className={`h-11 rounded-full font-label-md text-label-md font-bold flex items-center justify-center gap-1.5 transition-all ${
                      status === 'paused'
                        ? 'bg-inverse-surface text-inverse-on-surface shadow-sm'
                        : 'bg-surface-container-low text-secondary'
                    }`}
                  >
                    <span className="material-symbols-outlined text-sm">pause_circle</span>
                    En Pausa
                  </button>
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-label-sm text-label-sm uppercase text-secondary font-bold mb-1">
                  Nombre / Apodo
                </label>
                <input
                  type="text"
                  maxLength={60}
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl bg-surface-container-low font-body-md text-body-md text-on-surface focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-label-sm text-label-sm uppercase text-secondary font-bold mb-1">
                  WhatsApp
                </label>
                <input
                  type="tel"
                  maxLength={28}
                  value={whatsapp}
                  onChange={(e) => setWhatsapp(e.target.value)}
                  placeholder="+54 9 388..."
                  className="w-full h-11 px-3 rounded-xl bg-surface-container-low font-body-md text-body-md text-on-surface focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-label-sm text-label-sm uppercase text-secondary font-bold mb-1">
                  Zona
                </label>
                <select
                  value={zone}
                  onChange={(e) => setZone(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl bg-surface-container-low font-body-md text-body-md text-on-surface focus:outline-none"
                >
                  {ZONES.map((z) => (
                    <option key={z} value={z}>
                      {z}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-label-sm text-label-sm uppercase text-secondary font-bold mb-1">
                  Vehículo
                </label>
                <select
                  value={vehicle}
                  onChange={(e) => setVehicle(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl bg-surface-container-low font-body-md text-body-md text-on-surface focus:outline-none"
                >
                  <option value="Moto">Moto</option>
                  <option value="Bici">Bici</option>
                </select>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full h-12 rounded-full bg-primary-container text-on-primary-container font-label-lg text-label-lg font-bold shadow-md active:scale-95 transition-transform flex items-center justify-center gap-2"
            >
              <span className="material-symbols-outlined text-lg">save</span>
              {submitting ? 'Guardando...' : 'Guardar Mis Datos'}
            </button>

            <button
              type="button"
              onClick={signOut}
              className="w-full h-11 rounded-full bg-surface-container-highest text-on-surface font-label-md text-label-md font-bold active:scale-95 transition-transform flex items-center justify-center gap-1.5"
            >
              <span className="material-symbols-outlined text-base">logout</span>
              Cerrar Sesión
            </button>
          </form>
        </>
      )}

      {/* Configuración Supabase únicamente en desarrollo local si falta configurar .env */}
      {!import.meta.env.PROD && !isSupabaseConfigured && (
        <div className="bg-surface-container-lowest rounded-xl p-space-md shadow-sm border border-surface-container/60 space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-label-md text-label-md text-on-surface font-bold">
              Configuración Supabase Pendiente
            </span>
            <button
              type="button"
              onClick={() => setShowConfigForm((prev) => !prev)}
              className="font-label-sm text-label-sm text-primary font-bold underline"
            >
              {showConfigForm ? 'Ocultar' : 'Configurar'}
            </button>
          </div>

          {showConfigForm && (
            <div className="pt-2 space-y-2 border-t border-surface-container">
              <input
                type="url"
                value={sbUrl}
                onChange={(e) => setSbUrl(e.target.value)}
                placeholder="https://tu-proyecto.supabase.co"
                className="w-full h-10 px-3 rounded-lg bg-surface-container-low font-body-sm text-body-sm text-on-surface focus:outline-none"
              />
              <input
                type="password"
                value={sbKey}
                onChange={(e) => setSbKey(e.target.value)}
                placeholder="VITE_SUPABASE_ANON_KEY"
                className="w-full h-10 px-3 rounded-lg bg-surface-container-low font-body-sm text-body-sm text-on-surface focus:outline-none"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => saveRuntimeSupabaseConfig(sbUrl, sbKey)}
                  className="flex-1 h-10 rounded-full bg-primary-container text-on-primary-container font-label-md text-label-md font-bold shadow-sm"
                >
                  Guardar y Conectar
                </button>
                <button
                  type="button"
                  onClick={() => clearRuntimeSupabaseConfig()}
                  className="px-4 h-10 rounded-full bg-surface-container text-secondary font-label-sm text-label-sm font-bold"
                >
                  Limpiar
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
