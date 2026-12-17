import { createClient } from '@supabase/supabase-js';

const DEFAULT_SUPABASE_URL = 'https://rxxuekukdkqbdjhvrjla.supabase.co';
const DEFAULT_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_d34vuzXTeauLD_ceCC8GOw_9QMYQjxS';
const SUPABASE_URL_REGEX = /^https:\/\/[a-z0-9-]+\.supabase\.co$/i;

const metaEnv = import.meta.env || {};
const isProd = Boolean(metaEnv.PROD);

const envUrl = (metaEnv.VITE_SUPABASE_URL || '').trim();
const envKey = (
  metaEnv.VITE_SUPABASE_ANON_KEY ||
  metaEnv.VITE_SUPABASE_PUBLISHABLE_KEY ||
  metaEnv.VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY ||
  ''
).trim();

// En producción nunca se permite sobreescribir el endpoint Supabase desde localStorage
const storedUrl =
  !isProd && typeof window !== 'undefined'
    ? window.localStorage.getItem('comuna_rider_supabase_url')
    : null;
const storedKey =
  !isProd && typeof window !== 'undefined'
    ? window.localStorage.getItem('comuna_rider_supabase_key')
    : null;

const rawUrl = (storedUrl || envUrl || DEFAULT_SUPABASE_URL).trim();
const rawKey = (storedKey || envKey || DEFAULT_SUPABASE_PUBLISHABLE_KEY).trim();

if (isProd && (!envUrl || !envKey)) {
  console.warn(
    '[Comuna Rider] Faltan VITE_SUPABASE_URL o VITE_SUPABASE_ANON_KEY en variables de entorno; usando fallback.'
  );
}

export const isSupabaseConfigured = Boolean(
  rawUrl &&
    rawKey &&
    SUPABASE_URL_REGEX.test(rawUrl) &&
    !rawUrl.includes('TU_PROYECTO') &&
    rawKey !== 'tu_anon_key_aqui'
);

const finalUrl = isSupabaseConfigured ? rawUrl : 'https://placeholder-jujuy-rider.supabase.co';
const finalKey = isSupabaseConfigured
  ? rawKey
  : 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.placeholder';

export const supabase = createClient(finalUrl, finalKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    flowType: 'pkce',
  },
});

export function saveRuntimeSupabaseConfig(url, anonKey) {
  if (isProd || typeof window === 'undefined') return;
  const cleanUrl = (url || '').trim();
  const cleanKey = (anonKey || '').trim();
  if (!SUPABASE_URL_REGEX.test(cleanUrl) || !cleanKey) return;
  window.localStorage.setItem('comuna_rider_supabase_url', cleanUrl);
  window.localStorage.setItem('comuna_rider_supabase_key', cleanKey);
  window.location.reload();
}

export function clearRuntimeSupabaseConfig() {
  if (isProd || typeof window === 'undefined') return;
  window.localStorage.removeItem('comuna_rider_supabase_url');
  window.localStorage.removeItem('comuna_rider_supabase_key');
  window.location.reload();
}
