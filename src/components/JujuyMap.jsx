import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  sanitizeRoutePoints,
  estimateRouteLengthMeters,
  formatRouteDistance,
  getRouteMidpoint,
  ROUTE_MIN_POINTS,
  ROUTE_MAX_POINTS,
} from '../lib/routePointsUtils';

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

function createCalleZoomIcon({ zoom = 14, hasRoute = false, subType = 'obra' } = {}) {
  if (hasRoute) {
    const bg = subType === 'obra' ? '#dc2626' : '#ea580c';
    const size = zoom >= 16 ? 26 : zoom === 15 ? 22 : zoom === 14 ? 18 : 12;
    const borderW = zoom >= 15 ? 2 : zoom === 14 ? 1.5 : 2;
    const fontSize = zoom >= 16 ? 13 : zoom === 15 ? 11 : 9;
    const content = zoom <= 13 ? '' : '🚧';
    const half = size / 2;

    return L.divIcon({
      className: 'custom-jujuy-pin custom-calle-route-pin',
      html: `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:${bg};color:#ffffff;display:flex;align-items:center;justify-content:center;font-size:${fontSize}px;line-height:1;border:${borderW}px solid #ffffff;box-shadow:0 2px 6px rgba(15,23,42,0.34);">${content}</div>`,
      iconSize: [size, size],
      iconAnchor: [half, half],
      popupAnchor: [0, -Math.round(half) - 4],
    });
  }

  const size = zoom >= 15 ? 32 : zoom === 14 ? 26 : 20;
  const fontSize = zoom >= 15 ? 14 : zoom === 14 ? 12 : 10;
  const borderW = zoom <= 13 ? 2 : 2.5;
  const half = size / 2;

  return L.divIcon({
    className: 'custom-jujuy-pin',
    html: `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:#0284c7;color:#ffffff;display:flex;align-items:center;justify-content:center;font-size:${fontSize}px;line-height:1;border:${borderW}px solid #ffffff;box-shadow:0 3px 8px rgba(0,0,0,0.28);">🚧</div>`,
    iconSize: [size, size],
    iconAnchor: [half, size],
    popupAnchor: [0, -size + 2],
  });
}

function getRouteStyleForZoom(zoom = 14, lineColor = '#dc2626') {
  if (zoom >= 15) {
    return {
      haloWeight: 9,
      lineWeight: 5.5,
      dashArray: '10, 8',
      endRadius: 4.5,
      lineColor,
    };
  }
  if (zoom === 14) {
    return {
      haloWeight: 7.5,
      lineWeight: 4.5,
      dashArray: '8, 7',
      endRadius: 4,
      lineColor,
    };
  }
  return {
    haloWeight: 6,
    lineWeight: 3.5,
    dashArray: '6, 6',
    endRadius: 3,
    lineColor,
  };
}

function createRouteVertexIcon(orderNumber, color = '#dc2626') {
  return L.divIcon({
    className: 'custom-route-vertex',
    html: `<div style="width:26px;height:26px;border-radius:9999px;background:#ffffff;border:3px solid ${color};color:${color};font-family:'Plus Jakarta Sans',sans-serif;font-size:11px;font-weight:800;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 6px rgba(15,23,42,0.35);cursor:grab;">${orderNumber}</div>`,
    iconSize: [26, 26],
    iconAnchor: [13, 13],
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

  const routePoints =
    item.type === 'calles' || item.type === 'weather' || item.layer === 'calles'
      ? sanitizeRoutePoints(item.routePoints)
      : [];
  const routeDistanceLabel =
    routePoints.length >= ROUTE_MIN_POINTS
      ? formatRouteDistance(estimateRouteLengthMeters(routePoints))
      : '';

  return `<div style="font-family: 'Plus Jakarta Sans', sans-serif; min-width: 175px;">
    <div style="font-size: 10px; font-weight: 800; color: ${badgeColor}; text-transform: uppercase;">${escapeHtml(item.badge)}</div>
    <div style="font-size: 13px; font-weight: 700; color: #151c27; margin-top: 2px;">${escapeHtml(item.title)}</div>
    <div style="font-size: 11px; color: #575e70; margin-top: 4px;">${escapeHtml(item.desc)}</div>
    ${
      routePoints.length >= ROUTE_MIN_POINTS
        ? `<div style="font-size: 11px; font-weight: 800; color: #c2410c; margin-top: 4px;">🚧 Tramo afectado • ${routePoints.length} puntos${
            routeDistanceLabel ? ` (${escapeHtml(routeDistanceLabel)})` : ''
          }</div>`
        : ''
    }
  </div>`;
}

export default function JujuyMap({
  selectedZone = 'Centro y Barrios',
  selectedSubzoneCoords = null,
  selectedRouteBounds = null,
  userGpsCoords = null,
  alerts = [],
  isPlacingPin = false,
  placingInitialCoords = null,
  placingBottomOffset = 140,
  onPinPlaced,
  onCancelPlacing,
  onSelectPin,
  isDrawingRoute = false,
  drawingRoutePoints = [],
  drawingRouteSubType = 'obra',
  onDrawingRouteChange,
  onConfirmDrawingRoute,
  onCancelDrawingRoute,
}) {
  const mapContainerRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const routesLayerRef = useRef(null);
  const routeDraftLayerRef = useRef(null);
  const markersLayerRef = useRef(null);
  const gpsLayerRef = useRef(null);
  const tempMarkerRef = useRef(null);
  const zoomAdaptiveItemsRef = useRef([]);
  const onPinPlacedRef = useRef(onPinPlaced);
  const onSelectPinRef = useRef(onSelectPin);
  const drawingRoutePointsRef = useRef(drawingRoutePoints);
  const onDrawingRouteChangeRef = useRef(onDrawingRouteChange);

  useEffect(() => {
    onPinPlacedRef.current = onPinPlaced;
  }, [onPinPlaced]);

  useEffect(() => {
    onSelectPinRef.current = onSelectPin;
  }, [onSelectPin]);

  useEffect(() => {
    drawingRoutePointsRef.current = Array.isArray(drawingRoutePoints) ? drawingRoutePoints : [];
  }, [drawingRoutePoints]);

  useEffect(() => {
    onDrawingRouteChangeRef.current = onDrawingRouteChange;
  }, [onDrawingRouteChange]);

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

    const routesLayer = L.layerGroup().addTo(map);
    const routeDraftLayer = L.layerGroup().addTo(map);
    const markersLayer = L.layerGroup().addTo(map);
    const gpsLayer = L.layerGroup().addTo(map);
    routesLayerRef.current = routesLayer;
    routeDraftLayerRef.current = routeDraftLayer;
    markersLayerRef.current = markersLayer;
    gpsLayerRef.current = gpsLayer;
    mapInstanceRef.current = map;

    const resizeTimer = setTimeout(() => {
      map.invalidateSize();
    }, 150);

    const handleZoomEnd = () => {
      const currentZoom = map.getZoom();
      zoomAdaptiveItemsRef.current.forEach((entry) => {
        if (!entry?.marker) return;
        entry.marker.setIcon(
          createCalleZoomIcon({
            zoom: currentZoom,
            hasRoute: entry.hasRoute,
            subType: entry.subType,
          })
        );
        if (entry.hasRoute) {
          const style = getRouteStyleForZoom(currentZoom, entry.lineColor);
          entry.haloLine?.setStyle({ weight: style.haloWeight });
          entry.routeLine?.setStyle({
            weight: style.lineWeight,
            dashArray: style.dashArray,
          });
          entry.endMarkers?.forEach((endDot) => endDot?.setRadius(style.endRadius));
        }
      });
    };

    map.on('zoomend', handleZoomEnd);

    return () => {
      clearTimeout(resizeTimer);
      map.off('zoomend', handleZoomEnd);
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

  // Encuadrar un tramo completo al tocar "Ver tramo" en la tarjeta de calles cortadas
  useEffect(() => {
    const map = mapInstanceRef.current;
    const points = selectedRouteBounds?.points;
    if (!map || !Array.isArray(points) || points.length < ROUTE_MIN_POINTS) return;
    map.fitBounds(L.latLngBounds(points), { padding: [56, 56], maxZoom: 17 });
  }, [selectedRouteBounds]);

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

  // Renderizar pines y tramos de alertas activas
  useEffect(() => {
    const layer = markersLayerRef.current;
    const routesLayer = routesLayerRef.current;
    if (!layer) return;

    layer.clearLayers();
    routesLayer?.clearLayers();
    zoomAdaptiveItemsRef.current = [];
    const currentZoom = mapInstanceRef.current?.getZoom() ?? 14;

    alerts.forEach((a) => {
      if (typeof a.lat !== 'number' || typeof a.lng !== 'number') return;

      const isCalleAlert = a.layer === 'calles' || a.category === 'lluvia';
      const validRoute = isCalleAlert ? sanitizeRoutePoints(a.routePoints) : [];
      const hasRoute = validRoute.length >= ROUTE_MIN_POINTS;
      const lineColor = a.subType === 'obra' ? '#dc2626' : '#ea580c';
      const routeStyle = getRouteStyleForZoom(currentZoom, lineColor);
      let haloLine = null;
      let routeLine = null;
      const endMarkers = [];

      if (routesLayer && hasRoute) {
        haloLine = L.polyline(validRoute, {
          color: '#ffffff',
          weight: routeStyle.haloWeight,
          opacity: 0.78,
          lineCap: 'round',
          lineJoin: 'round',
          interactive: false,
        }).addTo(routesLayer);

        routeLine = L.polyline(validRoute, {
          color: lineColor,
          weight: routeStyle.lineWeight,
          opacity: 0.94,
          dashArray: routeStyle.dashArray,
          lineCap: 'round',
          lineJoin: 'round',
        }).addTo(routesLayer);

        routeLine.bindPopup(buildPinPopupHtml(a));
        routeLine.on('click', () => {
          if (onSelectPinRef.current) {
            onSelectPinRef.current(a);
          }
        });

        const startDot = L.circleMarker(validRoute[0], {
          radius: routeStyle.endRadius,
          color: '#ffffff',
          weight: 2,
          fillColor: lineColor,
          fillOpacity: 1,
          interactive: false,
        }).addTo(routesLayer);

        const endDot = L.circleMarker(validRoute[validRoute.length - 1], {
          radius: routeStyle.endRadius,
          color: '#ffffff',
          weight: 2,
          fillColor: lineColor,
          fillOpacity: 1,
          interactive: false,
        }).addTo(routesLayer);

        endMarkers.push(startDot, endDot);
      }

      const pinType = a.mapPinType || a.type || 'critical';
      const markerCoords = hasRoute
        ? getRouteMidpoint(validRoute) || [a.lat, a.lng]
        : [a.lat, a.lng];
      const markerIcon = isCalleAlert
        ? createCalleZoomIcon({ zoom: currentZoom, hasRoute, subType: a.subType })
        : createPinIcon(pinType, false, a.imageUrl);
      const marker = L.marker(markerCoords, { icon: markerIcon });

      marker.bindPopup(buildPinPopupHtml(a));
      marker.on('click', () => {
        if (onSelectPinRef.current) {
          onSelectPinRef.current(a);
        }
      });

      marker.addTo(layer);

      if (isCalleAlert) {
        zoomAdaptiveItemsRef.current.push({
          marker,
          hasRoute,
          subType: a.subType,
          lineColor,
          haloLine,
          routeLine,
          endMarkers,
        });
      }
    });
  }, [alerts]);

  // Modo dibujar tramo (2 a 6 puntos) en calles cortadas / obras / badenes
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !isDrawingRoute) return;

    const initialPoints = drawingRoutePointsRef.current;
    if (Array.isArray(initialPoints) && initialPoints.length > 0) {
      const lastPt = initialPoints[initialPoints.length - 1];
      if (Array.isArray(lastPt) && typeof lastPt[0] === 'number' && typeof lastPt[1] === 'number') {
        map.setView(lastPt, Math.max(map.getZoom(), 16));
      }
    }

    const handleRouteClick = (e) => {
      const curr = drawingRoutePointsRef.current || [];
      if (curr.length >= ROUTE_MAX_POINTS) return;
      const nextPt = [Number(e.latlng.lat.toFixed(5)), Number(e.latlng.lng.toFixed(5))];
      const prev = curr[curr.length - 1];
      if (prev && prev[0] === nextPt[0] && prev[1] === nextPt[1]) return;
      onDrawingRouteChangeRef.current?.([...curr, nextPt]);
    };

    map.on('click', handleRouteClick);
    return () => {
      map.off('click', handleRouteClick);
    };
  }, [isDrawingRoute]);

  useEffect(() => {
    const draftLayer = routeDraftLayerRef.current;
    if (!draftLayer) return;

    draftLayer.clearLayers();
    if (!isDrawingRoute) return;

    const points = Array.isArray(drawingRoutePoints) ? drawingRoutePoints : [];
    const lineColor = drawingRouteSubType === 'obra' ? '#dc2626' : '#ea580c';

    if (points.length >= ROUTE_MIN_POINTS) {
      L.polyline(points, {
        color: '#ffffff',
        weight: 10,
        opacity: 0.85,
        lineCap: 'round',
        lineJoin: 'round',
        interactive: false,
      }).addTo(draftLayer);

      L.polyline(points, {
        color: lineColor,
        weight: 6,
        opacity: 0.95,
        dashArray: '10, 8',
        lineCap: 'round',
        lineJoin: 'round',
        interactive: false,
      }).addTo(draftLayer);
    }

    points.forEach((pt, idx) => {
      if (!Array.isArray(pt) || typeof pt[0] !== 'number' || typeof pt[1] !== 'number') return;
      const vertexMarker = L.marker(pt, {
        draggable: true,
        icon: createRouteVertexIcon(idx + 1, lineColor),
      }).addTo(draftLayer);

      vertexMarker.on('dragend', () => {
        const pos = vertexMarker.getLatLng();
        const curr = drawingRoutePointsRef.current || [];
        const updated = curr.map((item, itemIdx) =>
          itemIdx === idx
            ? [Number(pos.lat.toFixed(5)), Number(pos.lng.toFixed(5))]
            : item
        );
        onDrawingRouteChangeRef.current?.(updated);
      });
    });
  }, [isDrawingRoute, drawingRoutePoints, drawingRouteSubType]);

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
      {isPlacingPin && !isDrawingRoute && (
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

      {/* Modo trazar tramo de calle cortada / obra */}
      {isDrawingRoute && (() => {
        const count = Array.isArray(drawingRoutePoints) ? drawingRoutePoints.length : 0;
        const distLabel =
          count >= ROUTE_MIN_POINTS
            ? formatRouteDistance(estimateRouteLengthMeters(drawingRoutePoints))
            : '';
        const subtitleText =
          count < ROUTE_MIN_POINTS
            ? 'Tocá las esquinas en el mapa (mín. 2 puntos)'
            : count < ROUTE_MAX_POINTS
              ? `Tramo ${distLabel || 'listo'} • Tocá otra esquina o confirmá ✓`
              : `Máximo ${ROUTE_MAX_POINTS} puntos (${distLabel || 'listo'}) • Confirmá ✓ o deshacé`;

        return (
          <>
            <div className="absolute top-3 left-3 right-3 z-[450] flex justify-center pointer-events-none">
              <div className="pointer-events-auto max-w-sm rounded-2xl bg-inverse-surface/95 text-inverse-on-surface px-3.5 py-2 shadow-xl border border-white/15 text-center">
                <div className="font-label-sm text-[11px] font-extrabold uppercase tracking-wide flex items-center justify-center gap-1.5">
                  <span className="material-symbols-outlined text-sm text-orange-400">route</span>
                  <span>
                    Tramo calle cortada ({count}/{ROUTE_MAX_POINTS})
                  </span>
                </div>
                <p className="font-body-sm text-[11px] text-white/85 mt-0.5">{subtitleText}</p>
              </div>
            </div>

            <div
              style={{ bottom: `${placingBottomOffset}px` }}
              className="absolute left-3 right-3 z-[450] flex items-center justify-center gap-2 pointer-events-none animate-in fade-in duration-150"
            >
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onCancelDrawingRoute?.();
                }}
                aria-label="Cancelar tramo"
                title="Cancelar"
                className="pointer-events-auto h-10 px-3 rounded-full bg-surface-container-lowest/95 text-error font-label-sm text-xs font-extrabold shadow-lg border border-outline-variant/50 flex items-center gap-1 active:scale-95"
              >
                <span className="material-symbols-outlined text-base">close</span>
                <span>Cancelar</span>
              </button>

              <button
                type="button"
                disabled={count === 0}
                onClick={(e) => {
                  e.stopPropagation();
                  if (count === 0) return;
                  onDrawingRouteChange?.(drawingRoutePoints.slice(0, -1));
                }}
                className="pointer-events-auto h-10 px-3.5 rounded-full bg-inverse-surface/95 text-inverse-on-surface font-label-sm text-xs font-extrabold shadow-lg border border-white/15 flex items-center gap-1 active:scale-95 disabled:opacity-45"
              >
                <span className="material-symbols-outlined text-base">undo</span>
                <span>Deshacer último punto</span>
              </button>

              <button
                type="button"
                disabled={count < ROUTE_MIN_POINTS}
                onClick={(e) => {
                  e.stopPropagation();
                  if (count < ROUTE_MIN_POINTS) return;
                  onConfirmDrawingRoute?.();
                }}
                className="pointer-events-auto h-10 px-3.5 rounded-full bg-tertiary text-on-tertiary font-label-sm text-xs font-extrabold shadow-lg flex items-center gap-1 active:scale-95 disabled:opacity-45"
              >
                <span className="material-symbols-outlined text-base">check</span>
                <span>Confirmar</span>
              </button>
            </div>
          </>
        );
      })()}
    </div>
  );
}
