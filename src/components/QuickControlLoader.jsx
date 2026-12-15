import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { GRAN_JUJUY_BOUNDS, JUJUY_MACRO_ZONES } from './JujuyMap';
import {
  MACRO_ZONES,
  DUPLICATE_RADIUS_METERS,
  isValidJujuyCoords,
  normalizeMacroZone,
  parseExtraJsonSafe,
  isControlAlertActive,
} from '../lib/controlQuickLoaderUtils';
import { calculateDistanceMeters, isMissingRelationError } from '../lib/placeMatchUtils';
import { fetchWithTimeout, toFriendlyErrorMessage, logClientError } from '../lib/errorUtils';
import { useModalBackHandler } from '../lib/useModalBackHandler';

function LeafletControlPinPicker({
  lat,
  lng,
  zone = 'Centro y Barrios',
  activeControls = [],
  onChangeCoords,
  heightClass = 'h-44',
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const markerRef = useRef(null);
  const activeLayerRef = useRef(null);
  const onChangeRef = useRef(onChangeCoords);

  useEffect(() => {
    onChangeRef.current = onChangeCoords;
  }, [onChangeCoords]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const macro = JUJUY_MACRO_ZONES[zone] || JUJUY_MACRO_ZONES['Centro y Barrios'];
    const initialCenter = isValidJujuyCoords(lat, lng) ? [lat, lng] : macro.center;

    const map = L.map(containerRef.current, {
      center: initialCenter,
      zoom: isValidJujuyCoords(lat, lng) ? 16 : 14,
      minZoom: 11,
      maxZoom: 18,
      maxBounds: GRAN_JUJUY_BOUNDS,
      maxBoundsViscosity: 0.9,
      zoomControl: true,
    });

    L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
      {
        attribution: 'Tiles &copy; Esri',
        minZoom: 11,
        maxZoom: 18,
        bounds: GRAN_JUJUY_BOUNDS,
      }
    ).addTo(map);

    const activeLayer = L.layerGroup().addTo(map);
    activeLayerRef.current = activeLayer;

    map.on('click', (e) => {
      const nextLat = Number(e.latlng.lat.toFixed(6));
      const nextLng = Number(e.latlng.lng.toFixed(6));
      if (!isValidJujuyCoords(nextLat, nextLng)) return;
      onChangeRef.current?.(nextLat, nextLng);
    });

    mapRef.current = map;
    const timer = setTimeout(() => map.invalidateSize(), 120);

    return () => {
      clearTimeout(timer);
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
      activeLayerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (isValidJujuyCoords(lat, lng)) {
      const pos = [lat, lng];
      if (!markerRef.current) {
        const pinIcon = L.divIcon({
          className: 'quick-control-pin-icon',
          html: `<div style="width:28px;height:28px;border-radius:9999px;background:#ea0029;border:3px solid #ffffff;box-shadow:0 3px 10px rgba(0,0,0,0.4);display:flex;align-items:center;justify-content:center;color:#fff;font-size:14px;">🚓</div>`,
          iconSize: [28, 28],
          iconAnchor: [14, 14],
        });
        markerRef.current = L.marker(pos, { icon: pinIcon, draggable: true }).addTo(map);
        markerRef.current.on('dragend', (ev) => {
          const p = ev.target.getLatLng();
          const nextLat = Number(p.lat.toFixed(6));
          const nextLng = Number(p.lng.toFixed(6));
          if (isValidJujuyCoords(nextLat, nextLng)) {
            onChangeRef.current?.(nextLat, nextLng);
          }
        });
      } else {
        markerRef.current.setLatLng(pos);
      }
      map.panTo(pos, { animate: true });
    } else if (markerRef.current) {
      map.removeLayer(markerRef.current);
      markerRef.current = null;
      const macro = JUJUY_MACRO_ZONES[zone] || JUJUY_MACRO_ZONES['Centro y Barrios'];
      map.panTo(macro.center, { animate: true });
    }
  }, [lat, lng, zone]);

  useEffect(() => {
    const layer = activeLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    (Array.isArray(activeControls) ? activeControls : []).forEach((ctrl) => {
      if (!isValidJujuyCoords(ctrl.lat, ctrl.lng)) return;
      L.circleMarker([ctrl.lat, ctrl.lng], {
        radius: 6,
        color: '#b45309',
        fillColor: '#f59e0b',
        fillOpacity: 0.85,
        weight: 2,
      })
        .bindTooltip(ctrl.title || 'Control activo', { direction: 'top' })
        .addTo(layer);
    });
  }, [activeControls]);

  return (
    <div
      ref={containerRef}
      className={`w-full ${heightClass} rounded-xl overflow-hidden border border-surface-container-high bg-surface-container-low z-0`}
    />
  );
}

const STATUS_META = {
  ready_create: {
    label: '🟢 Nuevo',
    badgeClass: 'bg-emerald-100 text-emerald-900',
    borderClass: 'border-emerald-300 bg-emerald-50/40',
  },
  duplicate_active: {
    label: '🟡 Ya activo',
    badgeClass: 'bg-amber-100 text-amber-900',
    borderClass: 'border-amber-300 bg-amber-50/40',
  },
  ready_clear: {
    label: '🔴 Levantado',
    badgeClass: 'bg-rose-100 text-rose-900',
    borderClass: 'border-rose-300 bg-rose-50/40',
  },
  needs_pin: {
    label: '🟠 Ubicar en mapa',
    badgeClass: 'bg-orange-100 text-orange-900',
    borderClass: 'border-orange-300 bg-orange-50/40',
  },
};

export default function QuickControlLoader({
  activeControls = [],
  onBatchPublished,
  onFeedback,
  onError,
}) {
  const { user, isAdmin } = useAuth();
  const [subMode, setSubMode] = useState('whatsapp'); // 'whatsapp' | 'presets'
  const [presets, setPresets] = useState([]);
  const [loadingPresets, setLoadingPresets] = useState(false);
  const [migrationMissing, setMigrationMissing] = useState(false);

  // Modo Pegar WhatsApp (IA)
  const [rawText, setRawText] = useState('');
  const [interpreting, setInterpreting] = useState(false);
  const [interpretMode, setInterpretMode] = useState(null); // 'gemini' | 'preset_fallback'
  const [textHash, setTextHash] = useState(null);
  const [recentDupInfo, setRecentDupInfo] = useState(null);
  const [previewItems, setPreviewItems] = useState([]);
  const [editingMapItemId, setEditingMapItemId] = useState(null);
  const [expandedMapItemId, setExpandedMapItemId] = useState(null);

  // Modo Puntos Frecuentes (1 toque + CRUD)
  const [selectedPresetIds, setSelectedPresetIds] = useState([]);
  const [showPresetForm, setShowPresetForm] = useState(false);
  const [editingPresetId, setEditingPresetId] = useState(null);
  const [presetName, setPresetName] = useState('');
  const [presetZone, setPresetZone] = useState('Centro y Barrios');
  const [presetAliases, setPresetAliases] = useState('');
  const [presetLat, setPresetLat] = useState(-24.1858);
  const [presetLng, setPresetLng] = useState(-65.2995);
  const [savingPreset, setSavingPreset] = useState(false);
  const [deletingPresetId, setDeletingPresetId] = useState(null);

  // Publicación de lote (anti doble clic)
  const [publishingBatch, setPublishingBatch] = useState(false);

  const expandedItem = useMemo(
    () => previewItems.find((it) => it.tempId === expandedMapItemId) || null,
    [previewItems, expandedMapItemId]
  );

  useModalBackHandler(Boolean(expandedMapItemId), () => setExpandedMapItemId(null));

  const activeOnlyControls = useMemo(
    () => (Array.isArray(activeControls) ? activeControls.filter((a) => isControlAlertActive(a)) : []),
    [activeControls]
  );

  const fetchPresets = useCallback(async () => {
    if (!isSupabaseConfigured || !isAdmin) return;
    setLoadingPresets(true);
    try {
      const { data, error } = await supabase
        .from('control_presets')
        .select('*')
        .order('usage_count', { ascending: false })
        .order('name', { ascending: true })
        .limit(100);

      if (error) {
        if (isMissingRelationError(error)) {
          setMigrationMissing(true);
          setPresets([]);
          return;
        }
        throw error;
      }
      setMigrationMissing(false);
      setPresets(Array.isArray(data) ? data : []);
    } catch (err) {
      logClientError({
        scope: 'moderador.fetch_presets',
        error: err,
        route: '/moderador',
        userId: user?.id,
      });
    } finally {
      setLoadingPresets(false);
    }
  }, [isAdmin, user?.id]);

  useEffect(() => {
    fetchPresets();
  }, [fetchPresets]);

  const presetActiveMatchMap = useMemo(() => {
    const map = new Map();
    const nowMs = Date.now();
    for (const preset of presets) {
      let match = null;
      for (const ctrl of activeOnlyControls) {
        const extra = parseExtraJsonSafe(ctrl.extra);
        const samePreset = extra.presetId && String(extra.presetId) === String(preset.id);
        const dist = calculateDistanceMeters(preset.lat, preset.lng, ctrl.lat, ctrl.lng);
        if (samePreset || dist <= DUPLICATE_RADIUS_METERS) {
          match = ctrl;
          break;
        }
      }
      if (match) {
        const createdMs = match.created_at ? new Date(match.created_at).getTime() : nowMs;
        map.set(preset.id, {
          alertId: match.id,
          minutesAgo: Math.max(0, Math.round((nowMs - createdMs) / 60000)),
        });
      }
    }
    return map;
  }, [presets, activeOnlyControls]);

  const handleInterpretWhatsApp = async () => {
    if (interpreting) return;
    const clean = rawText.trim();
    if (clean.length < 10) {
      onError?.('Pegá un mensaje de al menos 10 caracteres.');
      return;
    }

    onError?.(null);
    onFeedback?.(null);
    setInterpreting(true);

    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const accessToken = session?.access_token;
      if (!accessToken) {
        throw new Error('Sesión expirada. Volvé a iniciar sesión.');
      }

      const response = await fetchWithTimeout(
        '/api/interpretar-controles',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({ rawText: clean.slice(0, 2000) }),
        },
        25000
      );

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data?.error || `Error del intérprete (${response.status})`);
      }

      setInterpretMode(data.mode || 'preset_fallback');
      setTextHash(data.textHash || null);
      setRecentDupInfo(data.recentDuplicateImport || null);

      const nextItems = (Array.isArray(data.items) ? data.items : []).map((item) => ({
        ...item,
        selected: Boolean(item.defaultSelected),
        saveAsPreset: false,
      }));

      setPreviewItems(nextItems);
      const firstNeedsPin = nextItems.find((i) => i.status === 'needs_pin');
      setEditingMapItemId(firstNeedsPin ? firstNeedsPin.tempId : null);

      if (nextItems.length === 0) {
        onFeedback?.(
          'No se detectaron puntos conocidos ni direcciones claras. Podés agregar un punto manualmente o usar Puntos Frecuentes.'
        );
      }
    } catch (err) {
      logClientError({
        scope: 'moderador.interpret_controls',
        error: err,
        route: '/moderador',
        userId: user?.id,
      });
      onError?.(
        toFriendlyErrorMessage(err, 'No se pudo interpretar el mensaje. Usá Puntos Frecuentes.')
      );
    } finally {
      setInterpreting(false);
    }
  };

  const handleAddManualPreviewCard = () => {
    const newId = `manual-${Date.now()}`;
    setPreviewItems((prev) => [
      ...prev,
      {
        tempId: newId,
        status: 'needs_pin',
        defaultSelected: false,
        selected: false,
        title: 'Control policial',
        note: '',
        zone: 'Centro y Barrios',
        lat: null,
        lng: null,
        presetId: null,
        matchedAlertId: null,
        matchedMinutesAgo: null,
        evidenceSnippet: '',
        confidence: 'medium',
        saveAsPreset: false,
      },
    ]);
    setEditingMapItemId(newId);
  };

  const updatePreviewItem = (tempId, patch) => {
    setPreviewItems((prev) =>
      prev.map((item) => {
        if (item.tempId !== tempId) return item;
        const next = { ...item, ...patch };
        if (
          next.status === 'needs_pin' &&
          isValidJujuyCoords(next.lat, next.lng)
        ) {
          next.status = 'ready_create';
          next.selected = true;
        }
        return next;
      })
    );
  };

  const removePreviewItem = (tempId) => {
    setPreviewItems((prev) => prev.filter((item) => item.tempId !== tempId));
    if (editingMapItemId === tempId) setEditingMapItemId(null);
    if (expandedMapItemId === tempId) setExpandedMapItemId(null);
  };

  const selectedPreviewBatch = useMemo(
    () =>
      previewItems.filter((item) => {
        if (!item.selected) return false;
        if (item.status === 'ready_clear' || item.status === 'duplicate_active') {
          return Boolean(item.matchedAlertId);
        }
        return isValidJujuyCoords(item.lat, item.lng) && String(item.title || '').trim().length >= 3;
      }),
    [previewItems]
  );

  const handlePublishPreviewBatch = async () => {
    if (publishingBatch || selectedPreviewBatch.length === 0) return;
    onError?.(null);
    onFeedback?.(null);
    setPublishingBatch(true);

    try {
      const rpcItems = selectedPreviewBatch.slice(0, 15).map((item) => {
        const action =
          item.status === 'ready_clear'
            ? 'clear'
            : item.status === 'duplicate_active'
              ? 'confirm'
              : 'create';
        return {
          action,
          title: String(item.title || '').trim().slice(0, 90),
          note: String(item.note || '').trim().slice(0, 1200),
          zone: normalizeMacroZone(item.zone),
          lat: item.lat,
          lng: item.lng,
          presetId: item.presetId || null,
          targetAlertId: item.matchedAlertId || null,
          saveAsPreset: Boolean(item.saveAsPreset && !item.presetId && action === 'create'),
          presetAliases: item.saveAsPreset
            ? [String(item.title || '').trim().toLowerCase()]
            : [],
        };
      });

      const { data, error } = await supabase.rpc('publish_control_batch', {
        p_items: rpcItems,
        p_text_hash: textHash || null,
      });

      if (error) throw error;

      const summaryParts = [];
      if (data?.created) summaryParts.push(`${data.created} nuevos`);
      if ((data?.confirmed || 0) + (data?.deduped || 0) > 0) {
        summaryParts.push(`${(data?.confirmed || 0) + (data?.deduped || 0)} confirmados`);
      }
      if (data?.cleared) summaryParts.push(`${data.cleared} levantados`);
      if (data?.presetsSaved) summaryParts.push(`${data.presetsSaved} guardados en frecuentes`);

      onFeedback?.(
        `✅ Lote aplicado (${summaryParts.join(' • ') || 'sin cambios'}).`
      );
      setPreviewItems([]);
      setRawText('');
      setTextHash(null);
      setRecentDupInfo(null);
      setInterpretMode(null);
      setEditingMapItemId(null);
      await fetchPresets();
      await onBatchPublished?.(data);
    } catch (err) {
      logClientError({
        scope: 'moderador.publish_control_batch',
        error: err,
        route: '/moderador',
        userId: user?.id,
      });
      onError?.(toFriendlyErrorMessage(err, 'No se pudo aplicar el lote de controles.'));
    } finally {
      setPublishingBatch(false);
    }
  };

  const handleTogglePresetSelection = (presetId) => {
    setSelectedPresetIds((prev) =>
      prev.includes(presetId) ? prev.filter((id) => id !== presetId) : [...prev, presetId]
    );
  };

  const handlePublishPresetsBatch = async () => {
    if (publishingBatch || selectedPresetIds.length === 0) return;
    onError?.(null);
    onFeedback?.(null);
    setPublishingBatch(true);

    try {
      const selectedPresets = presets.filter((p) => selectedPresetIds.includes(p.id)).slice(0, 15);
      const rpcItems = selectedPresets.map((preset) => {
        const activeMatch = presetActiveMatchMap.get(preset.id);
        if (activeMatch) {
          return {
            action: 'confirm',
            title: preset.name,
            note: '',
            zone: preset.zone,
            lat: preset.lat,
            lng: preset.lng,
            presetId: preset.id,
            targetAlertId: activeMatch.alertId,
            saveAsPreset: false,
          };
        }
        return {
          action: 'create',
          title: preset.name,
          note: 'Control policial reportado por Moderación.',
          zone: preset.zone,
          lat: preset.lat,
          lng: preset.lng,
          presetId: preset.id,
          targetAlertId: null,
          saveAsPreset: false,
        };
      });

      const { data, error } = await supabase.rpc('publish_control_batch', {
        p_items: rpcItems,
        p_text_hash: null,
      });

      if (error) throw error;

      const totalConfirmed = (data?.confirmed || 0) + (data?.deduped || 0);
      onFeedback?.(
        `✅ Puntos frecuentes aplicados (${data?.created || 0} nuevos • ${totalConfirmed} confirmados).`
      );
      setSelectedPresetIds([]);
      await fetchPresets();
      await onBatchPublished?.(data);
    } catch (err) {
      logClientError({
        scope: 'moderador.publish_presets_batch',
        error: err,
        route: '/moderador',
        userId: user?.id,
      });
      onError?.(toFriendlyErrorMessage(err, 'No se pudieron publicar los puntos frecuentes.'));
    } finally {
      setPublishingBatch(false);
    }
  };

  const openNewPresetForm = () => {
    setEditingPresetId(null);
    setPresetName('');
    setPresetZone('Centro y Barrios');
    setPresetAliases('');
    setPresetLat(-24.1858);
    setPresetLng(-65.2995);
    setShowPresetForm(true);
  };

  const openEditPresetForm = (preset) => {
    setEditingPresetId(preset.id);
    setPresetName(preset.name || '');
    setPresetZone(normalizeMacroZone(preset.zone));
    setPresetAliases(Array.isArray(preset.aliases) ? preset.aliases.join(', ') : '');
    setPresetLat(preset.lat);
    setPresetLng(preset.lng);
    setShowPresetForm(true);
  };

  const handleSavePreset = async (e) => {
    e.preventDefault();
    if (savingPreset) return;
    const cleanName = presetName.trim().slice(0, 90);
    if (cleanName.length < 3) {
      onError?.('El nombre del punto frecuente debe tener al menos 3 caracteres.');
      return;
    }
    if (!isValidJujuyCoords(presetLat, presetLng)) {
      onError?.('Tocá el mini-mapa para ubicar el punto dentro de Jujuy.');
      return;
    }

    const aliasesArr = presetAliases
      .split(',')
      .map((a) => a.trim().toLowerCase().slice(0, 60))
      .filter((a) => a.length >= 2)
      .slice(0, 15);

    onError?.(null);
    onFeedback?.(null);
    setSavingPreset(true);
    try {
      if (editingPresetId) {
        const { error } = await supabase
          .from('control_presets')
          .update({
            name: cleanName,
            zone: normalizeMacroZone(presetZone),
            aliases: aliasesArr,
            lat: presetLat,
            lng: presetLng,
          })
          .eq('id', editingPresetId);
        if (error) throw error;
        onFeedback?.(`✅ Punto frecuente "${cleanName}" actualizado.`);
      } else {
        const { error } = await supabase.from('control_presets').insert({
          name: cleanName,
          zone: normalizeMacroZone(presetZone),
          aliases: aliasesArr,
          lat: presetLat,
          lng: presetLng,
          created_by: user?.id || null,
        });
        if (error) throw error;
        onFeedback?.(`✅ Punto frecuente "${cleanName}" creado.`);
      }
      setShowPresetForm(false);
      setEditingPresetId(null);
      await fetchPresets();
    } catch (err) {
      logClientError({
        scope: 'moderador.save_preset',
        error: err,
        route: '/moderador',
        userId: user?.id,
      });
      onError?.(toFriendlyErrorMessage(err, 'No se pudo guardar el punto frecuente.'));
    } finally {
      setSavingPreset(false);
    }
  };

  const handleDeletePreset = async (preset) => {
    if (deletingPresetId === preset.id) return;
    if (!window.confirm(`¿Eliminar el punto frecuente "${preset.name}"?`)) return;
    setDeletingPresetId(preset.id);
    onError?.(null);
    try {
      const { error } = await supabase.from('control_presets').delete().eq('id', preset.id);
      if (error) throw error;
      setPresets((prev) => prev.filter((p) => p.id !== preset.id));
      setSelectedPresetIds((prev) => prev.filter((id) => id !== preset.id));
      onFeedback?.(`🗑️ Punto frecuente "${preset.name}" eliminado.`);
    } catch (err) {
      logClientError({
        scope: 'moderador.delete_preset',
        error: err,
        route: '/moderador',
        userId: user?.id,
      });
      onError?.(toFriendlyErrorMessage(err, 'No se pudo eliminar el punto frecuente.'));
    } finally {
      setDeletingPresetId(null);
    }
  };

  return (
    <div className="p-3 rounded-2xl bg-surface-container-low border border-surface-container-high space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-primary-container text-on-primary-container flex items-center justify-center flex-shrink-0">
            <span className="material-symbols-outlined text-lg">bolt</span>
          </div>
          <div className="min-w-0">
            <h2 className="font-label-lg text-label-lg text-on-surface font-extrabold truncate">
              Carga Rápida de Controles
            </h2>
            <p className="font-body-sm text-[11px] text-secondary truncate">
              Revisión obligatoria antes de publicar o bajar pines
            </p>
          </div>
        </div>
      </div>

      {migrationMissing && (
        <div className="p-2.5 rounded-xl bg-amber-100 border border-amber-300 text-amber-950 font-body-sm text-[12px] font-semibold">
          ⚠️ Falta ejecutar <code className="font-mono">supabase/migration_control_presets.sql</code> en el SQL Editor de Supabase para habilitar Puntos Frecuentes y el lote atómico.
        </div>
      )}

      {/* Selector de sub-modo */}
      <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-surface-container">
        <button
          type="button"
          onClick={() => setSubMode('whatsapp')}
          className={`py-2 px-2 rounded-lg font-label-sm text-xs font-extrabold flex items-center justify-center gap-1 transition-all ${
            subMode === 'whatsapp'
              ? 'bg-primary-container text-on-primary-container shadow-xs'
              : 'text-secondary'
          }`}
        >
          <span className="material-symbols-outlined text-sm">auto_awesome</span>
          Pegar WhatsApp (IA)
        </button>
        <button
          type="button"
          onClick={() => setSubMode('presets')}
          className={`py-2 px-2 rounded-lg font-label-sm text-xs font-extrabold flex items-center justify-center gap-1 transition-all ${
            subMode === 'presets'
              ? 'bg-primary-container text-on-primary-container shadow-xs'
              : 'text-secondary'
          }`}
        >
          <span className="material-symbols-outlined text-sm">checklist</span>
          Puntos Frecuentes ({presets.length})
        </button>
      </div>

      {/* SUB-MODO 1: PEGAR WHATSAPP */}
      {subMode === 'whatsapp' && (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="font-label-sm text-[11px] uppercase text-secondary font-extrabold">
                Mensaje de grupo / reporte múltiple
              </label>
              <span className="font-label-sm text-[10px] text-secondary">
                {rawText.length}/2000
              </span>
            </div>
            <textarea
              rows={4}
              maxLength={2000}
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              placeholder="Ej: Zorros en puente lavalle y en rotonda chango mas. Ya se fueron del parque san martin."
              className="w-full p-3 rounded-xl bg-surface-container-lowest border border-surface-container-high font-body-md text-[15px] text-on-surface focus:outline-none focus:border-primary resize-y"
            />
            <p className="font-body-sm text-[11px] text-secondary flex items-center gap-1">
              <span className="material-symbols-outlined text-xs text-primary">shield</span>
              Evitá pegar teléfonos, patentes o datos personales. Se ocultan antes de interpretar.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={interpreting || rawText.trim().length < 10}
              onClick={handleInterpretWhatsApp}
              className="flex-1 h-10 px-4 rounded-xl bg-primary-container text-on-primary-container font-label-md text-xs font-extrabold flex items-center justify-center gap-1.5 active:scale-95 disabled:opacity-50"
            >
              <span className={`material-symbols-outlined text-base ${interpreting ? 'animate-spin' : ''}`}>
                {interpreting ? 'progress_activity' : 'psychology'}
              </span>
              {interpreting ? 'Interpretando...' : 'Interpretar mensaje'}
            </button>
            <button
              type="button"
              onClick={handleAddManualPreviewCard}
              className="h-10 px-3 rounded-xl bg-surface-container-highest text-on-surface font-label-sm text-xs font-bold flex items-center gap-1 active:scale-95"
            >
              <span className="material-symbols-outlined text-sm">add_location_alt</span>
              Manual
            </button>
          </div>

          {interpretMode && (
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-label-sm text-[10px] font-extrabold ${
                  interpretMode === 'gemini'
                    ? 'bg-primary-fixed text-primary'
                    : 'bg-amber-100 text-amber-900'
                }`}
              >
                <span className="material-symbols-outlined text-xs">
                  {interpretMode === 'gemini' ? 'auto_awesome' : 'rule'}
                </span>
                {interpretMode === 'gemini'
                  ? 'Interpretado con Gemini Flash'
                  : 'Modo Puntos Frecuentes (sin IA)'}
              </span>

              {previewItems.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setPreviewItems([]);
                    setEditingMapItemId(null);
                  }}
                  className="font-label-sm text-[11px] text-secondary underline"
                >
                  Limpiar vista previa
                </button>
              )}
            </div>
          )}

          {recentDupInfo && (
            <div className="p-2.5 rounded-xl bg-amber-100 border border-amber-300 text-amber-950 font-body-sm text-xs font-bold flex items-start gap-2">
              <span className="material-symbols-outlined text-base flex-shrink-0">warning</span>
              <span>
                Otro Admin ({recentDupInfo.adminName}) ya procesó este mismo mensaje hace{' '}
                {recentDupInfo.minutesAgo} min. Revisá antes de duplicar.
              </span>
            </div>
          )}

          {/* Tarjetas editables de vista previa */}
          {previewItems.length > 0 && (
            <div className="space-y-2.5">
              {previewItems.map((item) => {
                const meta = STATUS_META[item.status] || STATUS_META.ready_create;
                const hasCoords = isValidJujuyCoords(item.lat, item.lng);
                const canSelect =
                  item.status === 'ready_clear' || item.status === 'duplicate_active'
                    ? Boolean(item.matchedAlertId)
                    : hasCoords;
                const isEditingMap = editingMapItemId === item.tempId;

                return (
                  <div
                    key={item.tempId}
                    className={`p-3 rounded-xl border space-y-2 ${meta.borderClass}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <label className="flex items-start gap-2 min-w-0 cursor-pointer flex-1">
                        <input
                          type="checkbox"
                          checked={Boolean(item.selected && canSelect)}
                          disabled={!canSelect}
                          onChange={(e) =>
                            updatePreviewItem(item.tempId, { selected: e.target.checked })
                          }
                          className="mt-1 w-4 h-4 accent-primary rounded"
                        />
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span
                              className={`px-2 py-0.5 rounded-full font-label-sm text-[10px] font-extrabold ${meta.badgeClass}`}
                            >
                              {meta.label}
                              {item.status === 'duplicate_active' &&
                              typeof item.matchedMinutesAgo === 'number'
                                ? ` (hace ${item.matchedMinutesAgo} min)`
                                : ''}
                            </span>
                            {item.status === 'duplicate_active' && (
                              <span className="font-label-sm text-[10px] text-amber-900 font-bold">
                                Marcar = Confirmar &ldquo;Sigue ahí&rdquo; (+1)
                              </span>
                            )}
                          </div>

                          <input
                            type="text"
                            maxLength={90}
                            value={item.title}
                            onChange={(e) =>
                              updatePreviewItem(item.tempId, { title: e.target.value })
                            }
                            placeholder="Esquina o referencia del control"
                            className="w-full h-9 px-2.5 rounded-lg bg-white border border-surface-container-high font-label-md text-xs font-extrabold text-on-surface"
                          />
                        </div>
                      </label>

                      <button
                        type="button"
                        onClick={() => removePreviewItem(item.tempId)}
                        title="Quitar ítem"
                        className="w-7 h-7 rounded-full bg-white/80 text-secondary hover:text-error flex items-center justify-center flex-shrink-0"
                      >
                        <span className="material-symbols-outlined text-sm">close</span>
                      </button>
                    </div>

                    {item.evidenceSnippet && (
                      <p className="font-body-sm text-[11px] text-secondary italic px-1">
                        &ldquo;{item.evidenceSnippet}&rdquo;
                      </p>
                    )}

                    {item.status !== 'ready_clear' && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        <input
                          type="text"
                          maxLength={240}
                          value={item.note || ''}
                          onChange={(e) =>
                            updatePreviewItem(item.tempId, { note: e.target.value })
                          }
                          placeholder="Nota breve (ej: control de motos)"
                          className="h-8 px-2.5 rounded-lg bg-white border border-surface-container-high font-body-sm text-xs text-on-surface"
                        />
                        <select
                          value={item.zone || 'Centro y Barrios'}
                          onChange={(e) =>
                            updatePreviewItem(item.tempId, { zone: e.target.value })
                          }
                          className="h-8 px-2 rounded-lg bg-white border border-surface-container-high font-label-sm text-xs text-on-surface"
                        >
                          {MACRO_ZONES.map((z) => (
                            <option key={z} value={z}>
                              {z}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2 flex-wrap pt-0.5">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {item.status !== 'ready_clear' && (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                setEditingMapItemId((prev) =>
                                  prev === item.tempId ? null : item.tempId
                                )
                              }
                              className="px-2.5 py-1 rounded-lg bg-white border border-surface-container-high font-label-sm text-[11px] font-bold text-primary flex items-center gap-1"
                            >
                              <span className="material-symbols-outlined text-sm">pin_drop</span>
                              {hasCoords ? 'Ajustar pin' : 'Ubicar en mapa'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setExpandedMapItemId(item.tempId)}
                              className="px-2 py-1 rounded-lg bg-white border border-surface-container-high font-label-sm text-[11px] font-bold text-secondary flex items-center gap-1"
                            >
                              <span className="material-symbols-outlined text-sm">open_in_full</span>
                              Ampliar
                            </button>
                          </>
                        )}
                      </div>

                      {!item.presetId && item.status !== 'ready_clear' && hasCoords && (
                        <label className="inline-flex items-center gap-1.5 font-label-sm text-[11px] text-on-surface font-bold cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(item.saveAsPreset)}
                            onChange={(e) =>
                              updatePreviewItem(item.tempId, { saveAsPreset: e.target.checked })
                            }
                            className="w-3.5 h-3.5 accent-primary rounded"
                          />
                          Guardar como Punto Frecuente
                        </label>
                      )}
                    </div>

                    {isEditingMap && item.status !== 'ready_clear' && (
                      <div className="space-y-1 pt-1">
                        <p className="font-body-sm text-[10px] text-secondary font-semibold">
                          Tocá el mapa o arrastrá el pin rojo para fijar la esquina exacta:
                        </p>
                        <LeafletControlPinPicker
                          lat={item.lat}
                          lng={item.lng}
                          zone={item.zone}
                          activeControls={activeOnlyControls}
                          onChangeCoords={(nextLat, nextLng) =>
                            updatePreviewItem(item.tempId, { lat: nextLat, lng: nextLng })
                          }
                        />
                      </div>
                    )}
                  </div>
                );
              })}

              <button
                type="button"
                disabled={publishingBatch || selectedPreviewBatch.length === 0}
                onClick={handlePublishPreviewBatch}
                className="w-full h-11 rounded-xl bg-tertiary-container text-on-tertiary-container font-label-lg text-sm font-extrabold flex items-center justify-center gap-1.5 shadow-sm active:scale-95 disabled:opacity-50"
              >
                <span className="material-symbols-outlined text-lg">check_circle</span>
                {publishingBatch
                  ? 'Aplicando cambios...'
                  : `Aplicar cambios (${selectedPreviewBatch.length})`}
              </button>
            </div>
          )}
        </div>
      )}

      {/* SUB-MODO 2: PUNTOS FRECUENTES (1 TOQUE + CRUD) */}
      {subMode === 'presets' && (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-body-sm text-xs text-secondary font-semibold">
              Tocá esquinas clásicas para publicar o confirmar en 1 clic:
            </span>
            <button
              type="button"
              onClick={openNewPresetForm}
              className="px-2.5 py-1.5 rounded-lg bg-primary-fixed text-primary font-label-sm text-[11px] font-extrabold flex items-center gap-1 flex-shrink-0"
            >
              <span className="material-symbols-outlined text-sm">add</span>
              Nuevo punto
            </button>
          </div>

          {showPresetForm && (
            <form
              onSubmit={handleSavePreset}
              className="p-3 rounded-xl bg-surface-container-lowest border border-primary/30 space-y-2.5"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-label-md text-xs font-extrabold text-on-surface">
                  {editingPresetId ? 'Editar Punto Frecuente' : 'Nuevo Punto Frecuente'}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowPresetForm(false)}
                  className="text-secondary text-xs font-bold"
                >
                  Cancelar
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  required
                  maxLength={90}
                  value={presetName}
                  onChange={(e) => setPresetName(e.target.value)}
                  placeholder="Nombre (ej: Puente Lavalle)"
                  className="h-9 px-2.5 rounded-lg bg-surface-container-low border border-surface-container-high font-body-sm text-xs text-on-surface"
                />
                <select
                  value={presetZone}
                  onChange={(e) => setPresetZone(e.target.value)}
                  className="h-9 px-2.5 rounded-lg bg-surface-container-low border border-surface-container-high font-label-sm text-xs text-on-surface"
                >
                  {MACRO_ZONES.map((z) => (
                    <option key={z} value={z}>
                      {z}
                    </option>
                  ))}
                </select>
              </div>

              <input
                type="text"
                maxLength={200}
                value={presetAliases}
                onChange={(e) => setPresetAliases(e.target.value)}
                placeholder="Apodos separados por coma (ej: el puente, lavalle)"
                className="w-full h-9 px-2.5 rounded-lg bg-surface-container-low border border-surface-container-high font-body-sm text-xs text-on-surface"
              />

              <div className="space-y-1">
                <p className="font-body-sm text-[10px] text-secondary font-semibold">
                  Tocá el mapa para ubicar el pin ({presetLat.toFixed(4)}, {presetLng.toFixed(4)}):
                </p>
                <LeafletControlPinPicker
                  lat={presetLat}
                  lng={presetLng}
                  zone={presetZone}
                  activeControls={activeOnlyControls}
                  onChangeCoords={(nextLat, nextLng) => {
                    setPresetLat(nextLat);
                    setPresetLng(nextLng);
                  }}
                />
              </div>

              <button
                type="submit"
                disabled={savingPreset}
                className="w-full h-9 rounded-lg bg-primary-container text-on-primary-container font-label-sm text-xs font-extrabold disabled:opacity-50"
              >
                {savingPreset ? 'Guardando...' : editingPresetId ? 'Guardar cambios' : 'Guardar punto'}
              </button>
            </form>
          )}

          {loadingPresets ? (
            <p className="font-body-sm text-xs text-secondary text-center py-4">
              Cargando puntos frecuentes...
            </p>
          ) : presets.length === 0 ? (
            <p className="font-body-sm text-xs text-secondary text-center py-4">
              Todavía no hay puntos frecuentes cargados.
            </p>
          ) : (
            <div className="space-y-1.5 max-h-[38vh] overflow-y-auto pr-0.5">
              {presets.map((preset) => {
                const checked = selectedPresetIds.includes(preset.id);
                const activeMatch = presetActiveMatchMap.get(preset.id);
                return (
                  <div
                    key={preset.id}
                    className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 transition-colors ${
                      checked
                        ? 'bg-primary-fixed/30 border-primary'
                        : 'bg-surface-container-lowest border-surface-container-high'
                    }`}
                  >
                    <label className="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => handleTogglePresetSelection(preset.id)}
                        className="w-4 h-4 accent-primary rounded flex-shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-label-md text-xs font-extrabold text-on-surface truncate">
                            {preset.name}
                          </span>
                          {activeMatch ? (
                            <span className="px-1.5 py-0.2 rounded-full bg-amber-100 text-amber-900 font-label-sm text-[9px] font-extrabold">
                              🟡 Ya activo (hace {activeMatch.minutesAgo}m)
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.2 rounded-full bg-emerald-100 text-emerald-800 font-label-sm text-[9px] font-extrabold">
                              🟢 Libre
                            </span>
                          )}
                        </div>
                        <p className="font-body-sm text-[10px] text-secondary truncate">
                          {preset.zone}
                          {Array.isArray(preset.aliases) && preset.aliases.length > 0
                            ? ` • Apodos: ${preset.aliases.slice(0, 3).join(', ')}`
                            : ''}
                        </p>
                      </div>
                    </label>

                    <div className="flex items-center gap-1 flex-shrink-0">
                      <button
                        type="button"
                        onClick={() => openEditPresetForm(preset)}
                        title="Editar punto frecuente"
                        className="w-7 h-7 rounded-lg bg-surface-container text-secondary hover:text-primary flex items-center justify-center"
                      >
                        <span className="material-symbols-outlined text-sm">edit</span>
                      </button>
                      <button
                        type="button"
                        disabled={deletingPresetId === preset.id}
                        onClick={() => handleDeletePreset(preset)}
                        title="Eliminar punto frecuente"
                        className="w-7 h-7 rounded-lg bg-surface-container text-secondary hover:text-error flex items-center justify-center disabled:opacity-50"
                      >
                        <span className="material-symbols-outlined text-sm">delete</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {selectedPresetIds.length > 0 && (
            <button
              type="button"
              disabled={publishingBatch}
              onClick={handlePublishPresetsBatch}
              className="w-full h-11 rounded-xl bg-tertiary-container text-on-tertiary-container font-label-lg text-sm font-extrabold flex items-center justify-center gap-1.5 shadow-sm active:scale-95 disabled:opacity-50"
            >
              <span className="material-symbols-outlined text-lg">check_circle</span>
              {publishingBatch
                ? 'Aplicando...'
                : `Aplicar seleccionados (${selectedPresetIds.length})`}
            </button>
          )}
        </div>
      )}

      {/* MODAL MAPA AMPLIADO */}
      {expandedItem && (
        <div
          onClick={() => setExpandedMapItemId(null)}
          className="fixed inset-0 z-[120] bg-black/80 backdrop-blur-sm flex items-center justify-center p-3"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-surface-container-lowest w-full max-w-md rounded-2xl p-3.5 shadow-2xl space-y-2.5 border border-surface-container"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="font-headline-md text-sm font-extrabold text-on-surface truncate">
                  Ubicar: {expandedItem.title}
                </h3>
                <p className="font-body-sm text-[11px] text-secondary">
                  Tocá cualquier esquina para fijar o mover el pin
                </p>
              </div>
              <button
                type="button"
                onClick={() => setExpandedMapItemId(null)}
                className="w-8 h-8 rounded-full bg-surface-container flex items-center justify-center text-secondary flex-shrink-0"
              >
                <span className="material-symbols-outlined text-base">close</span>
              </button>
            </div>

            <LeafletControlPinPicker
              lat={expandedItem.lat}
              lng={expandedItem.lng}
              zone={expandedItem.zone}
              activeControls={activeOnlyControls}
              heightClass="h-[55vh]"
              onChangeCoords={(nextLat, nextLng) =>
                updatePreviewItem(expandedItem.tempId, { lat: nextLat, lng: nextLng })
              }
            />

            <button
              type="button"
              onClick={() => setExpandedMapItemId(null)}
              className="w-full h-10 rounded-xl bg-primary-container text-on-primary-container font-label-md text-xs font-extrabold"
            >
              Listo
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
