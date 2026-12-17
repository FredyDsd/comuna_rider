export const DEFAULT_APK_DOWNLOAD_URL =
  'https://github.com/FredyDsd/comuna_rider/releases/latest/download/comuna-rider.apk';

export const DEFAULT_NOTIFICATION_PREFS = {
  sos_enabled: true,
  controles_enabled: true,
  announcements_enabled: true,
  shifts_enabled: true,
  feria_enabled: true,
  quiet_hours_enabled: true,
  active_from_hour: 8,
  active_to_hour: 1,
  sos_ignore_quiet_hours: false,
};

export const SCHEDULE_PRESETS = [
  {
    id: '08-01',
    label: '08:00 a 01:00',
    description: 'Descanso automático de 01:00 a 08:00 hs',
    quiet_hours_enabled: true,
    active_from_hour: 8,
    active_to_hour: 1,
  },
  {
    id: '08-02',
    label: '08:00 a 02:00',
    description: 'Turno extendido • Descanso de 02:00 a 08:00 hs',
    quiet_hours_enabled: true,
    active_from_hour: 8,
    active_to_hour: 2,
  },
  {
    id: '24h',
    label: 'Siempre (24 hs)',
    description: 'Sin descanso nocturno automático',
    quiet_hours_enabled: false,
    active_from_hour: 0,
    active_to_hour: 0,
  },
];

const ALLOWED_INTERNAL_PREFIXES = [
  '/',
  '/mapa',
  '/turnos',
  '/novedades',
  '/noticias',
  '/directorio',
  '/perfil',
  '/moderador',
  '/app',
];

function clampHour(value, fallback) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > 23) return fallback;
  return n;
}

export function normalizeNotificationPrefs(row) {
  const src = row && typeof row === 'object' ? row : {};
  return {
    sos_enabled: src.sos_enabled !== false,
    controles_enabled: src.controles_enabled !== false,
    announcements_enabled: src.announcements_enabled !== false,
    shifts_enabled: src.shifts_enabled !== false,
    feria_enabled: src.feria_enabled !== false,
    quiet_hours_enabled: src.quiet_hours_enabled !== false,
    active_from_hour: clampHour(src.active_from_hour, DEFAULT_NOTIFICATION_PREFS.active_from_hour),
    active_to_hour: clampHour(src.active_to_hour, DEFAULT_NOTIFICATION_PREFS.active_to_hour),
    sos_ignore_quiet_hours: Boolean(src.sos_ignore_quiet_hours),
  };
}

export function getSchedulePresetId(prefs) {
  const p = normalizeNotificationPrefs(prefs);
  if (!p.quiet_hours_enabled || p.active_from_hour === p.active_to_hour) {
    return '24h';
  }
  if (p.active_from_hour === 8 && p.active_to_hour === 1) {
    return '08-01';
  }
  if (p.active_from_hour === 8 && p.active_to_hour === 2) {
    return '08-02';
  }
  return 'custom';
}

export function compareAppVersion(currentVersionCode, manifest) {
  const current = Math.max(1, Number.parseInt(String(currentVersionCode || 1), 10) || 1);
  if (!manifest || typeof manifest !== 'object') {
    return {
      status: 'up_to_date',
      currentVersionCode: current,
      latestVersionCode: current,
      latestVersionName: '1.0.0',
      minSupportedVersionCode: 1,
      downloadUrl: DEFAULT_APK_DOWNLOAD_URL,
      changelog: '',
    };
  }

  const latest = Math.max(
    1,
    Number.parseInt(String(manifest.latestVersionCode ?? current), 10) || current
  );
  const minSupported = Math.max(
    1,
    Number.parseInt(String(manifest.minSupportedVersionCode ?? 1), 10) || 1
  );
  const rawUrl = String(manifest.downloadUrl || '').trim();
  const safeUrl = /^https:\/\//i.test(rawUrl) ? rawUrl : DEFAULT_APK_DOWNLOAD_URL;

  let status = 'up_to_date';
  if (current < minSupported) {
    status = 'required';
  } else if (current < latest) {
    status = 'optional';
  }

  return {
    status,
    currentVersionCode: current,
    latestVersionCode: latest,
    latestVersionName: String(manifest.latestVersionName || '1.0.0').trim() || '1.0.0',
    minSupportedVersionCode: minSupported,
    downloadUrl: safeUrl,
    changelog: String(manifest.changelog || '').trim(),
  };
}

export function sanitizeInternalDeepLink(rawUrl) {
  if (typeof rawUrl !== 'string') return '/';
  let candidate = rawUrl.trim();
  if (!candidate) return '/';

  if (/^https?:\/\//i.test(candidate)) {
    try {
      const parsed = new URL(candidate);
      candidate = `${parsed.pathname}${parsed.search}${parsed.hash}`;
    } catch {
      return '/';
    }
  }

  if (!candidate.startsWith('/') || candidate.startsWith('//')) {
    return '/';
  }

  const [pathOnly] = candidate.split(/[?#]/);
  const normalizedPath = pathOnly.toLowerCase();
  const allowed = ALLOWED_INTERNAL_PREFIXES.some(
    (prefix) =>
      normalizedPath === prefix ||
      (prefix !== '/' && normalizedPath.startsWith(`${prefix}/`))
  );

  return allowed ? candidate : '/';
}

export async function loadUserNotificationPrefs(supabaseClient, userId) {
  if (!supabaseClient || !userId) {
    return { prefs: { ...DEFAULT_NOTIFICATION_PREFS }, synced: false };
  }
  try {
    const { data, error } = await supabaseClient
      .from('notification_preferences')
      .select(
        'sos_enabled, controles_enabled, announcements_enabled, shifts_enabled, feria_enabled, quiet_hours_enabled, active_from_hour, active_to_hour, sos_ignore_quiet_hours'
      )
      .eq('user_id', userId)
      .maybeSingle();

    if (error) {
      return {
        prefs: { ...DEFAULT_NOTIFICATION_PREFS },
        synced: false,
        error: error.message,
      };
    }

    return {
      prefs: normalizeNotificationPrefs(data),
      synced: true,
    };
  } catch (err) {
    return {
      prefs: { ...DEFAULT_NOTIFICATION_PREFS },
      synced: false,
      error: err?.message || 'No se pudieron cargar las preferencias.',
    };
  }
}

export async function upsertUserNotificationPrefs(supabaseClient, userId, patch = {}) {
  const next = normalizeNotificationPrefs(patch);
  if (!supabaseClient || !userId) {
    return { prefs: next, synced: false };
  }
  try {
    const { data, error } = await supabaseClient
      .from('notification_preferences')
      .upsert(
        {
          user_id: userId,
          ...next,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id' }
      )
      .select(
        'sos_enabled, controles_enabled, announcements_enabled, shifts_enabled, feria_enabled, quiet_hours_enabled, active_from_hour, active_to_hour, sos_ignore_quiet_hours'
      )
      .single();

    if (error) {
      return { prefs: next, synced: false, error: error.message };
    }

    return {
      prefs: normalizeNotificationPrefs(data),
      synced: true,
    };
  } catch (err) {
    return {
      prefs: next,
      synced: false,
      error: err?.message || 'No se pudieron guardar las preferencias.',
    };
  }
}
