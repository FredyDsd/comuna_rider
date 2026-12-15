export const ADMIN_NOTICE_BADGE = '📢 Aviso Admin';

export const PRIORITY_STYLES = {
  urgente: {
    label: 'Urgente',
    icon: 'campaign',
    cardClass: 'bg-error-container/45 border-error/40',
    accentBar: 'bg-error',
    badgeClass: 'bg-error text-on-error',
  },
  importante: {
    label: 'Importante',
    icon: 'priority_high',
    cardClass: 'bg-amber-50 border-amber-300/80',
    accentBar: 'bg-amber-500',
    badgeClass: 'bg-amber-500 text-white',
  },
  info: {
    label: 'Aviso Oficial',
    icon: 'notifications_active',
    cardClass: 'bg-surface-container-lowest border-primary/25',
    accentBar: 'bg-primary',
    badgeClass: 'bg-primary-fixed text-on-primary-fixed-variant',
  },
};

export const EXPIRY_OPTIONS = [
  { id: '24h', label: '24 horas', hours: 24 },
  { id: '72h', label: '3 días', hours: 72 },
  { id: '168h', label: '7 días', hours: 168 },
  { id: 'none', label: 'Sin vencimiento', hours: null },
];

export function isMissingAnnouncementsTableError(error) {
  if (!error) return false;
  const code = String(error.code || '').toUpperCase();
  const msg = String(error.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    (msg.includes('announcements') &&
      (msg.includes('does not exist') ||
        msg.includes('could not find') ||
        msg.includes('schema cache')))
  );
}

export function parseAlertNotice(row) {
  let parsed = {};
  try {
    parsed = row?.extra ? JSON.parse(row.extra) : {};
  } catch {
    parsed = {};
  }
  return {
    id: row.id,
    title: row.title || 'Aviso Oficial',
    body: row.description || '',
    priority: ['urgente', 'importante', 'info'].includes(parsed.priority)
      ? parsed.priority
      : 'info',
    authorName: row.author_name || 'Administración',
    expiresAt: parsed.expiresAt || null,
    createdAt: row.created_at,
    storage: 'alerts',
  };
}

export function parseTableNotice(row) {
  return {
    id: row.id,
    title: row.title || 'Aviso Oficial',
    body: row.body || '',
    priority: ['urgente', 'importante', 'info'].includes(row.priority)
      ? row.priority
      : 'info',
    authorName: row.author_name || 'Administración',
    expiresAt: row.expires_at || null,
    createdAt: row.created_at,
    storage: 'announcements',
  };
}

export function filterActiveAnnouncements(announcements = [], nowMs = Date.now()) {
  return (Array.isArray(announcements) ? announcements : []).filter((a) => {
    if (!a?.expiresAt) return true;
    const exp = new Date(a.expiresAt).getTime();
    return Number.isNaN(exp) || exp > nowMs;
  });
}

export function computeNoticeExpiresAt(expiryId = '72h', nowMs = Date.now()) {
  const expiryOpt = EXPIRY_OPTIONS.find((o) => o.id === expiryId);
  return expiryOpt && expiryOpt.hours
    ? new Date(nowMs + expiryOpt.hours * 3600 * 1000).toISOString()
    : null;
}

/**
 * Carga Avisos Oficiales desde `public.announcements` con fallback automático
 * a `public.alerts` (`badge = '📢 Aviso Admin'`) si la tabla aún no existe.
 */
export async function fetchOfficialAnnouncements(supabaseClient, limit = 20) {
  const { data, error } = await supabaseClient
    .from('announcements')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limit);

  if (!error && data) {
    return {
      storage: 'announcements',
      items: data.map(parseTableNotice),
    };
  }

  if (isMissingAnnouncementsTableError(error)) {
    const { data: fallbackRows, error: fallbackErr } = await supabaseClient
      .from('alerts')
      .select('*')
      .eq('badge', ADMIN_NOTICE_BADGE)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (fallbackErr) throw fallbackErr;
    return {
      storage: 'alerts',
      items: (fallbackRows || []).map(parseAlertNotice),
    };
  }

  if (error) throw error;
  return { storage: 'announcements', items: [] };
}

/**
 * Publica un Aviso Oficial en `public.announcements` con fallback automático a `public.alerts`.
 */
export async function publishOfficialAnnouncement(
  supabaseClient,
  {
    userId,
    authorName = 'Administración',
    vehicle = 'Moto',
    title,
    body,
    priority = 'importante',
    expiryId = '72h',
    preferredStorage = 'announcements',
  }
) {
  const cleanTitle = String(title || '').trim();
  const cleanBody = String(body || '').trim();
  const expiresAt = computeNoticeExpiresAt(expiryId);

  if (preferredStorage === 'announcements') {
    const { error } = await supabaseClient.from('announcements').insert({
      user_id: userId,
      author_name: authorName,
      title: cleanTitle,
      body: cleanBody,
      priority,
      expires_at: expiresAt,
    });

    if (!error) {
      return { storage: 'announcements', expiresAt };
    }
    if (!isMissingAnnouncementsTableError(error)) {
      throw error;
    }
  }

  const { error: fallbackErr } = await supabaseClient.from('alerts').insert({
    user_id: userId,
    author_name: authorName,
    vehicle: vehicle || 'Moto',
    type: priority === 'urgente' ? 'critical' : 'warning',
    category: 'cuponeros',
    badge: ADMIN_NOTICE_BADGE,
    title: cleanTitle,
    description: cleanBody,
    zone: 'Jujuy',
    extra: JSON.stringify({
      subType: 'admin_announcement',
      priority,
      expiresAt,
    }),
  });

  if (fallbackErr) throw fallbackErr;
  return { storage: 'alerts', expiresAt };
}

/**
 * Elimina un Aviso Oficial desde la tabla correspondiente.
 */
export async function deleteOfficialAnnouncement(supabaseClient, notice) {
  const table = notice?.storage === 'alerts' ? 'alerts' : 'announcements';
  const { error } = await supabaseClient.from(table).delete().eq('id', notice.id);
  if (error) throw error;
}
