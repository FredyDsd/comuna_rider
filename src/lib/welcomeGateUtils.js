export const DAY_START_HOUR = 6;
export const NIGHT_START_HOUR = 20;
export const GATE_STORAGE_KEY = 'comuna_rider_turnstile_gate_v1';

export function isNightTime(date = new Date()) {
  const hour = date.getHours();
  return hour < DAY_START_HOUR || hour >= NIGHT_START_HOUR;
}

export function getWelcomeSplashAsset(date = new Date()) {
  const isNight = isNightTime(date);
  return {
    isNight,
    theme: isNight ? 'noche' : 'dia',
    imageSrc: isNight ? '/login-noche.webp' : '/login-dia.webp',
    alt: isNight
      ? 'Comuna Rider Kilómetro 1.0 — Edición nocturna San Salvador de Jujuy'
      : 'Comuna Rider Kilómetro 1.0 — Edición diurna San Salvador de Jujuy',
  };
}

export function hasOAuthCallbackParams(locationLike) {
  if (!locationLike) return false;
  const combined = `${locationLike.search || ''}&${locationLike.hash || ''}`;
  return /(?:^|[?&#])(access_token|refresh_token|code|error_description)=/i.test(combined);
}

export function shouldBypassWelcomeGate(locationLike, { isNative = false } = {}) {
  if (isNative) return true;
  const rawPath = String(locationLike?.pathname || '').trim().toLowerCase();
  if (rawPath === '/app' || rawPath.startsWith('/app/')) {
    return true;
  }
  return hasOAuthCallbackParams(locationLike);
}

function resolveSessionStorage(storage) {
  if (storage !== undefined) return storage;
  return typeof window !== 'undefined' ? window.sessionStorage : null;
}

export function isGateVerified(storage) {
  try {
    const store = resolveSessionStorage(storage);
    if (!store) return false;
    const raw = store.getItem(GATE_STORAGE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    return typeof parsed?.verifiedAt === 'number' && parsed.verifiedAt > 0;
  } catch {
    return false;
  }
}

export function markGateVerified(storage) {
  try {
    const store = resolveSessionStorage(storage);
    if (!store) return false;
    store.setItem(GATE_STORAGE_KEY, JSON.stringify({ verifiedAt: Date.now() }));
    return true;
  } catch {
    return false;
  }
}
