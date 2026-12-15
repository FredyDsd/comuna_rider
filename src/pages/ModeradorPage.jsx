import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  useAuth,
  DEFAULT_AVATAR_URL,
  hasCustomProfilePhoto,
  isProfileSuperAdmin,
} from '../context/AuthContext';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { toFriendlyErrorMessage, logClientError } from '../lib/errorUtils';
import { useModalBackHandler } from '../lib/useModalBackHandler';
import { PLACE_REPORT_REASONS } from '../lib/placeMatchUtils';
import { deletePlacePhotoByUrl } from '../lib/placePhotoStorage';
import {
  classifyActiveMapAlert,
  buildUserSearchOrFilter,
  parseExtraJsonSafe,
} from '../lib/controlQuickLoaderUtils';
import {
  EXPIRY_OPTIONS,
  PRIORITY_STYLES,
  filterActiveAnnouncements,
  fetchOfficialAnnouncements,
  publishOfficialAnnouncement,
  deleteOfficialAnnouncement,
} from '../lib/announcementsUtils';
import QuickControlLoader from '../components/QuickControlLoader';

const USERS_PAGE_SIZE = 50;

export default function ModeradorPage() {
  const navigate = useNavigate();
  const { user, profile, isAdmin, isSuperAdmin, refreshProfile } = useAuth();

  const [modTab, setModTab] = useState('pending'); // 'pending' | 'controls' | 'community' | 'places'
  const [feedback, setFeedback] = useState(null);
  const [errorMsg, setErrorMsg] = useState(null);
  const [refreshingAll, setRefreshingAll] = useState(false);

  // Lightboxes y modal de salud
  const [expandedPhotoUser, setExpandedPhotoUser] = useState(null);
  const [expandedPlacePhoto, setExpandedPlacePhoto] = useState(null);
  const [showHealthModal, setShowHealthModal] = useState(false);

  useModalBackHandler(Boolean(isAdmin && expandedPhotoUser), () => setExpandedPhotoUser(null));
  useModalBackHandler(Boolean(isAdmin && expandedPlacePhoto), () => setExpandedPlacePhoto(null));
  useModalBackHandler(Boolean(isAdmin && showHealthModal), () => setShowHealthModal(false));

  // 1. Solicitudes pendientes (query dedicada e independiente)
  const [pendingRequests, setPendingRequests] = useState([]);
  const [moderatingUserId, setModeratingUserId] = useState(null);

  // 2. Reportes unificados (Feria + Lugares)
  const [feriaReports, setFeriaReports] = useState([]);
  const [placeReports, setPlaceReports] = useState([]);
  const [moderatingFeriaReportId, setModeratingFeriaReportId] = useState(null);
  const [moderatingReportId, setModeratingReportId] = useState(null);

  // 3. Alertas en vivo (SOS + Controles + Calles hasta 31 días)
  const [liveAlerts, setLiveAlerts] = useState([]);
  const [alertFilter, setAlertFilter] = useState('all'); // 'all' | 'sos' | 'controles' | 'calles'
  const [deletingAlertId, setDeletingAlertId] = useState(null);

  // 4. Comunidad (búsqueda server-side paginada + Avisos Oficiales)
  const [communityUsers, setCommunityUsers] = useState([]);
  const [communitySearch, setCommunitySearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [communityFilter, setCommunityFilter] = useState('all'); // 'all' | 'admins' | 'banned' | 'no_photo'
  const [communityPage, setCommunityPage] = useState(0);
  const [communityHasMore, setCommunityHasMore] = useState(false);
  const [loadingCommunity, setLoadingCommunity] = useState(false);

  // Avisos oficiales
  const [announcements, setAnnouncements] = useState([]);
  const [noticeStorage, setNoticeStorage] = useState('announcements');
  const [noticeTitle, setNoticeTitle] = useState('');
  const [noticeBody, setNoticeBody] = useState('');
  const [noticePriority, setNoticePriority] = useState('importante');
  const [noticeExpiry, setNoticeExpiry] = useState('72h');
  const [savingNotice, setSavingNotice] = useState(false);
  const [deletingNoticeId, setDeletingNoticeId] = useState(null);

  // 5. Lugares permanentes
  const [modPlaces, setModPlaces] = useState([]);
  const [modPlaceFilter, setModPlaceFilter] = useState('all'); // 'all' | 'unverified' | 'gomeria' | 'negocio' | 'cliente'
  const [modPlaceSearch, setModPlaceSearch] = useState('');
  const [moderatingPlaceId, setModeratingPlaceId] = useState(null);

  // 6. Salud y limpieza Super Admin
  const [recentErrorLogs, setRecentErrorLogs] = useState([]);
  const [runningCleanup, setRunningCleanup] = useState(false);

  // Debounce ~300ms para buscador de Comunidad
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(communitySearch);
    }, 300);
    return () => clearTimeout(timer);
  }, [communitySearch]);

  const fetchPendingRequests = useCallback(async () => {
    if (!isSupabaseConfigured || !isAdmin) return;
    const { data, error } = await supabase
      .from('profiles')
      .select(
        'id, email, full_name, whatsapp, vehicle, zone, role, verification_status, verification_requested_at, avatar_url, created_at'
      )
      .neq('role', 'admin')
      .not('verification_status', 'in', '(approved,rejected)')
      .order('verification_requested_at', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false })
      .limit(100);

    if (!error && Array.isArray(data)) {
      const filtered = data.filter(
        (p) =>
          p.role !== 'admin' &&
          p.verification_status !== 'approved' &&
          p.verification_status !== 'rejected' &&
          (p.verification_status === 'pending' || hasCustomProfilePhoto(p))
      );
      setPendingRequests(filtered);
    }
  }, [isAdmin]);

  const fetchFeriaReports = useCallback(async () => {
    if (!isSupabaseConfigured || !isAdmin) return;
    const { data, error } = await supabase
      .from('alerts')
      .select('*')
      .eq('badge', '🚩 Reporte Feria')
      .order('created_at', { ascending: false })
      .limit(60);

    if (!error && Array.isArray(data)) {
      setFeriaReports(
        data.map((row) => {
          const parsed = parseExtraJsonSafe(row.extra);
          return {
            id: row.id,
            reporterName: row.author_name || 'Compañero Rider',
            reason: row.description || '',
            createdAt: row.created_at,
            itemId: parsed.itemId || null,
            itemTitle: parsed.itemTitle || row.title || 'Publicación reportada',
            itemPrice: parsed.itemPrice || '',
            sellerName: parsed.sellerName || '',
            sellerUserId: parsed.sellerUserId || null,
          };
        })
      );
    }
  }, [isAdmin]);

  const fetchLiveAlerts = useCallback(async () => {
    if (!isSupabaseConfigured || !isAdmin) return;
    const thirtyOneDaysAgoIso = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString();
    const { data, error } = await supabase
      .from('alerts')
      .select('*')
      .in('category', ['gruas', 'lluvia', 'sos'])
      .gte('created_at', thirtyOneDaysAgoIso)
      .order('created_at', { ascending: false })
      .limit(250);

    if (!error && Array.isArray(data)) {
      const nowMs = Date.now();
      const active = [];
      for (const row of data) {
        const meta = classifyActiveMapAlert(row, nowMs);
        if (meta) {
          active.push({ ...row, _liveMeta: meta });
        }
      }
      setLiveAlerts(active);
    }
  }, [isAdmin]);

  const fetchPlacesAndReports = useCallback(async () => {
    if (!isSupabaseConfigured || !isAdmin) return;
    const [{ data: placesData }, { data: reportsData }] = await Promise.all([
      supabase
        .from('map_places')
        .select('*, map_place_notes(id, user_id, author_name, note, created_at)')
        .order('created_at', { ascending: false })
        .limit(150),
      supabase
        .from('map_place_reports')
        .select('*')
        .eq('status', 'open')
        .order('created_at', { ascending: false })
        .limit(100),
    ]);

    let combinedPlaces = Array.isArray(placesData) ? placesData : [];
    if (Array.isArray(reportsData) && reportsData.length > 0) {
      const loadedIds = new Set(combinedPlaces.map((p) => p.id));
      const missingIds = [
        ...new Set(reportsData.map((r) => r.place_id).filter((id) => id && !loadedIds.has(id))),
      ];
      if (missingIds.length > 0) {
        const { data: extraPlaces } = await supabase
          .from('map_places')
          .select('*, map_place_notes(id, user_id, author_name, note, created_at)')
          .in('id', missingIds);
        if (Array.isArray(extraPlaces) && extraPlaces.length > 0) {
          combinedPlaces = [...combinedPlaces, ...extraPlaces];
        }
      }
    }

    setModPlaces(combinedPlaces);
    if (Array.isArray(reportsData)) setPlaceReports(reportsData);
  }, [isAdmin]);

  const fetchAnnouncements = useCallback(async () => {
    if (!isSupabaseConfigured || !isAdmin) return;
    try {
      const res = await fetchOfficialAnnouncements(supabase, 20);
      setNoticeStorage(res.storage);
      setAnnouncements(res.items);
    } catch (err) {
      console.warn('Error cargando avisos en moderador:', err);
    }
  }, [isAdmin]);

  const fetchHealthLogs = useCallback(async () => {
    if (!isSupabaseConfigured || !isAdmin) return;
    const oneDayAgoIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const { data, error } = await supabase
      .from('client_error_logs')
      .select('id, scope, message, route, created_at')
      .gte('created_at', oneDayAgoIso)
      .order('created_at', { ascending: false })
      .limit(30);

    if (!error && Array.isArray(data)) {
      setRecentErrorLogs(data);
    }
  }, [isAdmin]);

  const fetchCommunityUsers = useCallback(
    async ({ page = 0, append = false } = {}) => {
      if (!isSupabaseConfigured || !isAdmin) return;
      setLoadingCommunity(true);
      try {
        let query = supabase
          .from('profiles')
          .select('*')
          .order('created_at', { ascending: false });

        if (communityFilter === 'admins') {
          query = query.eq('role', 'admin');
        } else if (communityFilter === 'banned') {
          query = query.eq('is_banned', true);
        } else if (communityFilter === 'no_photo') {
          query = query.or(
            'avatar_url.is.null,avatar_url.eq.,avatar_url.ilike.%photo-1534528741775-53994a69daeb%'
          );
        }

        const orFilter = buildUserSearchOrFilter(debouncedSearch);
        if (orFilter) {
          query = query.or(orFilter);
        }

        const from = page * USERS_PAGE_SIZE;
        const to = from + USERS_PAGE_SIZE;
        const { data, error } = await query.range(from, to);

        if (error) throw error;
        const rows = Array.isArray(data) ? data : [];
        const hasMore = rows.length > USERS_PAGE_SIZE;
        const pageRows = hasMore ? rows.slice(0, USERS_PAGE_SIZE) : rows;

        setCommunityHasMore(hasMore);
        setCommunityPage(page);
        setCommunityUsers((prev) => (append ? [...prev, ...pageRows] : pageRows));
      } catch (err) {
        logClientError({
          scope: 'moderador.fetch_community',
          error: err,
          route: '/moderador',
          userId: user?.id,
        });
        setErrorMsg(toFriendlyErrorMessage(err, 'No se pudo cargar la lista de usuarios.'));
      } finally {
        setLoadingCommunity(false);
      }
    },
    [isAdmin, communityFilter, debouncedSearch, user?.id]
  );

  const fetchAllModeration = useCallback(async () => {
    if (!isSupabaseConfigured || !isAdmin) return;
    setRefreshingAll(true);
    try {
      await Promise.all([
        fetchPendingRequests(),
        fetchFeriaReports(),
        fetchLiveAlerts(),
        fetchPlacesAndReports(),
        fetchAnnouncements(),
        fetchHealthLogs(),
      ]);
    } finally {
      setRefreshingAll(false);
    }
  }, [
    isAdmin,
    fetchPendingRequests,
    fetchFeriaReports,
    fetchLiveAlerts,
    fetchPlacesAndReports,
    fetchAnnouncements,
    fetchHealthLogs,
  ]);

  useEffect(() => {
    if (isAdmin) {
      fetchAllModeration();
    }
  }, [isAdmin, fetchAllModeration]);

  useEffect(() => {
    if (isAdmin) {
      fetchCommunityUsers({ page: 0, append: false });
    }
  }, [isAdmin, fetchCommunityUsers]);

  // Acciones sobre usuarios
  const handleModerateUser = async (targetUserId, updates, successText, targetUserObj = null) => {
    if (moderatingUserId === targetUserId) return;
    setErrorMsg(null);
    setFeedback(null);

    const targetUser =
      targetUserObj ||
      pendingRequests.find((p) => p.id === targetUserId) ||
      communityUsers.find((p) => p.id === targetUserId);

    if (targetUser && isProfileSuperAdmin(targetUser)) {
      setErrorMsg('No se puede modificar ni suspender al Super Admin.');
      return;
    }
    if (!isSuperAdmin && (targetUser?.role === 'admin' || updates.role === 'admin')) {
      setErrorMsg('Solo el Super Admin puede nombrar o degradar Administradores.');
      return;
    }

    const normalizedUpdates = { ...updates };
    if (normalizedUpdates.role === 'admin' || (normalizedUpdates.role && targetUser?.role === 'admin')) {
      normalizedUpdates.score = 98;
    }

    setModeratingUserId(targetUserId);
    try {
      const { error } = await supabase
        .from('profiles')
        .update({
          ...normalizedUpdates,
          updated_at: new Date().toISOString(),
        })
        .eq('id', targetUserId);

      if (error) throw error;

      setCommunityUsers((prev) =>
        prev.map((p) => (p.id === targetUserId ? { ...p, ...normalizedUpdates } : p))
      );
      if (
        normalizedUpdates.verification_status === 'approved' ||
        normalizedUpdates.verification_status === 'rejected'
      ) {
        setPendingRequests((prev) => prev.filter((p) => p.id !== targetUserId));
      }
      setExpandedPhotoUser((prev) => (prev?.id === targetUserId ? null : prev));
      if (targetUserId === user?.id) {
        await refreshProfile();
      }
      setFeedback(successText);
    } catch (err) {
      logClientError({ scope: 'moderador.user', error: err, route: '/moderador', userId: user?.id });
      setErrorMsg(toFriendlyErrorMessage(err, 'No se pudo moderar al usuario.'));
    } finally {
      setModeratingUserId(null);
    }
  };

  const handleRejectUserPhoto = (targetUser) => {
    const preservedRole =
      targetUser.role === 'cadete_emprendedor'
        ? 'cadete_verificado'
        : targetUser.role || 'ciudadano';
    return handleModerateUser(
      targetUser.id,
      {
        role: preservedRole,
        avatar_url: DEFAULT_AVATAR_URL,
        verification_status: 'rejected',
      },
      `❌ Foto de ${targetUser.full_name || targetUser.email} rechazada. Se restauró la foto por defecto.`,
      targetUser
    );
  };

  const handleBanToggleWithConfirm = (targetUser) => {
    const label = targetUser.full_name || targetUser.email || 'este usuario';
    const actionLabel = targetUser.is_banned ? 'desbanear' : 'banear';
    if (!window.confirm(`¿Confirmás ${actionLabel} a ${label}?`)) return;
    handleModerateUser(
      targetUser.id,
      { is_banned: !targetUser.is_banned },
      targetUser.is_banned ? `Usuario ${label} desbaneado.` : `🚫 Usuario ${label} baneado.`,
      targetUser
    );
  };

  const handleRoleChangeWithConfirm = (targetUser, nextRole) => {
    if (nextRole === targetUser.role) return;
    const label = targetUser.full_name || targetUser.email || 'este usuario';
    if (!window.confirm(`¿Cambiar el rol de ${label} a "${nextRole}"?`)) return;
    handleModerateUser(
      targetUser.id,
      {
        role: nextRole,
        verification_status: nextRole === 'ciudadano' ? 'none' : 'approved',
      },
      `Rol de ${label} actualizado a ${nextRole}.`,
      targetUser
    );
  };

  // Reportes de Feria
  const handleDismissFeriaReport = async (report) => {
    if (!report || moderatingFeriaReportId === report.id) return;
    setErrorMsg(null);
    setModeratingFeriaReportId(report.id);
    try {
      const { error } = await supabase.from('alerts').delete().eq('id', report.id);
      if (error) throw error;
      setFeriaReports((prev) => prev.filter((r) => r.id !== report.id));
      setFeedback('✅ Reporte de Feria descartado.');
    } catch (err) {
      logClientError({ scope: 'moderador.dismiss_feria_report', error: err, route: '/moderador', userId: user?.id });
      setErrorMsg(toFriendlyErrorMessage(err, 'No se pudo descartar el reporte de Feria.'));
    } finally {
      setModeratingFeriaReportId(null);
    }
  };

  const handleDeleteFeriaItemFromReport = async (report) => {
    if (!report || moderatingFeriaReportId === report.id) return;
    if (!window.confirm(`¿Eliminar la publicación "${report.itemTitle}" de la Feria?`)) return;
    setErrorMsg(null);
    setModeratingFeriaReportId(report.id);
    try {
      if (
        report.itemId &&
        !String(report.itemId).startsWith('seed-') &&
        !String(report.itemId).startsWith('local-')
      ) {
        const { error: delItemErr } = await supabase
          .from('directory_items')
          .delete()
          .eq('id', report.itemId);
        if (delItemErr) throw delItemErr;
      }

      const { error: delRepErr } = await supabase.from('alerts').delete().eq('id', report.id);
      if (delRepErr) throw delRepErr;

      setFeriaReports((prev) => prev.filter((r) => r.id !== report.id));
      setFeedback('🗑️ Publicación eliminada de Feria y reporte cerrado.');
    } catch (err) {
      logClientError({ scope: 'moderador.delete_feria_item', error: err, route: '/moderador', userId: user?.id });
      setErrorMsg(toFriendlyErrorMessage(err, 'No se pudo eliminar la publicación reportada.'));
    } finally {
      setModeratingFeriaReportId(null);
    }
  };

  // Reportes de Lugares y Catálogo de Lugares
  const handleFocusPlaceOnMap = (place) => {
    if (!place) return;
    const focusLayer =
      place.place_type === 'gomeria'
        ? 'gomerias'
        : place.place_type === 'negocio'
          ? 'negocios'
          : 'clientes';
    navigate('/', {
      state: {
        focusPlaceId: place.id,
        focusLayer,
        focusCoords: [place.lat, place.lng],
      },
    });
  };

  const handleFocusAlertOnMap = (alert) => {
    if (!alert) return;
    const focusLayer = alert._liveMeta?.focusLayer || 'controles';
    navigate('/', {
      state: {
        focusPlaceId: alert.id,
        focusLayer,
        focusCoords: [alert.lat ?? -24.1858, alert.lng ?? -65.2995],
      },
    });
  };

  const handleDeleteAlertWithConfirm = async (alert) => {
    if (!alert || deletingAlertId === alert.id) return;
    if (!window.confirm(`¿Eliminar la alerta "${alert.title}" del mapa?`)) return;
    setErrorMsg(null);
    setDeletingAlertId(alert.id);
    try {
      const { error } = await supabase.from('alerts').delete().eq('id', alert.id);
      if (error) throw error;
      setLiveAlerts((prev) => prev.filter((a) => a.id !== alert.id));
      setFeedback('🗑️ Alerta eliminada del mapa por moderación.');
    } catch (err) {
      logClientError({ scope: 'moderador.delete_alert', error: err, route: '/moderador', userId: user?.id });
      setErrorMsg(toFriendlyErrorMessage(err, 'No se pudo borrar la alerta.'));
    } finally {
      setDeletingAlertId(null);
    }
  };

  const handleDismissPlaceReport = async (report) => {
    if (!report || moderatingReportId === report.id) return;
    setErrorMsg(null);
    setModeratingReportId(report.id);
    try {
      const { data: updated, error } = await supabase
        .from('map_place_reports')
        .update({
          status: 'dismissed',
          resolved_by: user?.id || null,
          resolved_at: new Date().toISOString(),
        })
        .eq('id', report.id)
        .select('id');
      if (error) throw error;
      if (!updated || updated.length === 0) {
        setErrorMsg('No se pudo descartar el reporte.');
        return;
      }
      setPlaceReports((prev) => prev.filter((r) => r.id !== report.id));
      setFeedback('✅ Reporte de lugar descartado.');
    } catch (err) {
      logClientError({ scope: 'moderador.dismiss_place_report', error: err, route: '/moderador', userId: user?.id });
      setErrorMsg(toFriendlyErrorMessage(err, 'No se pudo descartar el reporte.'));
    } finally {
      setModeratingReportId(null);
    }
  };

  const handleDeleteReportedNote = async (report) => {
    if (!report?.note_id || moderatingReportId === report.id) return;
    if (!window.confirm('¿Eliminar la nota reportada del historial del lugar?')) return;
    setErrorMsg(null);
    setModeratingReportId(report.id);
    try {
      const { data: deleted, error } = await supabase
        .from('map_place_notes')
        .delete()
        .eq('id', report.note_id)
        .select('id');
      if (error) throw error;
      if (!deleted || deleted.length === 0) {
        setErrorMsg('La nota ya no existe o no se pudo eliminar.');
        return;
      }
      setPlaceReports((prev) => prev.filter((r) => r.note_id !== report.note_id));
      setModPlaces((prev) =>
        prev.map((p) =>
          p.id === report.place_id
            ? {
                ...p,
                map_place_notes: (p.map_place_notes || []).filter((n) => n.id !== report.note_id),
              }
            : p
        )
      );
      setFeedback('🗑️ Nota eliminada y reporte resuelto.');
    } catch (err) {
      logClientError({ scope: 'moderador.delete_reported_note', error: err, route: '/moderador', userId: user?.id });
      setErrorMsg(toFriendlyErrorMessage(err, 'No se pudo eliminar la nota reportada.'));
    } finally {
      setModeratingReportId(null);
    }
  };

  const handleToggleVerifyPlace = async (place) => {
    if (!place || moderatingPlaceId === place.id) return;
    setErrorMsg(null);
    setModeratingPlaceId(place.id);
    const nextVerified = !place.verified;
    try {
      const { data: updated, error } = await supabase
        .from('map_places')
        .update({ verified: nextVerified })
        .eq('id', place.id)
        .select('id, verified');
      if (error) throw error;
      if (!updated || updated.length === 0) {
        setErrorMsg('No se pudo actualizar la verificación del lugar.');
        return;
      }
      setModPlaces((prev) =>
        prev.map((p) => (p.id === place.id ? { ...p, verified: nextVerified } : p))
      );
      setFeedback(
        nextVerified
          ? `✅ "${place.title}" marcado como Verificado.`
          : `⏳ "${place.title}" pasó a Sin verificar.`
      );
    } catch (err) {
      logClientError({ scope: 'moderador.verify_place', error: err, route: '/moderador', userId: user?.id });
      setErrorMsg(toFriendlyErrorMessage(err, 'No se pudo actualizar el estado del lugar.'));
    } finally {
      setModeratingPlaceId(null);
    }
  };

  const handleDeleteModPlace = async (place) => {
    if (!place || moderatingPlaceId === place.id) return;
    if (!window.confirm(`¿Eliminar definitivamente "${place.title}" y todas sus notas?`)) return;
    setErrorMsg(null);
    setModeratingPlaceId(place.id);
    try {
      const { data: deleted, error } = await supabase
        .from('map_places')
        .delete()
        .eq('id', place.id)
        .select('id');
      if (error) throw error;
      if (!deleted || deleted.length === 0) {
        setErrorMsg('No se pudo eliminar el lugar.');
        return;
      }
      if (place.image_url) {
        deletePlacePhotoByUrl(place.image_url);
      }
      setModPlaces((prev) => prev.filter((p) => p.id !== place.id));
      setPlaceReports((prev) => prev.filter((r) => r.place_id !== place.id));
      setFeedback(`🗑️ "${place.title}" eliminado de map_places.`);
    } catch (err) {
      logClientError({ scope: 'moderador.delete_place', error: err, route: '/moderador', userId: user?.id });
      setErrorMsg(toFriendlyErrorMessage(err, 'No se pudo eliminar el lugar.'));
    } finally {
      setModeratingPlaceId(null);
    }
  };

  // Avisos Oficiales
  const handlePublishNotice = async (e) => {
    e.preventDefault();
    if (!isAdmin || !user || savingNotice) return;
    const cleanTitle = noticeTitle.trim();
    const cleanBody = noticeBody.trim();
    if (!cleanTitle || !cleanBody) {
      setErrorMsg('Completá título y mensaje del aviso.');
      return;
    }

    setErrorMsg(null);
    setSavingNotice(true);
    try {
      const res = await publishOfficialAnnouncement(supabase, {
        userId: user.id,
        authorName: profile?.full_name || 'Administración',
        vehicle: profile?.vehicle || 'Moto',
        title: cleanTitle,
        body: cleanBody,
        priority: noticePriority,
        expiryId: noticeExpiry,
        preferredStorage: noticeStorage,
      });
      setNoticeStorage(res.storage);
      setNoticeTitle('');
      setNoticeBody('');
      setNoticePriority('importante');
      setNoticeExpiry('72h');
      await fetchAnnouncements();
      setFeedback('📢 Aviso oficial publicado para todos los cadetes.');
    } catch (err) {
      logClientError({ scope: 'moderador.publish_notice', error: err, route: '/moderador', userId: user?.id });
      setErrorMsg(toFriendlyErrorMessage(err, 'No se pudo publicar el aviso oficial.'));
    } finally {
      setSavingNotice(false);
    }
  };

  const handleDeleteNotice = async (notice) => {
    if (!isAdmin || deletingNoticeId === notice.id) return;
    if (!window.confirm(`¿Eliminar el aviso "${notice.title}"?`)) return;
    setDeletingNoticeId(notice.id);
    setErrorMsg(null);
    try {
      await deleteOfficialAnnouncement(supabase, notice);
      setAnnouncements((prev) => prev.filter((item) => item.id !== notice.id));
      setFeedback('🗑️ Aviso eliminado.');
    } catch (err) {
      logClientError({ scope: 'moderador.delete_notice', error: err, route: '/moderador', userId: user?.id });
      setErrorMsg(toFriendlyErrorMessage(err, 'No se pudo eliminar el aviso.'));
    } finally {
      setDeletingNoticeId(null);
    }
  };

  // Limpieza Super Admin
  const handleRunCleanup = async () => {
    if (!isSuperAdmin || runningCleanup) return;
    if (!window.confirm('¿Ejecutar limpieza de registros expirados (>32d alertas, >14d turnos, >7d avisos, >30d logs)?')) {
      return;
    }
    setErrorMsg(null);
    setRunningCleanup(true);
    try {
      const { data, error } = await supabase.rpc('cleanup_expired_records');
      if (error) throw error;
      setFeedback(
        `🧹 Limpieza completada: ${data?.deleted_alerts ?? 0} alertas • ${data?.deleted_shifts ?? 0} turnos • ${data?.deleted_announcements ?? 0} avisos • ${data?.deleted_logs ?? 0} logs error • ${data?.deleted_control_import_logs ?? 0} logs carga.`
      );
      await fetchHealthLogs();
    } catch (err) {
      logClientError({ scope: 'moderador.cleanup', error: err, route: '/moderador', userId: user?.id });
      setErrorMsg(toFriendlyErrorMessage(err, 'No se pudo ejecutar la limpieza.'));
    } finally {
      setRunningCleanup(false);
    }
  };

  const totalReportsCount = feriaReports.length + placeReports.length;
  const activeAnnouncements = useMemo(() => filterActiveAnnouncements(announcements), [announcements]);

  const filteredLiveAlerts = useMemo(() => {
    if (alertFilter === 'all') return liveAlerts;
    return liveAlerts.filter((a) => a._liveMeta?.kind === alertFilter);
  }, [liveAlerts, alertFilter]);

  const activeControlsOnly = useMemo(
    () => liveAlerts.filter((a) => a._liveMeta?.kind === 'controles'),
    [liveAlerts]
  );

  const placesById = useMemo(() => new Map(modPlaces.map((p) => [p.id, p])), [modPlaces]);

  const filteredPlaces = useMemo(() => {
    return modPlaces.filter((p) => {
      if (modPlaceFilter === 'unverified' && p.verified) return false;
      if (
        (modPlaceFilter === 'gomeria' ||
          modPlaceFilter === 'negocio' ||
          modPlaceFilter === 'cliente') &&
        p.place_type !== modPlaceFilter
      ) {
        return false;
      }
      if (!modPlaceSearch.trim()) return true;
      const q = modPlaceSearch.toLowerCase();
      return (
        (p.title || '').toLowerCase().includes(q) ||
        (p.zone || '').toLowerCase().includes(q) ||
        (p.address || '').toLowerCase().includes(q) ||
        (p.author_name || '').toLowerCase().includes(q)
      );
    });
  }, [modPlaces, modPlaceFilter, modPlaceSearch]);

  if (!isAdmin) return null;

  const reasonLabels = Object.fromEntries(PLACE_REPORT_REASONS.map((r) => [r.id, r.label]));

  return (
    <div className="flex flex-col w-full pb-8 space-y-3 pt-2">
      {/* Cabecera */}
      <div className="flex items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-primary-container text-on-primary-container flex items-center justify-center flex-shrink-0 shadow-xs">
            <span className="material-symbols-outlined text-xl">admin_panel_settings</span>
          </div>
          <div className="min-w-0">
            <h1 className="font-headline-md text-headline-md text-on-surface font-extrabold truncate">
              Moderador Pro
            </h1>
            <span className="inline-flex items-center gap-1 font-label-sm text-[11px] text-primary font-extrabold">
              {isSuperAdmin ? '👑 Super Admin' : '🛡️ Administrador'}
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            fetchAllModeration();
            fetchCommunityUsers({ page: 0, append: false });
          }}
          className="w-9 h-9 rounded-full bg-surface-container flex items-center justify-center text-on-surface active:scale-90 transition-transform flex-shrink-0"
          title="Actualizar panel"
        >
          <span className={`material-symbols-outlined text-lg ${refreshingAll ? 'animate-spin' : ''}`}>
            refresh
          </span>
        </button>
      </div>

      {/* Semáforo Superior (4 tarjetas compactas) */}
      <div className="grid grid-cols-4 gap-1.5">
        <button
          type="button"
          onClick={() => setModTab('pending')}
          className="p-2 rounded-xl bg-surface-container-lowest border border-surface-container shadow-xs text-left active:scale-95 transition-transform"
        >
          <span className="block font-label-sm text-[10px] text-secondary font-bold truncate">
            ⏳ Solicitudes
          </span>
          <span className="block font-headline-md text-lg font-extrabold text-on-surface mt-0.5">
            {pendingRequests.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setModTab('pending')}
          className="p-2 rounded-xl bg-surface-container-lowest border border-surface-container shadow-xs text-left active:scale-95 transition-transform"
        >
          <span className="block font-label-sm text-[10px] text-secondary font-bold truncate">
            🚩 Reportes
          </span>
          <span
            className={`block font-headline-md text-lg font-extrabold mt-0.5 ${
              totalReportsCount > 0 ? 'text-error' : 'text-on-surface'
            }`}
          >
            {totalReportsCount}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setModTab('controls')}
          className="p-2 rounded-xl bg-surface-container-lowest border border-surface-container shadow-xs text-left active:scale-95 transition-transform"
        >
          <span className="block font-label-sm text-[10px] text-secondary font-bold truncate">
            🚓 En vivo
          </span>
          <span className="block font-headline-md text-lg font-extrabold text-primary mt-0.5">
            {liveAlerts.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setShowHealthModal(true)}
          className="p-2 rounded-xl bg-surface-container-lowest border border-surface-container shadow-xs text-left active:scale-95 transition-transform"
        >
          <span className="block font-label-sm text-[10px] text-secondary font-bold truncate">
            ⚠️ Salud
          </span>
          <span
            className={`block font-headline-md text-lg font-extrabold mt-0.5 ${
              recentErrorLogs.length > 0 ? 'text-amber-600' : 'text-tertiary'
            }`}
          >
            {recentErrorLogs.length}
          </span>
        </button>
      </div>

      {feedback && (
        <div className="p-3 rounded-xl bg-tertiary-container/15 text-tertiary font-body-sm text-xs font-bold flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="material-symbols-outlined text-base">check_circle</span>
            <span>{feedback}</span>
          </div>
          <button type="button" onClick={() => setFeedback(null)} className="opacity-70">
            <span className="material-symbols-outlined text-sm">close</span>
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="p-3 rounded-xl bg-error-container text-on-error-container font-body-sm text-xs font-bold flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="material-symbols-outlined text-base">error</span>
            <span>{errorMsg}</span>
          </div>
          <button type="button" onClick={() => setErrorMsg(null)} className="opacity-70">
            <span className="material-symbols-outlined text-sm">close</span>
          </button>
        </div>
      )}

      {/* Contenedor principal con 4 pestañas */}
      <section className="bg-surface-container-lowest rounded-xl p-space-md shadow-md space-y-3 border border-surface-container">
        <div className="grid grid-cols-4 gap-1 p-1 bg-surface-container-low rounded-xl">
          {[
            {
              id: 'pending',
              label: 'Pendientes',
              badge: pendingRequests.length + totalReportsCount,
            },
            { id: 'controls', label: 'Controles', badge: liveAlerts.length },
            { id: 'community', label: 'Comunidad', badge: null },
            { id: 'places', label: 'Lugares', badge: placeReports.length || null },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setModTab(tab.id)}
              className={`py-2 px-1 rounded-lg font-label-sm text-[11px] font-extrabold flex items-center justify-center gap-1 transition-all ${
                modTab === tab.id
                  ? 'bg-primary-container text-on-primary-container shadow-xs'
                  : 'text-secondary'
              }`}
            >
              <span className="truncate">{tab.label}</span>
              {tab.badge !== null && tab.badge > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-black/20 text-[9px]">
                  {tab.badge}
                </span>
              )}
            </button>
          ))}
        </div>

        {/* TAB 1: PENDIENTES (Solicitudes + Reportes de Feria + Reportes de Lugares) */}
        {modTab === 'pending' && (
          <div className="space-y-4 pt-1">
            {/* Solicitudes */}
            <div className="space-y-2">
              <h2 className="font-label-md text-xs font-extrabold text-on-surface uppercase tracking-wide flex items-center gap-1.5">
                <span className="material-symbols-outlined text-base text-primary">badge</span>
                Solicitudes de Cadete / Foto ({pendingRequests.length})
              </h2>

              {pendingRequests.length === 0 ? (
                <div className="p-3 rounded-xl bg-surface-container-low text-center font-body-sm text-xs text-secondary">
                  Sin solicitudes pendientes.
                </div>
              ) : (
                pendingRequests.map((reqUser) => {
                  const cleanWa = (reqUser.whatsapp || '').replace(/\D/g, '');
                  const reqHasCustomPhoto = hasCustomProfilePhoto(reqUser);
                  return (
                    <div
                      key={reqUser.id}
                      className="p-3 rounded-xl bg-surface-container-low border border-surface-container-high space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2.5">
                        <div className="flex items-start gap-2.5 min-w-0">
                          <button
                            type="button"
                            onClick={() => setExpandedPhotoUser(reqUser)}
                            className="relative group flex-shrink-0 cursor-zoom-in rounded-xl overflow-hidden focus:outline-none"
                            title="Tocar para ampliar foto"
                          >
                            <img
                              src={reqUser.avatar_url || DEFAULT_AVATAR_URL}
                              alt={reqUser.full_name || 'Solicitante'}
                              className="w-14 h-14 rounded-xl object-cover border border-surface-container-high"
                            />
                            <span className="absolute bottom-0.5 right-0.5 w-4 h-4 rounded-full bg-black/70 text-white flex items-center justify-center">
                              <span className="material-symbols-outlined text-[11px]">zoom_in</span>
                            </span>
                          </button>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <h4 className="font-label-lg text-sm text-on-surface font-extrabold truncate">
                                {reqUser.full_name || 'Sin nombre'}
                              </h4>
                              <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-800 font-label-sm text-[10px] font-extrabold">
                                {reqUser.vehicle || 'Moto'} • {reqUser.zone || 'Jujuy'}
                              </span>
                            </div>
                            <p className="font-body-sm text-xs text-secondary truncate">
                              {reqUser.email}
                            </p>
                            <p className="font-label-md text-xs text-primary font-extrabold mt-0.5">
                              📱 {reqUser.whatsapp || 'Sin WhatsApp'}
                            </p>
                            <span
                              className={`inline-flex items-center gap-1 mt-1 px-2 py-0.5 rounded-full font-label-sm text-[10px] font-extrabold ${
                                reqHasCustomPhoto
                                  ? 'bg-tertiary-container/20 text-tertiary'
                                  : 'bg-amber-300/60 text-amber-950'
                              }`}
                            >
                              {reqHasCustomPhoto ? '📸 Foto propia' : '⚠️ Foto por defecto'}
                            </span>
                          </div>
                        </div>

                        {cleanWa && (
                          <a
                            href={`https://wa.me/${cleanWa}?text=${encodeURIComponent(
                              `Hola ${reqUser.full_name || ''}, soy administrador de Comuna Rider Jujuy.`
                            )}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex-shrink-0 px-3 py-1.5 rounded-full bg-tertiary-container text-on-tertiary-container font-label-sm text-xs font-extrabold flex items-center gap-1 active:scale-95"
                          >
                            <span className="material-symbols-outlined text-sm">chat</span>
                            WhatsApp
                          </a>
                        )}
                      </div>

                      <div className="grid grid-cols-3 gap-1.5 pt-1">
                        <button
                          type="button"
                          disabled={moderatingUserId === reqUser.id}
                          onClick={() =>
                            handleModerateUser(
                              reqUser.id,
                              {
                                role: 'cadete_verificado',
                                verification_status: 'approved',
                                is_banned: false,
                              },
                              `✅ ${reqUser.full_name || reqUser.email} aprobado como Cadete.`,
                              reqUser
                            )
                          }
                          className="h-9 px-2 rounded-lg bg-tertiary-container text-on-tertiary-container font-label-sm text-[11px] font-extrabold flex items-center justify-center gap-1 active:scale-95 disabled:opacity-50"
                        >
                          <span className="material-symbols-outlined text-sm">check_circle</span>
                          Aprobar N2
                        </button>
                        <button
                          type="button"
                          disabled={moderatingUserId === reqUser.id}
                          onClick={() =>
                            handleModerateUser(
                              reqUser.id,
                              {
                                role: 'cadete_emprendedor',
                                verification_status: 'approved',
                                is_banned: false,
                              },
                              `🛍️ ${reqUser.full_name || reqUser.email} habilitado en Feria.`,
                              reqUser
                            )
                          }
                          className="h-9 px-2 rounded-lg bg-primary-fixed text-primary font-label-sm text-[11px] font-extrabold flex items-center justify-center gap-1 active:scale-95 disabled:opacity-50"
                        >
                          <span className="material-symbols-outlined text-sm">storefront</span>
                          Aprobar Feria
                        </button>
                        <button
                          type="button"
                          disabled={moderatingUserId === reqUser.id}
                          onClick={() => handleRejectUserPhoto(reqUser)}
                          className="h-9 px-2 rounded-lg bg-error-container text-on-error-container font-label-sm text-[11px] font-extrabold flex items-center justify-center gap-1 active:scale-95 disabled:opacity-50"
                        >
                          <span className="material-symbols-outlined text-sm">close</span>
                          Rechazar
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Reportes de Feria + Lugares unificados */}
            <div className="space-y-2 border-t border-surface-container pt-3">
              <h2 className="font-label-md text-xs font-extrabold text-on-surface uppercase tracking-wide flex items-center gap-1.5">
                <span className="material-symbols-outlined text-base text-error">flag</span>
                Reportes de Feria y Lugares ({totalReportsCount})
              </h2>

              {totalReportsCount === 0 ? (
                <div className="p-3 rounded-xl bg-surface-container-low text-center font-body-sm text-xs text-secondary">
                  Sin reportes pendientes en Feria ni en Lugares.
                </div>
              ) : (
                <div className="space-y-2">
                  {feriaReports.map((rep) => (
                    <div
                      key={`feria-${rep.id}`}
                      className="p-3 rounded-xl bg-amber-50 border border-amber-300 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500 text-white font-label-sm text-[10px] font-extrabold uppercase">
                            🛍️ Reporte Feria
                          </span>
                          <p className="font-label-md text-sm font-extrabold text-on-surface mt-1">
                            {rep.itemTitle} {rep.itemPrice ? `(${rep.itemPrice})` : ''}
                          </p>
                          {rep.sellerName && (
                            <p className="font-body-sm text-[11px] text-secondary">
                              Vendedor: {rep.sellerName}
                            </p>
                          )}
                          <p className="font-body-sm text-xs text-on-surface mt-1">
                            Motivo: {rep.reason}
                          </p>
                          <p className="font-body-sm text-[10px] text-secondary mt-0.5">
                            Reportado por: {rep.reporterName}
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          disabled={moderatingFeriaReportId === rep.id}
                          onClick={() => handleDismissFeriaReport(rep)}
                          className="px-2.5 py-1.5 rounded-lg bg-surface-container-highest text-on-surface font-label-sm text-[11px] font-bold disabled:opacity-50"
                        >
                          Descartar
                        </button>
                        <button
                          type="button"
                          disabled={moderatingFeriaReportId === rep.id}
                          onClick={() => handleDeleteFeriaItemFromReport(rep)}
                          className="px-2.5 py-1.5 rounded-lg bg-error text-on-error font-label-sm text-[11px] font-extrabold disabled:opacity-50"
                        >
                          Borrar publicación
                        </button>
                      </div>
                    </div>
                  ))}

                  {placeReports.map((rep) => {
                    const targetPlace = placesById.get(rep.place_id);
                    const targetNote =
                      rep.note_id && targetPlace
                        ? (targetPlace.map_place_notes || []).find((n) => n.id === rep.note_id)
                        : null;

                    return (
                      <div
                        key={`place-${rep.id}`}
                        className="p-3 rounded-xl bg-error-container/20 border border-error/30 space-y-2"
                      >
                        <div className="min-w-0">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-error text-on-error font-label-sm text-[10px] font-extrabold uppercase">
                            {rep.note_id ? 'Nota reportada' : 'Lugar reportado'} •{' '}
                            {reasonLabels[rep.reason] || rep.reason}
                          </span>
                          <p className="font-label-md text-sm font-extrabold text-on-surface mt-1 truncate">
                            {targetPlace?.title || `Lugar ID ${String(rep.place_id).slice(0, 8)}`}
                          </p>
                          {rep.note_id && (
                            <p className="font-body-sm text-[11px] text-on-surface bg-white/75 rounded-lg px-2 py-1 mt-1">
                              <strong>Nota:</strong>{' '}
                              {targetNote
                                ? `"${targetNote.note}" (${targetNote.author_name})`
                                : '(Nota ya eliminada o no cargada)'}
                            </p>
                          )}
                          {rep.details && (
                            <p className="font-body-sm text-[11px] text-secondary mt-1">
                              Motivo: {rep.details}
                            </p>
                          )}
                          <p className="font-body-sm text-[10px] text-secondary mt-0.5">
                            Reportado por: {rep.reporter_name || 'Usuario'}
                          </p>
                        </div>

                        <div className="flex flex-wrap gap-1.5">
                          {targetPlace && (
                            <button
                              type="button"
                              onClick={() => handleFocusPlaceOnMap(targetPlace)}
                              className="px-2.5 py-1 rounded-lg bg-surface-container text-on-surface font-label-sm text-[11px] font-bold flex items-center gap-1"
                            >
                              <span className="material-symbols-outlined text-sm text-primary">
                                pin_drop
                              </span>
                              Ver en mapa
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={moderatingReportId === rep.id}
                            onClick={() => handleDismissPlaceReport(rep)}
                            className="px-2.5 py-1 rounded-lg bg-surface-container-highest text-on-surface font-label-sm text-[11px] font-bold disabled:opacity-50"
                          >
                            Descartar
                          </button>
                          {rep.note_id && targetNote && (
                            <button
                              type="button"
                              disabled={moderatingReportId === rep.id}
                              onClick={() => handleDeleteReportedNote(rep)}
                              className="px-2.5 py-1 rounded-lg bg-amber-500 text-white font-label-sm text-[11px] font-extrabold disabled:opacity-50"
                            >
                              Borrar nota
                            </button>
                          )}
                          {targetPlace && (
                            <button
                              type="button"
                              disabled={moderatingPlaceId === targetPlace.id}
                              onClick={() => handleDeleteModPlace(targetPlace)}
                              className="px-2.5 py-1 rounded-lg bg-error text-on-error font-label-sm text-[11px] font-extrabold disabled:opacity-50"
                            >
                              Borrar lugar
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: CONTROLES (Carga Rápida + Alertas activas en vivo) */}
        {modTab === 'controls' && (
          <div className="space-y-4 pt-1">
            <QuickControlLoader
              activeControls={activeControlsOnly}
              onBatchPublished={async () => {
                await fetchLiveAlerts();
              }}
              onFeedback={(msg) => setFeedback(msg)}
              onError={(msg) => setErrorMsg(msg)}
            />

            <div className="space-y-2 border-t border-surface-container pt-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-label-md text-xs font-extrabold text-on-surface uppercase tracking-wide">
                  Alertas activas en vivo ({filteredLiveAlerts.length})
                </h2>
              </div>

              <div className="flex flex-wrap gap-1">
                {[
                  { id: 'all', label: `Todas (${liveAlerts.length})` },
                  { id: 'sos', label: 'SOS' },
                  { id: 'controles', label: 'Controles' },
                  { id: 'calles', label: 'Calles' },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setAlertFilter(f.id)}
                    className={`px-2.5 py-1 rounded-full font-label-sm text-[11px] font-bold ${
                      alertFilter === f.id
                        ? 'bg-primary-container text-on-primary-container'
                        : 'bg-surface-container-low text-secondary'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <div className="space-y-2 max-h-[50vh] overflow-y-auto pr-0.5">
                {filteredLiveAlerts.length === 0 ? (
                  <p className="font-body-sm text-xs text-secondary text-center py-4">
                    No hay alertas activas en este filtro.
                  </p>
                ) : (
                  filteredLiveAlerts.map((a) => (
                    <div
                      key={a.id}
                      className="p-2.5 rounded-xl bg-surface-container-low border border-surface-container-high flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0 flex-1">
                        <span className="font-label-sm text-[10px] text-primary font-extrabold uppercase block truncate">
                          {a.zone} • {a.badge}
                        </span>
                        <p className="font-label-md text-xs text-on-surface font-bold truncate">
                          {a.title}
                        </p>
                        <p className="font-body-sm text-[11px] text-secondary truncate">
                          Por: {a.author_name || 'Usuario'} • 👍 {a.confirm_count ?? 1}
                        </p>
                      </div>
                      <div className="flex items-center gap-1 flex-shrink-0">
                        <button
                          type="button"
                          onClick={() => handleFocusAlertOnMap(a)}
                          className="px-2 py-1.5 rounded-lg bg-surface-container text-on-surface font-label-sm text-[11px] font-bold flex items-center gap-0.5"
                          title="Ver en mapa"
                        >
                          <span className="material-symbols-outlined text-sm text-primary">
                            pin_drop
                          </span>
                          Mapa
                        </button>
                        <button
                          type="button"
                          disabled={deletingAlertId === a.id}
                          onClick={() => handleDeleteAlertWithConfirm(a)}
                          className="px-2 py-1.5 rounded-lg bg-error-container text-on-error-container font-label-sm text-[11px] font-extrabold flex items-center gap-0.5 active:scale-95 disabled:opacity-50"
                        >
                          <span className="material-symbols-outlined text-sm">delete</span>
                          {deletingAlertId === a.id ? '...' : 'Borrar'}
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: COMUNIDAD (Buscador server-side sanitizado + Avisos Oficiales) */}
        {modTab === 'community' && (
          <div className="space-y-4 pt-1">
            {/* Buscador server-side */}
            <div className="space-y-2">
              <div className="flex flex-wrap gap-1">
                {[
                  { id: 'all', label: 'Todos' },
                  { id: 'admins', label: 'Admins' },
                  { id: 'banned', label: 'Baneados' },
                  { id: 'no_photo', label: 'Sin foto' },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setCommunityFilter(f.id)}
                    className={`px-2.5 py-1 rounded-full font-label-sm text-[11px] font-bold ${
                      communityFilter === f.id
                        ? 'bg-primary-container text-on-primary-container'
                        : 'bg-surface-container-low text-secondary'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <input
                type="text"
                maxLength={60}
                value={communitySearch}
                onChange={(e) => setCommunitySearch(e.target.value)}
                placeholder="Buscar por nombre, email, WhatsApp o zona..."
                className="w-full h-10 px-3 rounded-xl bg-surface-container-low border border-surface-container-high font-body-sm text-sm text-on-surface focus:outline-none"
              />

              <div className="space-y-2 max-h-[50vh] overflow-y-auto pr-0.5">
                {loadingCommunity && communityUsers.length === 0 ? (
                  <p className="font-body-sm text-xs text-secondary text-center py-4">
                    Buscando usuarios...
                  </p>
                ) : communityUsers.length === 0 ? (
                  <p className="font-body-sm text-xs text-secondary text-center py-4">
                    No se encontraron usuarios.
                  </p>
                ) : (
                  communityUsers.map((u) => {
                    const targetIsSuperAdmin = isProfileSuperAdmin(u);
                    const targetIsAdmin = u.role === 'admin';
                    const canEditTarget =
                      !targetIsSuperAdmin && (isSuperAdmin || !targetIsAdmin);

                    return (
                      <div
                        key={u.id}
                        className={`p-2.5 rounded-xl border space-y-2 ${
                          u.is_banned
                            ? 'bg-error-container/30 border-error'
                            : targetIsSuperAdmin
                              ? 'bg-amber-50 border-amber-300'
                              : 'bg-surface-container-low border-surface-container-high'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <button
                              type="button"
                              onClick={() => setExpandedPhotoUser(u)}
                              className="relative group flex-shrink-0 cursor-zoom-in rounded-full overflow-hidden focus:outline-none"
                              title="Tocar para ampliar foto"
                            >
                              <img
                                src={u.avatar_url || DEFAULT_AVATAR_URL}
                                alt={u.full_name || 'Usuario'}
                                className="w-10 h-10 rounded-full object-cover border border-surface-container-high"
                              />
                            </button>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <p className="font-label-md text-xs text-on-surface font-extrabold truncate">
                                  {u.full_name || 'Usuario'}{' '}
                                  {u.is_banned && (
                                    <span className="text-error font-extrabold">(BANEADO)</span>
                                  )}
                                </p>
                                {targetIsSuperAdmin ? (
                                  <span className="px-1.5 py-0.2 rounded-full bg-amber-300/80 text-amber-950 font-label-sm text-[9px] font-extrabold">
                                    👑 Super Admin
                                  </span>
                                ) : targetIsAdmin ? (
                                  <span className="px-1.5 py-0.2 rounded-full bg-primary-fixed text-primary font-label-sm text-[9px] font-extrabold">
                                    🛡️ Admin
                                  </span>
                                ) : (
                                  <span
                                    className={`px-1.5 py-0.2 rounded-full font-label-sm text-[9px] font-extrabold ${
                                      hasCustomProfilePhoto(u)
                                        ? 'bg-tertiary-container/20 text-tertiary'
                                        : 'bg-surface-container text-secondary'
                                    }`}
                                  >
                                    {hasCustomProfilePhoto(u) ? '📸 Foto' : 'Sin foto'}
                                  </span>
                                )}
                              </div>
                              <p className="font-body-sm text-[11px] text-secondary truncate">
                                {u.email} {u.whatsapp ? `• ${u.whatsapp}` : ''}
                              </p>
                            </div>
                          </div>

                          {canEditTarget && (
                            <button
                              type="button"
                              disabled={moderatingUserId === u.id}
                              onClick={() => handleBanToggleWithConfirm(u)}
                              className={`px-2.5 py-1 rounded-full font-label-sm text-[10px] font-extrabold flex-shrink-0 disabled:opacity-50 ${
                                u.is_banned
                                  ? 'bg-tertiary-container text-on-tertiary-container'
                                  : 'bg-error-container text-on-error-container'
                              }`}
                            >
                              {u.is_banned ? 'Desbanear' : 'Banear'}
                            </button>
                          )}
                        </div>

                        {canEditTarget ? (
                          <div className="flex items-center gap-2">
                            <span className="font-label-sm text-[10px] text-secondary uppercase font-bold">
                              Rol:
                            </span>
                            <select
                              disabled={moderatingUserId === u.id}
                              value={u.role || 'ciudadano'}
                              onChange={(e) => handleRoleChangeWithConfirm(u, e.target.value)}
                              className="flex-1 h-8 px-2 rounded-lg bg-surface-container-lowest font-label-sm text-xs text-on-surface border border-surface-container-high"
                            >
                              <option value="ciudadano">Ciudadano</option>
                              <option value="cadete_verificado">Cadete Verificado</option>
                              <option value="cadete_emprendedor">Emprendedor (Feria)</option>
                              {isSuperAdmin && <option value="admin">Administrador</option>}
                            </select>
                          </div>
                        ) : (
                          <p className="font-label-sm text-[10px] text-secondary font-bold">
                            {targetIsSuperAdmin
                              ? '🔒 Cuenta Super Admin protegida'
                              : '🔒 Solo el Super Admin puede modificar administradores'}
                          </p>
                        )}
                      </div>
                    );
                  })
                )}

                {communityHasMore && (
                  <button
                    type="button"
                    disabled={loadingCommunity}
                    onClick={() =>
                      fetchCommunityUsers({ page: communityPage + 1, append: true })
                    }
                    className="w-full h-9 rounded-xl bg-surface-container text-on-surface font-label-sm text-xs font-extrabold disabled:opacity-50"
                  >
                    {loadingCommunity ? 'Cargando...' : 'Cargar más usuarios'}
                  </button>
                )}
              </div>
            </div>

            {/* Avisos Oficiales */}
            <div className="space-y-2.5 border-t border-surface-container pt-3">
              <h2 className="font-label-md text-xs font-extrabold text-on-surface uppercase tracking-wide flex items-center gap-1.5">
                <span className="material-symbols-outlined text-base text-primary">campaign</span>
                Avisos Oficiales ({activeAnnouncements.length})
              </h2>

              <form
                onSubmit={handlePublishNotice}
                className="p-3 rounded-xl bg-surface-container-low border border-surface-container-high space-y-2"
              >
                <input
                  type="text"
                  maxLength={120}
                  value={noticeTitle}
                  onChange={(e) => setNoticeTitle(e.target.value)}
                  placeholder="Título del aviso oficial..."
                  className="w-full h-9 px-3 rounded-lg bg-surface-container-lowest border border-surface-container-high font-body-sm text-xs text-on-surface"
                />
                <textarea
                  rows={2}
                  maxLength={900}
                  value={noticeBody}
                  onChange={(e) => setNoticeBody(e.target.value)}
                  placeholder="Mensaje para los cadetes..."
                  className="w-full p-2.5 rounded-lg bg-surface-container-lowest border border-surface-container-high font-body-sm text-xs text-on-surface resize-none"
                />
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={noticePriority}
                    onChange={(e) => setNoticePriority(e.target.value)}
                    className="h-9 px-2 rounded-lg bg-surface-container-lowest border border-surface-container-high font-label-sm text-xs text-on-surface"
                  >
                    <option value="info">Aviso Oficial</option>
                    <option value="importante">Importante</option>
                    <option value="urgente">Urgente</option>
                  </select>
                  <select
                    value={noticeExpiry}
                    onChange={(e) => setNoticeExpiry(e.target.value)}
                    className="h-9 px-2 rounded-lg bg-surface-container-lowest border border-surface-container-high font-label-sm text-xs text-on-surface"
                  >
                    {EXPIRY_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        Duración: {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="submit"
                  disabled={savingNotice}
                  className="w-full h-9 rounded-lg bg-primary-container text-on-primary-container font-label-sm text-xs font-extrabold disabled:opacity-50"
                >
                  {savingNotice ? 'Publicando...' : 'Publicar Aviso Oficial'}
                </button>
              </form>

              {activeAnnouncements.length > 0 && (
                <div className="space-y-1.5">
                  {activeAnnouncements.map((notice) => {
                    const pStyle = PRIORITY_STYLES[notice.priority] || PRIORITY_STYLES.info;
                    return (
                      <div
                        key={notice.id}
                        className={`p-2.5 rounded-xl border flex items-start justify-between gap-2 ${pStyle.cardClass}`}
                      >
                        <div className="min-w-0">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-full font-label-sm text-[9px] font-extrabold uppercase ${pStyle.badgeClass}`}
                          >
                            {pStyle.label}
                          </span>
                          <p className="font-label-md text-xs font-extrabold text-on-surface mt-1">
                            {notice.title}
                          </p>
                          <p className="font-body-sm text-[11px] text-secondary line-clamp-2">
                            {notice.body}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={deletingNoticeId === notice.id}
                          onClick={() => handleDeleteNotice(notice)}
                          className="w-7 h-7 rounded-lg bg-white/80 text-error flex items-center justify-center flex-shrink-0"
                        >
                          <span className="material-symbols-outlined text-sm">delete</span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 4: LUGARES PERMANENTES */}
        {modTab === 'places' && (
          <div className="space-y-3 pt-1">
            <h2 className="font-label-md text-xs font-extrabold text-on-surface">
              Catálogo de Lugares ({filteredPlaces.length})
            </h2>

            <div className="flex flex-wrap gap-1">
              {[
                { id: 'all', label: 'Todos' },
                { id: 'unverified', label: 'Sin verificar' },
                { id: 'gomeria', label: 'Gomerías' },
                { id: 'negocio', label: 'Negocios' },
                { id: 'cliente', label: 'Clientes' },
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setModPlaceFilter(f.id)}
                  className={`px-2.5 py-1 rounded-full font-label-sm text-[11px] font-bold ${
                    modPlaceFilter === f.id
                      ? 'bg-[#005A7D] text-white'
                      : 'bg-surface-container-low text-secondary'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <input
              type="text"
              value={modPlaceSearch}
              onChange={(e) => setModPlaceSearch(e.target.value)}
              placeholder="Buscar lugar por nombre, zona o autor..."
              className="w-full h-9 px-3 rounded-xl bg-surface-container-low font-body-sm text-xs text-on-surface focus:outline-none border border-surface-container-high"
            />

            <div className="space-y-2 max-h-[52vh] overflow-y-auto pr-0.5">
              {filteredPlaces.length === 0 ? (
                <p className="font-body-sm text-xs text-secondary text-center py-4">
                  No hay lugares que coincidan con el filtro.
                </p>
              ) : (
                filteredPlaces.map((place) => {
                  const notesCount = Array.isArray(place.map_place_notes)
                    ? place.map_place_notes.length
                    : 0;
                  const typeBadge =
                    place.place_type === 'gomeria'
                      ? '🔧 Gomería'
                      : place.place_type === 'negocio'
                        ? '🏪 Negocio'
                        : '📋 Cliente';
                  return (
                    <div
                      key={place.id}
                      className="p-2.5 rounded-xl bg-surface-container-low border border-surface-container-high space-y-2"
                    >
                      <div className="flex items-start gap-2.5">
                        {place.image_url && place.place_type !== 'cliente' && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedPlacePhoto({
                                url: place.image_url,
                                title: place.title,
                                subtitle: `${typeBadge} • ${place.zone}`,
                              })
                            }
                            className="w-12 h-12 rounded-lg overflow-hidden border border-surface-container-high shrink-0 cursor-zoom-in"
                            title="Ampliar foto del lugar"
                          >
                            <img
                              src={place.image_url}
                              alt={place.title}
                              className="w-full h-full object-cover"
                            />
                          </button>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-label-sm text-[10px] font-extrabold text-[#005A7D] uppercase">
                              {typeBadge} • {place.zone}
                            </span>
                            <span
                              className={`px-1.5 py-0.2 rounded-full font-label-sm text-[10px] font-bold ${
                                place.verified
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-amber-100 text-amber-900'
                              }`}
                            >
                              {place.verified ? 'Verificado' : 'Sin verificar'}
                            </span>
                          </div>
                          <p className="font-label-md text-xs font-extrabold text-on-surface truncate mt-0.5">
                            {place.title}
                          </p>
                          <p className="font-body-sm text-[11px] text-secondary truncate">
                            Por: {place.author_name || 'Cadete'} • {notesCount} notas •{' '}
                            {place.reports_count || 1}{' '}
                            {place.place_type === 'cliente' ? 'reportes' : 'cadetes'}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          disabled={moderatingPlaceId === place.id}
                          onClick={() => handleToggleVerifyPlace(place)}
                          className={`px-2.5 py-1 rounded-lg font-label-sm text-[11px] font-extrabold disabled:opacity-50 ${
                            place.verified
                              ? 'bg-surface-container text-secondary'
                              : 'bg-tertiary-container text-on-tertiary-container'
                          }`}
                        >
                          {place.verified ? 'Quitar verif.' : 'Aprobar / Verificar'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleFocusPlaceOnMap(place)}
                          className="px-2.5 py-1 rounded-lg bg-surface-container text-on-surface font-label-sm text-[11px] font-bold flex items-center gap-1"
                        >
                          <span className="material-symbols-outlined text-sm text-primary">
                            pin_drop
                          </span>
                          Ver en mapa
                        </button>
                        <button
                          type="button"
                          disabled={moderatingPlaceId === place.id}
                          onClick={() => handleDeleteModPlace(place)}
                          className="px-2.5 py-1 rounded-lg bg-error-container text-on-error-container font-label-sm text-[11px] font-extrabold flex items-center gap-1 disabled:opacity-50"
                        >
                          <span className="material-symbols-outlined text-sm">delete</span>
                          Borrar
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </section>

      {/* LIGHTBOX ADMIN: Foto de perfil */}
      {expandedPhotoUser && (
        <div
          onClick={() => setExpandedPhotoUser(null)}
          className="fixed inset-0 z-[110] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-surface-container-lowest w-full max-w-sm rounded-2xl p-space-md shadow-2xl space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="font-headline-md text-headline-md text-on-surface font-extrabold truncate">
                  {expandedPhotoUser.full_name || 'Usuario'}
                </h3>
                <p className="font-body-sm text-[11px] text-secondary truncate">
                  {expandedPhotoUser.email}
                  {expandedPhotoUser.whatsapp ? ` • ${expandedPhotoUser.whatsapp}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setExpandedPhotoUser(null)}
                className="w-8 h-8 rounded-full bg-surface-container flex items-center justify-center text-secondary flex-shrink-0"
              >
                <span className="material-symbols-outlined text-base">close</span>
              </button>
            </div>

            <div className="rounded-2xl overflow-hidden bg-surface-container border border-surface-container-high">
              <img
                src={expandedPhotoUser.avatar_url || DEFAULT_AVATAR_URL}
                alt={expandedPhotoUser.full_name || 'Foto de perfil'}
                className="w-full max-h-[60vh] object-contain mx-auto"
              />
            </div>

            {!isProfileSuperAdmin(expandedPhotoUser) &&
              (isSuperAdmin || expandedPhotoUser.role !== 'admin') && (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={moderatingUserId === expandedPhotoUser.id}
                    onClick={() =>
                      handleModerateUser(
                        expandedPhotoUser.id,
                        {
                          role: 'cadete_emprendedor',
                          verification_status: 'approved',
                          is_banned: false,
                        },
                        `🛍️ ${expandedPhotoUser.full_name || expandedPhotoUser.email} habilitado en Feria.`,
                        expandedPhotoUser
                      )
                    }
                    className="h-11 rounded-xl bg-tertiary-container text-on-tertiary-container font-label-sm text-xs font-extrabold flex items-center justify-center gap-1 active:scale-95 disabled:opacity-50"
                  >
                    <span className="material-symbols-outlined text-base">check_circle</span>
                    Aprobar Feria
                  </button>
                  <button
                    type="button"
                    disabled={moderatingUserId === expandedPhotoUser.id}
                    onClick={() => handleRejectUserPhoto(expandedPhotoUser)}
                    className="h-11 rounded-xl bg-error-container text-on-error-container font-label-sm text-xs font-extrabold flex items-center justify-center gap-1 active:scale-95 disabled:opacity-50"
                  >
                    <span className="material-symbols-outlined text-base">close</span>
                    Rechazar Foto
                  </button>
                </div>
              )}
          </div>
        </div>
      )}

      {/* LIGHTBOX ADMIN: Foto de lugar */}
      {expandedPlacePhoto && (
        <div
          onClick={() => setExpandedPlacePhoto(null)}
          className="fixed inset-0 z-[125] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-surface-container-lowest w-full max-w-sm rounded-2xl p-4 shadow-2xl space-y-3 border border-surface-container"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="font-headline-md text-headline-md text-on-surface font-extrabold truncate">
                  {expandedPlacePhoto.title}
                </h3>
                {expandedPlacePhoto.subtitle && (
                  <p className="font-body-sm text-[11px] text-secondary truncate">
                    {expandedPlacePhoto.subtitle}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setExpandedPlacePhoto(null)}
                className="w-8 h-8 rounded-full bg-surface-container flex items-center justify-center text-secondary flex-shrink-0"
              >
                <span className="material-symbols-outlined text-base">close</span>
              </button>
            </div>
            <div className="rounded-2xl overflow-hidden bg-surface-container border border-surface-container-high">
              <img
                src={expandedPlacePhoto.url}
                alt={expandedPlacePhoto.title}
                className="w-full max-h-[60vh] object-contain mx-auto"
              />
            </div>
          </div>
        </div>
      )}

      {/* MODAL SALUD Y MANTENIMIENTO SUPER ADMIN */}
      {showHealthModal && (
        <div
          onClick={() => setShowHealthModal(false)}
          className="fixed inset-0 z-[125] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-surface-container-lowest w-full max-w-md rounded-2xl p-4 shadow-2xl space-y-3 border border-surface-container"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-headline-md text-sm font-extrabold text-on-surface flex items-center gap-1.5">
                <span className="material-symbols-outlined text-lg text-amber-600">
                  monitoring
                </span>
                Salud del sistema (últimas 24 h)
              </h3>
              <button
                type="button"
                onClick={() => setShowHealthModal(false)}
                className="w-8 h-8 rounded-full bg-surface-container flex items-center justify-center text-secondary"
              >
                <span className="material-symbols-outlined text-base">close</span>
              </button>
            </div>

            <div className="space-y-1.5 max-h-[45vh] overflow-y-auto">
              {recentErrorLogs.length === 0 ? (
                <div className="p-3 rounded-xl bg-tertiary-container/15 text-tertiary font-body-sm text-xs font-bold text-center">
                  ✅ Sin errores de cliente registrados en las últimas 24 horas.
                </div>
              ) : (
                recentErrorLogs.map((log) => (
                  <div
                    key={log.id}
                    className="p-2.5 rounded-xl bg-surface-container-low border border-surface-container-high space-y-0.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-label-sm text-[10px] font-extrabold text-error truncate">
                        {log.scope} {log.route ? `• ${log.route}` : ''}
                      </span>
                      <span className="font-body-sm text-[10px] text-secondary flex-shrink-0">
                        {new Date(log.created_at).toLocaleTimeString('es-AR', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                    <p className="font-body-sm text-[11px] text-on-surface break-words">
                      {log.message}
                    </p>
                  </div>
                ))
              )}
            </div>

            {isSuperAdmin && (
              <div className="pt-2 border-t border-surface-container space-y-1.5">
                <button
                  type="button"
                  disabled={runningCleanup}
                  onClick={handleRunCleanup}
                  className="w-full h-10 rounded-xl bg-primary-container text-on-primary-container font-label-md text-xs font-extrabold flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <span className="material-symbols-outlined text-base">cleaning_services</span>
                  {runningCleanup ? 'Limpiando...' : 'Limpiar registros expirados (Super Admin)'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
