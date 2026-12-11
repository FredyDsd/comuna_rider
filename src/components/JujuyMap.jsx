import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

// Límite geográfico con margen de +10 km alrededor de Gran San Salvador de Jujuy + Alto Comedero + Palpalá
// Permite navegar con holgura toda el área metropolitana sin irse a Salta o Humahuaca.
export const GRAN_JUJUY_BOUNDS = L.latLngBounds(
  [-24.375, -65.435], // Suroeste (+10 km al sur de Alto Comedero/Palpalá y +10 km al oeste de Los Perales/Reyes)
  [-24.06, -65.085]   // Noreste (+10 km al norte de La Viña/Chijra y +10 km al este de Palpalá)
);

export const JUJUY_MACRO_ZONES = {
  'Centro y Barrios': {
    id: 'Centro y Barrios',
    shortLabel: 'Centro y Barrios',
    subtitle: 'Centro, Perales, Cuyaya, Chijra, Cnel. Arias, Malvinas',
    center: [-24.1875, -65.2965],
    zoom: 14,
    color: '#ea0029',
    bounds: [
      [-24.2155, -65.326],
      [-24.156, -65.272],
    ],
    subzones: [
      { name: 'Microcentro', coords: [-24.1858, -65.2995] },
      { name: 'Malvinas', coords: [-24.2088, -65.2818] },
      { name: 'Coronel Arias', coords: [-24.2025, -65.2855] },
      { name: 'Los Perales', coords: [-24.1725, -65.3085] },
      { name: 'Cuyaya', coords: [-24.189, -65.3135] },
      { name: 'San Pedrito', coords: [-24.1965, -65.2895] },
      { name: 'Chijra / La Viña', coords: [-24.167, -65.283] },
    ],
  },
  'Alto Comedero': {
    id: 'Alto Comedero',
    shortLabel: 'Alto Comedero',
    subtitle: 'Nueva Terminal, Ruta 9, Sgto. Cabral, Av. Forestal, B6',
    center: [-24.2365, -65.261],
    zoom: 14,
    color: '#d97706',
    bounds: [
      [-24.262, -65.285],
      [-24.211, -65.242],
    ],
    subzones: [
      { name: 'Av. Forestal / Centro AC', coords: [-24.2385, -65.2595] },
      { name: 'Nueva Terminal', coords: [-24.2145, -65.2755] },
      { name: 'Sargento Cabral', coords: [-24.2285, -65.2665] },
      { name: 'Sector B6 / 30 Hectáreas', coords: [-24.2495, -65.253] },
    ],
  },
  Palpalá: {
    id: 'Palpalá',
    shortLabel: 'Palpalá',
    subtitle: 'Palpalá Centro, Av. Martijena, Ruta 66, Río Blanco',
    center: [-24.2565, -65.2115],
    zoom: 14,
    color: '#00b67a',
    bounds: [
      [-24.276, -65.241],
      [-24.224, -65.189],
    ],
    subzones: [
      { name: 'Palpalá Centro', coords: [-24.2565, -65.2115] },
      { name: 'Av. Martijena / Ruta 66', coords: [-24.2615, -65.206] },
      { name: 'Río Blanco', coords: [-24.2275, -65.2365] },
      { name: '23 de Agosto / Florida', coords: [-24.248, -65.202] },
    ],
  },
};

// Mapa plano de coordenadas para compatibilidad rápida
export const JUJUY_ZONES_COORDS = {
  'Centro y Barrios': [-24.1875, -65.2965],
  'Alto Comedero': [-24.2365, -65.261],
  Palpalá: [-24.2565, -65.2115],
  Centro: [-24.1858, -65.2995],
  Malvinas: [-24.2088, -65.2818],
  'Coronel Arias': [-24.2025, -65.2855],
  'Los Perales': [-24.1725, -65.3085],
  Cuyaya: [-24.189, -65.3135],
  'San Pedrito': [-24.1965, -65.2895],
  'Chijra / La Viña': [-24.167, -65.283],
  'Nueva Terminal': [-24.2145, -65.2755],
};

function isSafePinImageUrl(url) {
  return (
    typeof url === 'string' &&
    (url.startsWith('https://') ||
      url.startsWith('data:image/jpeg;base64,') ||
      url.startsWith('data:image/webp;base64,'))
  );
}

function createPinIcon(type = 'critical', isTemp = false, imageUrl = '') {
  if (!isTemp && (type === 'negocios' || type === 'gomerias') && isSafePinImageUrl(imageUrl)) {
    const borderColor = type === 'gomerias' ? '#00b67a' : '#005A7D';
    const bgColor = type === 'gomerias' ? '#D1FAE5' : '#E0F2FE';
    return L.divIcon({
      className: 'custom-jujuy-pin',
      html: `<div style="width:42px;height:48px;display:flex;flex-direction:column;align-items:center;justify-content:flex-start;filter:drop-shadow(0 4px 8px rgba(15,23,42,0.38));">
          <div style="width:40px;height:40px;border-radius:12px;border:2.5px solid ${borderColor};box-shadow:0 0 0 2px #ffffff;overflow:hidden;background:${bgColor};">
            <img src="${escapeHtml(imageUrl)}" alt="Foto del lugar" style="width:100%;height:100%;object-fit:cover;display:block;" />
          </div>
          <div style="width:0;height:0;border-left:6px solid transparent;border-right:6px solid transparent;border-top:7px solid ${borderColor};margin-top:-1px;"></div>
        </div>`,
      iconSize: [42, 48],
      iconAnchor: [21, 48],
      popupAnchor: [0, -46],
    });
  }

  const colors = {
    critical: '#ea0029',
    controles: '#ea0029',
    warning: '#f59e0b',
    weather: '#0284c7',
    calles: '#0284c7',
    gomerias: '#00b67a',
    negocios: '#005A7D',
    clientes: '#7c3aed',
    security: '#4f46e5',
    sos: '#dc2626',
    temp: '#151c27',
  };
  const bg = isTemp ? colors.temp : colors[type] || colors.critical;
  const emoji = isTemp
    ? '📍'
    : type === 'critical' || type === 'controles'
    ? '🚓'
    : type === 'weather' || type === 'calles'
    ? '🚧'
    : type === 'gomerias'
    ? '🔧'
    : type === 'negocios'
    ? '🏪'
    : type === 'clientes'
    ? '📋'
    : type === 'warning'
    ? '⚠️'
    : type === 'sos'
    ? '🚨'
    : '🛡️';

  const isSos = !isTemp && type === 'sos';
  const isPolice = !isTemp && (type === 'critical' || type === 'controles');

  return L.divIcon({
    className: 'custom-jujuy-pin',
    html: isTemp
      ? `<div style="width:36px;height:42px;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;cursor:grab;filter:drop-shadow(0 3px 6px rgba(0,0,0,0.35));">
          <div style="width:24px;height:24px;border-radius:9999px;background:#ef4444;border:3px solid #ffffff;display:flex;align-items:center;justify-content:center;">
            <div style="width:6px;height:6px;border-radius:9999px;background:#ffffff;"></div>
          </div>
          <div style="width:2.5px;height:10px;background:#ef4444;border-radius:0 0 2px 2px;margin-top:-1px;"></div>
          <div style="width:6px;height:6px;border-radius:9999px;background:rgba(15,23,42,0.35);margin-top:-2px;"></div>
        </div>`
      : `<div${isPolice ? ' class="police-pin-flash"' : ''} style="
          width: ${isSos ? '40px' : '36px'};
          height: ${isSos ? '40px' : '36px'};
          border-radius: 9999px;
          ${isPolice ? '' : `background: ${bg};`}
          color: #fff;
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: ${isSos ? '18px' : '16px'};
          border: 2.5px solid #ffffff;
          ${
            isPolice
              ? ''
              : `box-shadow: ${
                  isSos
                    ? '0 0 0 6px rgba(220,38,38,0.32), 0 4px 12px rgba(220,38,38,0.55)'
                    : '0 4px 10px rgba(0,0,0,0.32)'
                };`
          }
        ">${emoji}</div>`,
    iconSize: isTemp ? [36, 42] : isSos ? [40, 40] : [36, 36],
    iconAnchor: isTemp ? [18, 40] : isSos ? [20, 40] : [18, 36],
    popupAnchor: isTemp ? [0, -40] : [0, -34],
  });
}

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildPinPopupHtml(item) {
  const badgeColor =
    item.type === 'gomerias'
      ? '#00b67a'
      : item.type === 'negocios'
      ? '#005A7D'
      : item.type === 'clientes'
      ? '#7c3aed'
      : item.type === 'calles' || item.type === 'weather'
      ? '#0284c7'
      : '#ea0029';

  if (item.type === 'gomerias') {
    const cleanDigits = (item.phone || '').replace(/\D/g, '');
    const safeTel = cleanDigits ? `+${cleanDigits}` : '';
    const notesCount = Array.isArray(item.comments) ? item.comments.length : 0;
    const statusLabel = item.verified ? 'Verificada' : 'Sin verificar';
    const photoHtml = isSafePinImageUrl(item.imageUrl)
      ? `<img src="${escapeHtml(item.imageUrl)}" alt="${escapeHtml(item.title)}" style="width:100%;max-height:100px;object-fit:cover;border-radius:10px;margin-top:6px;display:block;" />`
      : '';
    const mapsHref =
      typeof item.lat === 'number' && typeof item.lng === 'number'
        ? `https://maps.google.com/?q=${item.lat},${item.lng}`
        : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
            `${item.title} ${item.address || ''} Jujuy`
          )}`;
    return `<div style="font-family: 'Plus Jakarta Sans', sans-serif; min-width: 195px; max-width: 240px;">
      <div style="font-size: 10px; font-weight: 800; color: ${badgeColor}; text-transform: uppercase;">${escapeHtml(item.badge || 'Gomería / Taller')} • ${statusLabel}${notesCount > 0 ? ` • ${notesCount} notas` : ''}</div>
      <div style="font-size: 13px; font-weight: 800; color: #151c27; margin-top: 2px;">${escapeHtml(item.title)}</div>
      ${photoHtml}
      <div style="font-size: 11px; color: #575e70; margin-top: 3px;">${escapeHtml(item.address || item.desc)}</div>
      <div style="font-size: 11px; font-weight: 700; color: #151c27; margin-top: 4px;">🕒 ${escapeHtml(item.hours || 'Consultar horario')}</div>
      <div style="margin-top: 6px; display: flex; gap: 10px; flex-wrap: wrap;">
        ${
          safeTel
            ? `<a href="tel:${safeTel}" style="font-size: 11px; font-weight: 800; color: #00b67a; text-decoration: none;">📞 Llamar</a>`
            : ''
        }
        <a href="${mapsHref}" target="_blank" rel="noopener noreferrer" style="font-size: 11px; font-weight: 800; color: #0284c7; text-decoration: none;">🗺️ Maps</a>
      </div>
    </div>`;
  }

  if (item.type === 'negocios') {
    const commentsArr = Array.isArray(item.comments) ? item.comments : [];
    const lastComment = commentsArr.length > 0 ? commentsArr[commentsArr.length - 1] : null;
    const cleanDigits = (item.phone || '').replace(/\D/g, '');
    const safeTel = cleanDigits ? `+${cleanDigits}` : '';
    const statusLabel = item.verified ? 'Verificado' : 'Sin verificar';
    const photoHtml = isSafePinImageUrl(item.imageUrl)
      ? `<img src="${escapeHtml(item.imageUrl)}" alt="${escapeHtml(item.title)}" style="width:100%;max-height:110px;object-fit:cover;border-radius:10px;margin-top:6px;display:block;" />`
      : '';
    return `<div style="font-family: 'Plus Jakarta Sans', sans-serif; min-width: 195px; max-width: 240px;">
      <div style="font-size: 10px; font-weight: 800; color: ${badgeColor}; text-transform: uppercase;">${escapeHtml(item.tag || item.badge || '🏪 Local / Negocio')} • ${commentsArr.length} notas • ${statusLabel}</div>
      <div style="font-size: 13px; font-weight: 800; color: #151c27; margin-top: 2px;">${escapeHtml(item.title)}</div>
      ${photoHtml}
      ${item.address ? `<div style="font-size: 11px; color: #575e70; margin-top: 3px;">📍 ${escapeHtml(item.address)}</div>` : ''}
      ${item.hours && item.hours !== 'Consultar horario' ? `<div style="font-size: 11px; font-weight: 700; color: #151c27; margin-top: 2px;">🕒 ${escapeHtml(item.hours)}</div>` : ''}
      <div style="font-size: 11px; color: #575e70; margin-top: 4px;">${
        lastComment
          ? `<strong>${escapeHtml(lastComment.author)}:</strong> ${escapeHtml(lastComment.text)}`
          : escapeHtml(item.desc || 'Local registrado por delivery.')
      }</div>
      <div style="margin-top: 6px; display: flex; gap: 10px; flex-wrap: wrap;">
        ${
          safeTel
            ? `<a href="tel:${safeTel}" style="font-size: 11px; font-weight: 800; color: #005A7D; text-decoration: none;">📞 Llamar</a>`
            : ''
        }
        <a href="https://maps.google.com/?q=${item.lat},${item.lng}" target="_blank" rel="noopener noreferrer" style="font-size: 11px; font-weight: 800; color: #0284c7; text-decoration: none;">🗺️ Maps</a>
      </div>
    </div>`;
  }

  if (item.type === 'clientes') {
    const lastComment =
      Array.isArray(item.comments) && item.comments.length > 0
        ? item.comments[item.comments.length - 1]
        : null;
    const statusLabel = item.verified ? 'Verificado' : 'Sin verificar';
    return `<div style="font-family: 'Plus Jakarta Sans', sans-serif; min-width: 195px; max-width: 240px;">
      <div style="font-size: 10px; font-weight: 800; color: ${badgeColor}; text-transform: uppercase;">${escapeHtml(item.tag || item.badge || 'Historial')} • ${item.reportsCount ?? item.confirmCount ?? 1} reportes • ${statusLabel}</div>
      <div style="font-size: 13px; font-weight: 800; color: #151c27; margin-top: 2px;">${escapeHtml(item.title)}</div>
      <div style="font-size: 11px; color: #575e70; margin-top: 4px;">${
        lastComment
          ? `<strong>${escapeHtml(lastComment.author)}:</strong> ${escapeHtml(lastComment.text)}`
          : escapeHtml(item.desc)
      }</div>
    </div>`;
  }

  if (item.type === 'sos') {
    const cleanPhone = (item.phone || '').replace(/\D/g, '');
    return `<div style="font-family: 'Plus Jakarta Sans', sans-serif; min-width: 195px;">
      <div style="font-size: 10px; font-weight: 800; color: #dc2626; text-transform: uppercase;">🚨 ${escapeHtml(item.badge || 'SOS Auxilio')} • ${escapeHtml(item.time || '')}</div>
      <div style="font-size: 13px; font-weight: 800; color: #151c27; margin-top: 2px;">${escapeHtml(item.title)}</div>
      <div style="font-size: 11px; color: #575e70; margin-top: 3px;">${escapeHtml(item.desc)}</div>
      ${
        cleanPhone
          ? `<div style="margin-top: 6px; font-size: 11px; font-weight: 800; color: #151c27;">📱 Tel: ${escapeHtml(item.phone)}</div>`
          : ''
      }
    </div>`;
  }

  return `<div style="font-family: 'Plus Jakarta Sans', sans-serif; min-width: 175px;">
    <div style="font-size: 10px; font-weight: 800; color: ${badgeColor}; text-transform: uppercase;">${escapeHtml(item.badge)}</div>
    <div style="font-size: 13px; font-weight: 700; color: #151c27; margin-top: 2px;">${escapeHtml(item.title)}</div>
    <div style="font-size: 11px; color: #575e70; margin-top: 4px;">${escapeHtml(item.desc)}</div>
  </div>`;
}

export default function JujuyMap({
  selectedZone = 'Centro y Barrios',
  selectedSubzoneCoords = null,
  userGpsCoords = null,
  alerts = [],
  isPlacingPin = false,
  placingInitialCoords = null,
  placingBottomOffset = 140,
  onPinPlaced,
  onCancelPlacing,
  onSelectPin,
}) {
  const mapContainerRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const markersLayerRef = useRef(null);
  const gpsLayerRef = useRef(null);
  const tempMarkerRef = useRef(null);
  const onPinPlacedRef = useRef(onPinPlaced);
  const onSelectPinRef = useRef(onSelectPin);

  useEffect(() => {
    onPinPlacedRef.current = onPinPlaced;
  }, [onPinPlaced]);

  useEffect(() => {
    onSelectPinRef.current = onSelectPin;
  }, [onSelectPin]);

  // Inicializar mapa Leaflet a pantalla completa al fondo con bloqueo fuera de Jujuy / Palpalá
  useEffect(() => {
    if (!mapContainerRef.current || mapInstanceRef.current) return;

    const macro = JUJUY_MACRO_ZONES[selectedZone] || JUJUY_MACRO_ZONES['Centro y Barrios'];

    const map = L.map(mapContainerRef.current, {
      center: macro.center,
      zoom: macro.zoom,
      minZoom: 11,
      maxZoom: 18,
      maxBounds: GRAN_JUJUY_BOUNDS,
      maxBoundsViscosity: 0.9,
      zoomControl: false, // Usamos controles flotantes propios estilo PedidosYa para no chocar con el HUD superior
    });

    // Solo descarga tiles dentro del área operativa de Gran Jujuy (+10 km de margen) — Esri WorldTopoMap (limpio, sin API key y con sentido de calles)
    L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
      {
        attribution: 'Tiles &copy; Esri',
        minZoom: 11,
        maxZoom: 18,
        bounds: GRAN_JUJUY_BOUNDS,
      }
    ).addTo(map);

    const markersLayer = L.layerGroup().addTo(map);
    const gpsLayer = L.layerGroup().addTo(map);
    markersLayerRef.current = markersLayer;
    gpsLayerRef.current = gpsLayer;
    mapInstanceRef.current = map;

    const resizeTimer = setTimeout(() => {
      map.invalidateSize();
    }, 150);

    return () => {
      clearTimeout(resizeTimer);
      map.remove();
      mapInstanceRef.current = null;
    };
  }, []);

  // Centrar el mapa al cambiar de zona
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    const activeMacro = JUJUY_MACRO_ZONES[selectedZone];
    if (activeMacro) {
      map.flyTo(activeMacro.center, activeMacro.zoom, {
        duration: 0.75,
      });
    }
  }, [selectedZone]);

  // Mover cámara cuando el usuario elige un barrio específico o toca una alerta
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !selectedSubzoneCoords) return;
    map.flyTo(selectedSubzoneCoords, 15, { duration: 0.65 });
  }, [selectedSubzoneCoords]);

  // Mostrar marcador azul pulsante con ubicación GPS real del delivery
  useEffect(() => {
    const map = mapInstanceRef.current;
    const layer = gpsLayerRef.current;
    if (!map || !layer) return;

    layer.clearLayers();
    if (!userGpsCoords || typeof userGpsCoords.lat !== 'number' || typeof userGpsCoords.lng !== 'number') {
      return;
    }

    const pos = [userGpsCoords.lat, userGpsCoords.lng];
    const radius = Math.min(Math.max(userGpsCoords.accuracy || 25, 15), 160);

    L.circle(pos, {
      radius,
      color: '#2563eb',
      fillColor: '#3b82f6',
      fillOpacity: 0.14,
      weight: 1.5,
    }).addTo(layer);

    const gpsIcon = L.divIcon({
      className: 'custom-gps-dot',
      html: `<div style="position:relative;width:22px;height:22px;display:flex;align-items:center;justify-content:center;">
        <div style="position:absolute;inset:0;border-radius:9999px;background:rgba(37,99,235,0.32);"></div>
        <div style="width:14px;height:14px;border-radius:9999px;background:#2563eb;border:2.5px solid #ffffff;box-shadow:0 2px 8px rgba(37,99,235,0.6);"></div>
      </div>`,
      iconSize: [22, 22],
      iconAnchor: [11, 11],
    });

    const gpsMarker = L.marker(pos, { icon: gpsIcon }).addTo(layer);
    gpsMarker.bindPopup(
      `<div style="font-family:'Plus Jakarta Sans',sans-serif;font-size:12px;font-weight:800;color:#1d4ed8;">🔵 Tu ubicación real GPS${
        userGpsCoords.accuracy ? ` (±${Math.round(userGpsCoords.accuracy)}m)` : ''
      }</div>`
    );

    map.flyTo(pos, 16, { duration: 0.6 });
  }, [userGpsCoords]);

  // Renderizar pines de alertas activas
  useEffect(() => {
    const layer = markersLayerRef.current;
    if (!layer) return;

    layer.clearLayers();

    alerts.forEach((a) => {
      if (typeof a.lat !== 'number' || typeof a.lng !== 'number') return;
      const pinType = a.mapPinType || a.type || 'critical';
      const marker = L.marker([a.lat, a.lng], {
        icon: createPinIcon(pinType, false, a.imageUrl),
      });

      marker.bindPopup(buildPinPopupHtml(a));
      marker.on('click', () => {
        if (onSelectPinRef.current) {
          onSelectPinRef.current(a);
        }
      });

      marker.addTo(layer);
    });
  }, [alerts]);

  // Modo colocar alerta: habilita el pin arrastrable y tocable libremente en el mapa
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    if (tempMarkerRef.current) {
      tempMarkerRef.current.remove();
      tempMarkerRef.current = null;
    }

    if (!isPlacingPin) return;

    const initialCenter =
      Array.isArray(placingInitialCoords) &&
      typeof placingInitialCoords[0] === 'number' &&
      typeof placingInitialCoords[1] === 'number'
        ? L.latLng(placingInitialCoords[0], placingInitialCoords[1])
        : map.getCenter();
    if (Array.isArray(placingInitialCoords)) {
      map.setView(initialCenter, Math.max(map.getZoom(), 16));
    }
    const marker = L.marker([initialCenter.lat, initialCenter.lng], {
      icon: createPinIcon('temp', true),
      draggable: true,
      autoPan: true,
    }).addTo(map);

    const handleMapClick = (e) => {
      marker.setLatLng(e.latlng);
    };
    map.on('click', handleMapClick);
    tempMarkerRef.current = marker;

    return () => {
      map.off('click', handleMapClick);
      marker.remove();
      if (tempMarkerRef.current === marker) {
        tempMarkerRef.current = null;
      }
    };
  }, [isPlacingPin, placingInitialCoords]);

  const handleConfirmCurrentCenterPin = () => {
    const marker = tempMarkerRef.current;
    if (!marker || !onPinPlacedRef.current) return;
    const pos = marker.getLatLng();
    onPinPlacedRef.current({
      lat: Number(pos.lat.toFixed(5)),
      lng: Number(pos.lng.toFixed(5)),
    });
  };

  const handleZoomIn = () => {
    mapInstanceRef.current?.zoomIn();
  };

  const handleZoomOut = () => {
    mapInstanceRef.current?.zoomOut();
  };

  const handleRecenterZone = () => {
    const map = mapInstanceRef.current;
    if (!map) return;
    const target =
      selectedSubzoneCoords ||
      JUJUY_MACRO_ZONES[selectedZone]?.center || [-24.1875, -65.2965];
    map.flyTo(target, selectedSubzoneCoords ? 15 : 14, { duration: 0.6 });
  };

  return (
    <div className="relative w-full h-full overflow-hidden select-none">
      {/* Lienzo interactivo de Leaflet ocupando todo el fondo */}
      <div ref={mapContainerRef} className="w-full h-full z-10" />

      {/* Controles flotantes laterales de Zoom y Centrado (estilo PedidosYa Rider) */}
      <div className="absolute right-3 top-1/2 -translate-y-1/2 z-[400] flex flex-col gap-2 pointer-events-none">
        <button
          type="button"
          onClick={handleRecenterZone}
          className="pointer-events-auto w-10 h-10 rounded-full bg-surface-container-lowest/95 text-primary shadow-md border border-surface-container flex items-center justify-center active:scale-90 transition-transform"
          title="Centrar en zona actual"
        >
          <span className="material-symbols-outlined text-xl">my_location</span>
        </button>
        <div className="pointer-events-auto flex flex-col rounded-2xl bg-surface-container-lowest/95 text-on-surface shadow-md border border-surface-container overflow-hidden">
          <button
            type="button"
            onClick={handleZoomIn}
            className="w-10 h-9 flex items-center justify-center hover:bg-surface-container-low active:bg-surface-container transition-colors border-b border-surface-container"
            title="Acercar mapa"
          >
            <span className="material-symbols-outlined text-lg">add</span>
          </button>
          <button
            type="button"
            onClick={handleZoomOut}
            className="w-10 h-9 flex items-center justify-center hover:bg-surface-container-low active:bg-surface-container transition-colors"
            title="Alejar mapa"
          >
            <span className="material-symbols-outlined text-lg">remove</span>
          </button>
        </div>
      </div>

      {/* Botones modestos y sin marco (X cancelar / ✓ confirmar) centrados abajo */}
      {isPlacingPin && (
        <div
          style={{ bottom: `${placingBottomOffset}px` }}
          className="absolute left-1/2 -translate-x-1/2 z-[450] flex items-center gap-6 pointer-events-none animate-in fade-in duration-150"
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onCancelPlacing?.();
            }}
            aria-label="Cancelar ubicación del pin"
            title="Cancelar"
            style={{
              filter:
                'drop-shadow(0 1px 2px rgba(255,255,255,0.95)) drop-shadow(0 2px 6px rgba(15,23,42,0.45))',
            }}
            className="pointer-events-auto bg-transparent border-0 p-0 text-error hover:scale-110 active:scale-90 transition-transform flex items-center justify-center"
          >
            <span className="material-symbols-outlined text-[32px] leading-none font-bold">close</span>
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleConfirmCurrentCenterPin();
            }}
            aria-label="Aceptar ubicación del pin"
            title="Confirmar ubicación"
            style={{
              filter:
                'drop-shadow(0 1px 2px rgba(255,255,255,0.95)) drop-shadow(0 2px 6px rgba(15,23,42,0.45))',
            }}
            className="pointer-events-auto bg-transparent border-0 p-0 text-tertiary hover:scale-110 active:scale-90 transition-transform flex items-center justify-center"
          >
            <span className="material-symbols-outlined text-[34px] leading-none font-bold">check</span>
          </button>
        </div>
      )}
    </div>
  );
}
