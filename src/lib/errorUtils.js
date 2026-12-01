import { supabase, isSupabaseConfigured } from './supabase.js';

const MAX_SESSION_LOGS = 8;
let sessionLogCount = 0;

/**
 * Traduce errores técnicos de Supabase, Auth o red a mensajes claros en español.
 */
export function toFriendlyErrorMessage(err, fallback = 'Ocurrió un error inesperado. Intentá nuevamente.') {
  const raw = String(err?.message || err?.error_description || err || '').trim();
  if (!raw) return fallback;
  const lower = raw.toLowerCase();

  if (lower.includes('invalid login credentials')) {
    return 'Correo o contraseña incorrectos.';
  }
  if (lower.includes('email not confirmed')) {
    return 'Tenés que confirmar tu correo antes de iniciar sesión.';
  }
  if (lower.includes('user already registered') || lower.includes('already exists')) {
    return 'Ya existe una cuenta registrada con este correo.';
  }
  if (lower.includes('password should be at least')) {
    return 'La contraseña debe tener al menos 6 caracteres.';
  }
  if (lower.includes('database error saving new user')) {
    return 'No se pudo completar el registro en la base de datos. Reintentá en un momento.';
  }
  if (lower.includes('rate limit') || lower.includes('too many requests')) {
    return 'Demasiados intentos en poco tiempo. Esperá un momento e intentá de nuevo.';
  }
  if (lower.includes('failed to fetch') || lower.includes('networkerror') || lower.includes('load failed')) {
    return 'Sin conexión o señal muy débil. Verificá tus datos e intentá otra vez.';
  }
  if (lower.includes('abort') || lower.includes('timeout')) {
    return 'La operación tardó demasiado por señal lenta. Reintentá en unos segundos.';
  }
  if (
    lower.includes('row-level security') ||
    lower.includes('permission denied') ||
    lower.includes('violates row-level') ||
    lower.includes('no tenés permiso') ||
    lower.includes('solo el super admin')
  ) {
    return raw.includes('permiso') || raw.includes('Super Admin')
      ? raw
      : 'No tenés permisos suficientes para realizar esta acción.';
  }
  if (lower.includes('cuenta suspendida')) {
    return 'Tu cuenta se encuentra suspendida por moderación.';
  }
  if (lower.includes('check constraint') || lower.includes('value too long')) {
    return 'Algunos datos superan la longitud o formato permitido.';
  }

  return raw.length > 180 ? fallback : raw;
}

/**
 * fetch con AbortController + timeout compatible con navegadores móviles e iOS Safari.
 */
export async function fetchWithTimeout(url, options = {}, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Registra fallos críticos acotados en `public.client_error_logs` sin bloquear la UI
 * ni guardar contraseñas, tokens o coordenadas GPS exactas.
 */
export async function logClientError({ scope = 'app', error, route = '', userId = null, meta = null } = {}) {
  if (typeof window === 'undefined') return;
  if (sessionLogCount >= MAX_SESSION_LOGS) return;
  sessionLogCount += 1;

  try {
    if (!isSupabaseConfigured) return;

    const rawMsg = String(error?.message || error || 'Error desconocido').slice(0, 480);
    const cleanScope = String(scope || 'app').slice(0, 60);
    const cleanRoute = String(route || window.location?.pathname || '').slice(0, 120);
    const cleanMeta = meta
      ? (typeof meta === 'string' ? meta : JSON.stringify(meta)).slice(0, 950)
      : null;

    await supabase.from('client_error_logs').insert({
      user_id: userId || null,
      scope: cleanScope,
      message: rawMsg,
      route: cleanRoute || null,
      meta: cleanMeta,
    });
  } catch {
    // Nunca romper el flujo principal si falla el logging
  }
}
