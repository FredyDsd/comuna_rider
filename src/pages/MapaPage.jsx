import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import JujuyMap, { JUJUY_MACRO_ZONES, JUJUY_ZONES_COORDS } from '../components/JujuyMap';
import {
  LAST_LOCAL_SOS_KEY,
  buildUpdatedSosExtra,
  parseSosAlertRow,
  extractPhoneFromSosRow,
  buildSosDirectWhatsappUrl,
  buildSosShareWhatsappUrl,
} from '../lib/sosUtils';
import { fetchWithTimeout, toFriendlyErrorMessage, logClientError } from '../lib/errorUtils';
import { useModalBackHandler } from '../lib/useModalBackHandler';
import {
  calculateDistanceMeters,
  findPotentialDuplicates,
  canUserEditPlace,
  canUserDeletePlace,
  getPlaceEditRemainingMinutes,
  PLACE_NOTE_MAX_LENGTH,
  BUSINESS_TAGS,
  PLACE_REPORT_REASONS,
} from '../lib/placeMatchUtils';
import { uploadPlacePhoto, deletePlacePhotoByUrl } from '../lib/placePhotoStorage';
import {
  sanitizeRoutePoints,
  estimateRouteLengthMeters,
  formatRouteDistance,
  getRouteMidpoint,
  ROUTE_MIN_POINTS,
} from '../lib/routePointsUtils';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const SHEET_COLLAPSED_PX = 128;

// Duraciones base automáticas por tipo de alerta
const TTL_BY_SUBTYPE = {
  control: 2.5 * HOUR_MS, // 2h 30m
  lluvia: 5 * HOUR_MS,    // 5 horas
  obra: 30 * DAY_MS,      // 30 días
  sos: 1.5 * HOUR_MS,     // 90 minutos
};

const nowTs = () => Date.now();

function getInitialSeeds() {
  const t = nowTs();
  return {
    controles: [
      {
        id: 'seed-ctrl-1',
        layer: 'controles',
        subType: 'control',
        type: 'critical',
        mapPinType: 'controles',
        badge: '🚓 Control Policial y Grúa • Dura ~2h 30m',
        time: 'Hace 12 min',
        title: 'Rotonda Chango Más / Coronel Arias',
        desc: 'Operativo fuerte y grúa municipal activa. Pidiendo seguro al día, casco reglamentario y VTV.',
        confirmCount: 14,
        dismissVotes: 0,
        verified: true,
        author: 'Cadete: Nico R. (Moto)',
        category: 'gruas',
        zone: 'Centro y Barrios',
        lat: -24.1985,
        lng: -65.2912,
        expiresAt: t + 2 * HOUR_MS + 18 * 60 * 1000,
      },
      {
        id: 'seed-ctrl-2',
        layer: 'controles',
        subType: 'control',
        type: 'warning',
        mapPinType: 'controles',
        badge: '🚓 Operativo Vial • Dura ~2h 30m',
        time: 'Hace 27 min',
        title: 'Acceso Sur / Nueva Terminal y Av. Forestal',
        desc: 'Control caminera en colectora Ruta 9 altura pasarela Sargento Cabral. Pidiendo cédula y luces.',
        confirmCount: 16,
        dismissVotes: 0,
        verified: true,
        author: 'Cadete: Franco L.',
        category: 'gruas',
        zone: 'Alto Comedero',
        lat: -24.2345,
        lng: -65.261,
        expiresAt: t + 2 * HOUR_MS,
      },
      {
        id: 'seed-ctrl-3',
        layer: 'controles',
        subType: 'control',
        type: 'critical',
        mapPinType: 'controles',
        badge: '🚓 Tránsito Municipal • Palpalá',
        time: 'Hace 31 min',
        title: 'Av. Martijena esq. Libertad (Palpalá)',
        desc: 'Control municipal frente a la rotonda de acceso a Palpalá. Precaución al doblar.',
        confirmCount: 11,
        dismissVotes: 0,
        verified: true,
        author: 'Comunidad Cadetes Palpalá',
        category: 'gruas',
        zone: 'Palpalá',
        lat: -24.2565,
        lng: -65.2115,
        expiresAt: t + 1.8 * HOUR_MS,
      },
    ],
    calles: [
      {
        id: 'seed-calle-1',
        layer: 'calles',
        subType: 'lluvia',
        type: 'weather',
        mapPinType: 'calles',
        badge: '🌊 Badén / Lluvia • Expira en ~5h',
        time: 'Hace 22 min',
        title: 'Colectora Suipacha / Chijra y Los Perales',
        desc: 'Badén crecido con arrastre de barro por lluvia. Desvío sugerido por Puente Senador Pérez.',
        confirmCount: 21,
        dismissVotes: 0,
        verified: false,
        extraText: 'Desvío +4 min',
        category: 'lluvia',
        zone: 'Centro y Barrios',
        lat: -24.171,
        lng: -65.2878,
        expiresAt: t + 4.5 * HOUR_MS,
      },
      {
        id: 'seed-calle-2',
        layer: 'calles',
        subType: 'obra',
        type: 'weather',
        mapPinType: 'calles',
        badge: '🚧 Calle Rota / Obra • Dura 30 días',
        time: 'Hace 2 días',
        title: 'Av. Almirante Brown altura 1100 (Media Calzada)',
        desc: 'Bache profundo y obra de agua potable señalizada con vallas. Precaución de noche.',
        confirmCount: 19,
        dismissVotes: 0,
        verified: true,
        extraText: 'Obra prolongada',
        category: 'lluvia',
        zone: 'Centro y Barrios',
        lat: -24.196,
        lng: -65.2918,
        routePoints: [
          [-24.196, -65.2918],
          [-24.1972, -65.2902],
          [-24.1984, -65.2888],
        ],
        expiresAt: t + 28 * DAY_MS,
      },
      {
        id: 'seed-calle-3',
        layer: 'calles',
        subType: 'obra',
        type: 'weather',
        mapPinType: 'calles',
        badge: '🚧 Calzada Dañada • Alto Comedero',
        time: 'Hace 1 día',
        title: 'Av. Forestal esq. Snopek (Pozo sin tapa)',
        desc: 'Asfalto roto en esquina muy transitada por motos, evitar carril derecho.',
        confirmCount: 9,
        dismissVotes: 0,
        verified: true,
        category: 'lluvia',
        zone: 'Alto Comedero',
        lat: -24.2412,
        lng: -65.2578,
        expiresAt: t + 29 * DAY_MS,
      },
    ],
    // Agenda Estable Permanente (No se borran con el tiempo; negocios de Jujuy en Google Maps)
    gomerias: [
      {
        id: 'seed-gom-1',
        layer: 'gomerias',
        subType: 'gomeria_estable',
        type: 'gomerias',
        mapPinType: 'gomerias',
        badge: '24 HS • Google Maps',
        title: 'Gomería El Chaqueño (Moto & Bici)',
        desc: 'Parche vulcanizado, válvulas y calibrado. 15% OFF con mochila PeYa.',
        address: 'Av. Almirante Brown 1420 • San Pedrito / Arias',
        hours: 'Abierto 24 Horas',
        phone: '+5493884123456',
        zone: 'Centro y Barrios',
        lat: -24.1974,
        lng: -65.2886,
        isPermanent: true,
        expiresAt: null,
      },
      {
        id: 'seed-gom-2',
        layer: 'gomerias',
        subType: 'gomeria_estable',
        type: 'gomerias',
        mapPinType: 'gomerias',
        badge: 'REPUESTOS • Google Maps',
        title: 'Repuestos San Salvador (Centro / Chijra)',
        desc: 'Piñones, cadenas reforzadas, cables de embrague, bujías y cámaras 110cc/150cc.',
        address: 'Calle Iguazú esq. Ayacucho • Centro',
        hours: 'Lun a Sáb 08:30 - 21:00',
        phone: '+5493884889900',
        zone: 'Centro y Barrios',
        lat: -24.1815,
        lng: -65.2982,
        isPermanent: true,
        expiresAt: null,
      },
      {
        id: 'seed-gom-3',
        layer: 'gomerias',
        subType: 'gomeria_estable',
        type: 'gomerias',
        mapPinType: 'gomerias',
        badge: 'TALLER • Google Maps',
        title: 'Motos & Bici Cuyaya Service',
        desc: 'Regulación de frenos en el acto, estirado de cadena, lubricación y rayos.',
        address: 'Av. Mariano Moreno 840 • Cuyaya',
        hours: 'Hasta 23:00 hs',
        phone: '+5493884665544',
        zone: 'Centro y Barrios',
        lat: -24.1892,
        lng: -65.3115,
        isPermanent: true,
        expiresAt: null,
      },
      {
        id: 'seed-gom-4',
        layer: 'gomerias',
        subType: 'gomeria_estable',
        type: 'gomerias',
        mapPinType: 'gomerias',
        badge: '24 HS RUTA 9 • Google Maps',
        title: 'Gomería 24hs Ruta 9 Alto Comedero',
        desc: 'Emparchado rápido de motos, balanceo, inflación y auxilio en zona Sur.',
        address: 'Colectora Ruta 9 Km 5 • Frente Pasarela',
        hours: 'Abierto 24 Horas',
        phone: '+5493884776655',
        zone: 'Alto Comedero',
        lat: -24.2315,
        lng: -65.2642,
        isPermanent: true,
        expiresAt: null,
      },
      {
        id: 'seed-gom-5',
        layer: 'gomerias',
        subType: 'gomeria_estable',
        type: 'gomerias',
        mapPinType: 'gomerias',
        badge: 'REMOLQUE & GOMERÍA • Google Maps',
        title: 'Taller & Gomería Palpalá Express',
        desc: 'Gomería y mecánica ligera. Auxilio por Ruta 66 y acceso Palpalá.',
        address: 'Av. Martijena 350 • Palpalá',
        hours: '07:00 a 01:00 hs',
        phone: '+5493885112233',
        zone: 'Palpalá',
        lat: -24.2582,
        lng: -65.2095,
        isPermanent: true,
        expiresAt: null,
      },
    ],
    // Agenda Estadística e Historial Colaborativo de Clientes / Direcciones (Exclusivo Delivery Nivel 2+)
    clientes: [
      {
        id: 'seed-cli-1',
        layer: 'clientes',
        subType: 'cliente_historial',
        type: 'clientes',
        mapPinType: 'clientes',
        tag: '🏢 Exige subir al depto',
        badge: '📋 Historial Dirección • Centro',
        title: 'Torre Belgrano 1140 (Edificio)',
        desc: 'El pin marca bien, pero en notas pide subir hasta el 4to piso sin lugar seguro para dejar la moto.',
        zone: 'Centro y Barrios',
        lat: -24.1846,
        lng: -65.3028,
        reportsCount: 7,
        confirmCount: 7,
        isPermanent: true,
        expiresAt: null,
        comments: [
          {
            id: 'c1',
            author: 'Cristian M. (Moto)',
            date: 'Hace 2 días',
            text: 'Siempre pide que subas por ascensor al 4° B aunque la vereda está llena de grúas.',
          },
          {
            id: 'c2',
            author: 'Nico R.',
            date: 'Ayer',
            text: 'Le avisás por chat de la app al salir del local y baja si le insistís.',
          },
        ],
      },
      {
        id: 'seed-cli-2',
        layer: 'clientes',
        subType: 'cliente_historial',
        type: 'clientes',
        mapPinType: 'clientes',
        tag: '📍 Vive 1 cuadra más arriba',
        badge: '📋 Historial Dirección • Alto Comedero',
        title: 'Pasaje 14 y Av. Forestal (Sector B3)',
        desc: 'La app ubica el pin sobre Av. Forestal pero la casa real está una cuadra hacia el cerro.',
        zone: 'Alto Comedero',
        lat: -24.2392,
        lng: -65.2618,
        reportsCount: 5,
        confirmCount: 5,
        isPermanent: true,
        expiresAt: null,
        comments: [
          {
            id: 'c3',
            author: 'Franco L.',
            date: 'Hace 3 días',
            text: 'Pin corrido 100 mts. Subir por el pasaje hasta la despensa "El Sol", portón verde.',
          },
        ],
      },
      {
        id: 'seed-cli-3',
        layer: 'clientes',
        subType: 'cliente_historial',
        type: 'clientes',
        mapPinType: 'clientes',
        tag: '📱 Teléfono mal en la app',
        badge: '📋 Referencia Entrega • Malvinas',
        title: 'B° Malvinas Mza 12 Lote 4',
        desc: 'El pin de la app cae sobre la avenida; ingresar por el pasaje lateral.',
        zone: 'Centro y Barrios',
        lat: -24.2068,
        lng: -65.2838,
        reportsCount: 4,
        confirmCount: 4,
        verified: true,
        isPermanent: true,
        expiresAt: null,
        comments: [
          {
            id: 'c4',
            author: 'Matías R.',
            date: 'Hace 5 días',
            text: 'Si no responde al timbre, avisar por el chat de la app antes de llegar.',
          },
        ],
      },
      {
        id: 'seed-cli-4',
        layer: 'clientes',
        subType: 'cliente_historial',
        type: 'clientes',
        mapPinType: 'clientes',
        tag: '⚠️ Cuponero / Reclamo Falso',
        badge: '📋 Alerta Estadística • Palpalá',
        title: 'Av. Hipólito Yrigoyen 230 (Palpalá)',
        desc: 'Varios compañeros reportaron reclamos por "pedido incompleto" después de entregar en mano.',
        zone: 'Palpalá',
        lat: -24.2542,
        lng: -65.2072,
        reportsCount: 6,
        confirmCount: 6,
        isPermanent: true,
        expiresAt: null,
        comments: [
          {
            id: 'c5',
            author: 'Lucas P.',
            date: 'Hace 4 días',
            text: 'Sacar foto nítida con ticket y bolsa abierta al entregar para evitar descuento en el pago.',
          },
        ],
      },
    ],
    negocios: [],
    sos: [],
  };
}

function parseExtraJson(rawExtra) {
  if (!rawExtra || typeof rawExtra !== 'string') return {};
  if (rawExtra.trim().startsWith('{')) {
    try {
      return JSON.parse(rawExtra);
    } catch {
      return {};
    }
  }
  return { extraText: rawExtra };
}

function formatRemainingTime(expiresAt) {
  if (!expiresAt) return 'Permanente';
  const diff = expiresAt - Date.now();
  if (diff <= 0) return 'Expirada';
  const mins = Math.floor(diff / 60000);
  if (mins < 60) return `Quedan ${mins} min`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) {
    const remM = mins % 60;
    return `Quedan ${hrs}h ${remM}m`;
  }
  const days = Math.ceil(hrs / 24);
  return `Quedan ${days} días`;
}

function decodeWmoWeather(code) {
  if (code === 0) return { desc: 'Despejado', icon: 'wb_sunny' };
  if (code === 1 || code === 2) return { desc: 'Algo Nublado', icon: 'partly_cloudy_day' };
  if (code === 3) return { desc: 'Nublado', icon: 'cloud' };
  if (code === 45 || code === 48) return { desc: 'Neblina / Bancos', icon: 'foggy' };
  if (code >= 51 && code <= 57) return { desc: 'Llovizna Ligera', icon: 'rainy' };
  if (code >= 61 && code <= 67) return { desc: 'Lluvia Activa', icon: 'rainy' };
  if (code >= 80 && code <= 82) return { desc: 'Chaparrones', icon: 'rainy' };
  if (code >= 95) return { desc: 'Tormenta Eléctrica', icon: 'thunderstorm' };
  return { desc: 'Nubosidad Variable', icon: 'cloud' };
}

function formatArPhone(raw = '') {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '+54 9 388 ';
  let digits = trimmed.replace(/\D/g, '');
  if (!digits) return '+54 9 388 ';
  if (digits.startsWith('549')) {
    return `+54 9 ${digits.slice(3)}`.trimEnd();
  }
  if (digits.startsWith('54')) {
    const rest = digits.slice(2).replace(/^9/, '');
    return `+54 9 ${rest}`.trimEnd();
  }
  if (digits.startsWith('0')) {
    digits = digits.slice(1);
  }
  return `+54 9 ${digits}`;
}

function hasRegisteredPhone(raw = '') {
  const digits = (raw || '').replace(/\D/g, '');
  const local = digits.startsWith('549')
    ? digits.slice(3)
    : digits.startsWith('54')
      ? digits.slice(2)
      : digits;
  return local.length >= 8;
}

const CLIENT_TAGS = [
  '⏳ Demora en recibir',
  '📵 No atiende / Canceló',
  '📍 Dirección confusa',
  '⚠️ Zona insegura / Acceso difícil',
  '😤 Trato hostil',
  '✏️ Otro',
];

function detectNearestMacroZone(lat, lng) {
  let bestZone = 'Centro y Barrios';
  let bestDist = Infinity;
  for (const z of Object.values(JUJUY_MACRO_ZONES)) {
    const dist = calculateDistanceMeters(lat, lng, z.center[0], z.center[1]);
    if (dist < bestDist) {
      bestDist = dist;
      bestZone = z.id;
    }
  }
  return bestZone;
}

function getPlaceEntityLabel(layer) {
  if (layer === 'gomerias') return 'gomería';
  if (layer === 'negocios') return 'negocio';
  return 'registro de cliente';
}

const SOS_OPTIONS = [
  {
    id: 'choque',
    urgency: 'grave',
    label: 'Choqué / Caí de la moto',
    icon: 'personal_injury',
    titlePrefix: '💥 ACCIDENTE / CAÍDA EN RUTA',
  },
  {
    id: 'robo',
    urgency: 'grave',
    label: 'Robo / Peligro en zona',
    icon: 'gpp_maybe',
    titlePrefix: '🛑 PELIGRO / SEGURIDAD',
  },
  {
    id: 'pinchadura',
    urgency: 'mecanico',
    label: 'Pinché rueda',
    icon: 'tire_repair',
    titlePrefix: '🛞 PINCHADURA',
  },
  {
    id: 'nafta',
    urgency: 'mecanico',
    label: 'Sin nafta',
    icon: 'local_gas_station',
    titlePrefix: '⛽ SIN NAFTA',
  },
  {
    id: 'cadena',
    urgency: 'mecanico',
    label: 'Cadena / Cable cortado',
    icon: 'link_off',
    titlePrefix: '⛓️ FALLA DE CADENA / CABLE',
  },
  {
    id: 'bateria',
    urgency: 'mecanico',
    label: 'No arranca / Eléctrico',
    icon: 'battery_alert',
    titlePrefix: '🔋 NO ARRANCA',
  },
  {
    id: 'relevo',
    urgency: 'mecanico',
    label: 'Relevo con pedido activo',
    icon: 'inventory_2',
    titlePrefix: '📦 RELEVO CON PEDIDO',
  },
];

/**
 * Selector de foto del negocio con botón directo de cámara trasera y galería.
 */
function PlacePhotoPicker({ imageUrl, compressing, onSelectFile, onClear }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="font-label-md text-label-md text-on-surface">
        Foto del local (opcional)
      </span>
      {imageUrl ? (
        <div className="flex items-center gap-3 rounded-xl bg-surface-container border border-outline-variant/60 p-2">
          <img
            src={imageUrl}
            alt="Vista previa del local"
            className="w-14 h-14 rounded-lg object-cover border border-outline-variant/50 shrink-0"
          />
          <div className="flex items-center gap-1.5 flex-wrap">
            <label
              className={`px-2.5 py-1.5 rounded-full bg-[#005A7D] text-white font-label-sm text-[11px] font-bold cursor-pointer inline-flex items-center gap-1 hover:opacity-95 ${
                compressing ? 'opacity-60 pointer-events-none' : ''
              }`}
            >
              <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                photo_camera
              </span>
              <span>Cámara</span>
              <input
                type="file"
                accept="image/*"
                capture="environment"
                disabled={compressing}
                onChange={onSelectFile}
                className="hidden"
              />
            </label>
            <label
              className={`px-2.5 py-1.5 rounded-full bg-[#E0F2FE] text-[#005A7D] font-label-sm text-[11px] font-bold cursor-pointer inline-flex items-center gap-1 hover:bg-sky-200/70 ${
                compressing ? 'opacity-60 pointer-events-none' : ''
              }`}
            >
              <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                photo_library
              </span>
              <span>Galería</span>
              <input
                type="file"
                accept="image/*"
                disabled={compressing}
                onChange={onSelectFile}
                className="hidden"
              />
            </label>
            <button
              type="button"
              onClick={onClear}
              className="px-2.5 py-1.5 rounded-full bg-surface-container-highest text-secondary font-label-sm text-[11px] font-bold hover:text-error"
            >
              Quitar
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <label
            className={`flex items-center justify-center gap-1.5 rounded-xl bg-[#005A7D] text-white px-3 py-2.5 font-label-md text-label-md cursor-pointer hover:opacity-95 active:scale-[0.98] transition-all ${
              compressing ? 'opacity-60 pointer-events-none' : ''
            }`}
          >
            <span className="material-symbols-outlined text-lg" aria-hidden="true">
              photo_camera
            </span>
            <span>{compressing ? 'Procesando...' : 'Sacar foto'}</span>
            <input
              type="file"
              accept="image/*"
              capture="environment"
              disabled={compressing}
              onChange={onSelectFile}
              className="hidden"
            />
          </label>
          <label
            className={`flex items-center justify-center gap-1.5 rounded-xl border border-dashed border-[#005A7D]/45 bg-[#E0F2FE]/55 px-3 py-2.5 font-label-md text-label-md text-[#005A7D] cursor-pointer hover:bg-[#E0F2FE]/80 active:scale-[0.98] transition-all ${
              compressing ? 'opacity-60 pointer-events-none' : ''
            }`}
          >
            <span className="material-symbols-outlined text-lg" aria-hidden="true">
              photo_library
            </span>
            <span>{compressing ? 'Procesando...' : 'Galería'}</span>
            <input
              type="file"
              accept="image/*"
              disabled={compressing}
              onChange={onSelectFile}
              className="hidden"
            />
          </label>
        </div>
      )}
    </div>
  );
}

export default function MapaPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, profile, canWriteMap, canUseCadeteTools, isAdmin, updateProfile } = useAuth();

  const [selectedZone, setSelectedZone] = useState('Centro y Barrios');
  const [selectedSubzone, setSelectedSubzone] = useState('Microcentro');
  const [selectedSubzoneCoords, setSelectedSubzoneCoords] = useState(null);

  // Capas separadas (NUNCA mezcladas): 'controles' | 'calles' | 'gomerias' | 'negocios' | 'clientes' | 'sos'
  const [activeLayer, setActiveLayer] = useState('controles');

  // Datos combinados (semillas solo en demo local sin Supabase + Supabase + ediciones locales)
  const [seeds] = useState(() =>
    isSupabaseConfigured
      ? { controles: [], calles: [], gomerias: [], negocios: [], clientes: [], sos: [] }
      : getInitialSeeds()
  );
  const [dbItems, setDbItems] = useState([]);
  const [clockMs, setClockMs] = useState(() => Date.now());
  const [localExtrasById, setLocalExtrasById] = useState(() => {
    try {
      const saved = localStorage.getItem('comuna_rider_local_overrides_v1');
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });
  const [confirmedItems, setConfirmedItems] = useState({});
  const [dismissedByMe, setDismissedByMe] = useState({});

  // Estado UI de barra deslizable, clima y modales
  const containerRef = useRef(null);
  const [sheetHeightPx, setSheetHeightPx] = useState(SHEET_COLLAPSED_PX);
  const [isDraggingSheet, setIsDraggingSheet] = useState(false);
  const sheetDragRef = useRef({
    active: false,
    startY: 0,
    startHeight: SHEET_COLLAPSED_PX,
    moved: false,
  });

  const [pickedCoords, setPickedCoords] = useState(null);
  const [isPlacingPin, setIsPlacingPin] = useState(false);
  const [isReportModalOpen, setIsReportModalOpen] = useState(false);
  const [savingAlert, setSavingAlert] = useState(false);
  const [busyItemId, setBusyItemId] = useState(null);
  const [toastMessage, setToastMessage] = useState(null);

  const showToast = useCallback((msg) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 3400);
  }, []);

  // Formulario al soltar pin ("Agregar Alerta")
  const [reportTab, setReportTab] = useState(null); // null | 'ruta' | 'trabajo'
  const [reportLayer, setReportLayer] = useState(null); // null | 'controles' | 'calles' | 'gomerias' | 'negocios' | 'clientes'
  const [reportSubType, setReportSubType] = useState(null); // null | 'control' | 'lluvia' | 'obra' | 'gomeria_estable' | 'negocio_local' | 'cliente_historial'
  const [reportTitle, setReportTitle] = useState('');
  const [reportTag, setReportTag] = useState('');
  const [reportAddress, setReportAddress] = useState('');
  const [reportHours, setReportHours] = useState('');
  const [reportDesc, setReportDesc] = useState('');
  const [reportPhone, setReportPhone] = useState('');
  const [reportImage, setReportImage] = useState('');
  const [reportRoutePoints, setReportRoutePoints] = useState([]);
  const [isDrawingRoute, setIsDrawingRoute] = useState(false);
  const [draftRoutePoints, setDraftRoutePoints] = useState([]);
  const [selectedRouteBounds, setSelectedRouteBounds] = useState(null);
  const [compressingReportImage, setCompressingReportImage] = useState(false);
  const [zoomedPlacePhoto, setZoomedPlacePhoto] = useState(null);
  const [editingPlace, setEditingPlace] = useState(null);
  const [editTitle, setEditTitle] = useState('');
  const [editTag, setEditTag] = useState('');
  const [editAddress, setEditAddress] = useState('');
  const [editHours, setEditHours] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editImage, setEditImage] = useState('');
  const [editLat, setEditLat] = useState(null);
  const [editLng, setEditLng] = useState(null);
  const [editZone, setEditZone] = useState('Centro y Barrios');
  const [relocatingEditDraft, setRelocatingEditDraft] = useState(null);
  const [savingEditPlace, setSavingEditPlace] = useState(false);
  const [compressingEditImage, setCompressingEditImage] = useState(false);
  const [reportingTarget, setReportingTarget] = useState(null); // { place, note }
  const [reportReason, setReportReason] = useState(PLACE_REPORT_REASONS[0].id);
  const [reportDetails, setReportDetails] = useState('');
  const [submittingPlaceReport, setSubmittingPlaceReport] = useState(false);
  const [mergeTargetItem, setMergeTargetItem] = useState(null);
  const [selectedMapPin, setSelectedMapPin] = useState(null);
  const reportDetailInputRef = useRef(null);

  // Historial de Clientes y Negocios: input inline para agregar experiencia a un registro existente
  const [commentingItemId, setCommentingItemId] = useState(null);
  const [newCommentText, setNewCommentText] = useState('');

  // Sistema SOS completo (Exclusivo canUseCadeteTools)
  const [isSosModalOpen, setIsSosModalOpen] = useState(false);
  const [sosCategory, setSosCategory] = useState(null); // null | 'grave' | 'mecanico'
  const [selectedSosOption, setSelectedSosOption] = useState(null);
  const [sosNote, setSosNote] = useState('');
  const [sosPhone, setSosPhone] = useState('');
  const [sosCoords, setSosCoords] = useState(null);
  const [sosAddress, setSosAddress] = useState('');
  const [gpsStatus, setGpsStatus] = useState('idle'); // 'idle' | 'locating' | 'ready' | 'manual' | 'error'
  const [isPickingSosOnMap, setIsPickingSosOnMap] = useState(false);
  const [sendingSos, setSendingSos] = useState(false);
  const [lastSentSos, setLastSentSos] = useState(null);

  const handleCancelPlacing = useCallback(() => {
    setIsPlacingPin(false);
    if (isPickingSosOnMap) {
      setIsPickingSosOnMap(false);
      setIsSosModalOpen(true);
      return;
    }
    if (relocatingEditDraft) {
      const draft = relocatingEditDraft;
      setRelocatingEditDraft(null);
      setEditingPlace(draft.item);
      setEditTitle(draft.title);
      setEditTag(draft.tag);
      setEditAddress(draft.address);
      setEditHours(draft.hours);
      setEditPhone(draft.phone);
      setEditDesc(draft.desc);
      setEditImage(draft.image);
      setEditLat(draft.lat);
      setEditLng(draft.lng);
      setEditZone(draft.zone);
    }
  }, [isPickingSosOnMap, relocatingEditDraft]);

  const clearReportFormFields = useCallback(() => {
    if (reportImage) {
      deletePlacePhotoByUrl(reportImage);
      setReportImage('');
    }
    setReportTitle('');
    setReportTag('');
    setReportAddress('');
    setReportHours('');
    setReportDesc('');
    setReportPhone('');
    setReportRoutePoints([]);
    setDraftRoutePoints([]);
    setMergeTargetItem(null);
  }, [reportImage]);

  const resetReportModalState = useCallback(
    (nextTab = null) => {
      clearReportFormFields();
      setReportTab(nextTab);
      setReportLayer(null);
      setReportSubType(null);
    },
    [clearReportFormFields]
  );

  const closeReportModal = useCallback(() => {
    if (savingAlert) return;
    setIsDrawingRoute(false);
    resetReportModalState(null);
    setIsReportModalOpen(false);
  }, [savingAlert, resetReportModalState]);

  const handleBackToReportCategories = useCallback(() => {
    clearReportFormFields();
    setReportLayer(null);
    setReportSubType(null);
  }, [clearReportFormFields]);

  const handleReportModalStepBack = useCallback(() => {
    if (reportLayer === 'calles' && reportSubType) {
      setReportSubType(null);
      return;
    }
    handleBackToReportCategories();
  }, [reportLayer, reportSubType, handleBackToReportCategories]);

  const handleCancelDrawingRoute = useCallback(() => {
    setIsDrawingRoute(false);
    setDraftRoutePoints([]);
    setIsReportModalOpen(true);
  }, []);

  const closeEditModal = useCallback(() => {
    if (savingEditPlace) return;
    if (editImage && editImage !== (editingPlace?.imageUrl || '')) {
      deletePlacePhotoByUrl(editImage);
    }
    setEditingPlace(null);
  }, [savingEditPlace, editImage, editingPlace]);

  const closeSosModal = useCallback(() => {
    if (sendingSos) return;
    setIsSosModalOpen(false);
    setSosCategory(null);
    setSelectedSosOption(null);
    setSosNote('');
  }, [sendingSos]);

  useModalBackHandler(isPlacingPin, handleCancelPlacing);
  useModalBackHandler(isDrawingRoute, handleCancelDrawingRoute);
  useModalBackHandler(isReportModalOpen, closeReportModal);
  useModalBackHandler(
    Boolean(isReportModalOpen && reportLayer && canUseCadeteTools),
    handleBackToReportCategories
  );
  useModalBackHandler(
    Boolean(isReportModalOpen && reportLayer === 'calles' && reportSubType && canUseCadeteTools),
    () => setReportSubType(null)
  );
  useModalBackHandler(Boolean(isSosModalOpen && canUseCadeteTools), closeSosModal);
  useModalBackHandler(Boolean(zoomedPlacePhoto), () => setZoomedPlacePhoto(null));
  useModalBackHandler(Boolean(editingPlace), closeEditModal);
  useModalBackHandler(Boolean(reportingTarget), () => !submittingPlaceReport && setReportingTarget(null));

  // Ticker de 60s para actualizar ventana de 15 min y expiraciones sin re-renderizar en cada clic
  useEffect(() => {
    const timer = setInterval(() => {
      setClockMs(Date.now());
    }, 60000);
    return () => clearInterval(timer);
  }, []);

  // Foco directo al volver desde /moderador ("Ver en mapa")
  useEffect(() => {
    const focusCoords = location.state?.focusCoords;
    const focusLayer = location.state?.focusLayer;
    if (!focusCoords && !focusLayer) return;

    if (focusLayer) {
      if (focusLayer === 'gomerias' || focusLayer === 'controles' || focusLayer === 'calles' || canUseCadeteTools) {
        setActiveLayer(focusLayer);
      }
    }
    if (Array.isArray(focusCoords) && typeof focusCoords[0] === 'number' && typeof focusCoords[1] === 'number') {
      setSelectedSubzoneCoords(focusCoords);
    }
    if (location.state?.focusPlaceId) {
      setSheetHeightPx(getHalfSheetHeight());
      const targetId = location.state.focusPlaceId;
      setTimeout(() => {
        document.getElementById(`map-card-${targetId}`)?.scrollIntoView({
          behavior: 'smooth',
          block: 'center',
        });
      }, 280);
    }
    navigate(location.pathname, { replace: true, state: {} });
  }, [location.state, location.pathname, navigate, canUseCadeteTools]);

  // Clima
  const [isWeatherExpanded, setIsWeatherExpanded] = useState(false);
  const hourlyScrollRef = useRef(null);
  const weatherIdleTimerRef = useRef(null);
  const dragScrollState = useRef({ isDown: false, startX: 0, scrollLeft: 0 });
  const [weather, setWeather] = useState({
    temp: 17,
    feelsLike: 16,
    humidity: 60,
    wind: 7,
    rainProb: 0,
    desc: 'Nublado',
    icon: 'cloud',
    source: 'SMN Jujuy',
    hourly: [],
  });

  useEffect(() => {
    if (hasRegisteredPhone(profile?.whatsapp)) {
      setSosPhone(formatArPhone(profile.whatsapp));
    }
  }, [profile?.whatsapp]);

  // Si un usuario baja de nivel a N1 y estaba viendo Negocios, Clientes o SOS, lo pasamos a Controles
  useEffect(() => {
    if (
      !canUseCadeteTools &&
      (activeLayer === 'negocios' || activeLayer === 'clientes' || activeLayer === 'sos')
    ) {
      setActiveLayer('controles');
    }
  }, [canUseCadeteTools, activeLayer]);

  useEffect(() => {
    if (!isReportModalOpen) {
      setMergeTargetItem(null);
      setReportImage('');
    }
  }, [isReportModalOpen]);

  useEffect(() => {
    setSelectedMapPin(null);
  }, [activeLayer, isPlacingPin, isDrawingRoute]);

  const saveLocalOverride = useCallback((id, patch) => {
    setLocalExtrasById((prev) => {
      const next = { ...prev, [id]: { ...(prev[id] || {}), ...patch } };
      try {
        localStorage.setItem('comuna_rider_local_overrides_v1', JSON.stringify(next));
      } catch {
        // Ignora errores de cuota en storage
      }
      return next;
    });
  }, []);

  const macroZonesList = Object.values(JUJUY_MACRO_ZONES);
  const currentMacroZone =
    JUJUY_MACRO_ZONES[selectedZone] || JUJUY_MACRO_ZONES['Centro y Barrios'];

  const getMaxSheetHeight = useCallback(() => {
    const h = containerRef.current?.clientHeight || window.innerHeight - 128;
    return Math.max(320, Math.round(h * 0.84));
  }, []);

  const getHalfSheetHeight = useCallback(() => {
    const h = containerRef.current?.clientHeight || window.innerHeight - 128;
    return Math.max(250, Math.round(h * 0.5));
  }, []);

  // Deep-link desde notificaciones del navegador (?layer=...&lat=...&lng=...)
  useEffect(() => {
    if (!location.search) return;
    const params = new URLSearchParams(location.search);
    const layer = params.get('layer');
    const latRaw = params.get('lat');
    const lngRaw = params.get('lng');
    const lat = latRaw !== null ? Number(latRaw) : NaN;
    const lng = lngRaw !== null ? Number(lngRaw) : NaN;

    let handled = false;
    if (
      layer === 'controles' ||
      layer === 'calles' ||
      layer === 'gomerias' ||
      (layer === 'sos' && canUseCadeteTools)
    ) {
      setActiveLayer(layer);
      handled = true;
    }
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      setSelectedSubzoneCoords([lat, lng]);
      setSheetHeightPx(getHalfSheetHeight());
      handled = true;
    }
    if (handled) {
      navigate(location.pathname, { replace: true });
    }
  }, [location.search, location.pathname, navigate, canUseCadeteTools, getHalfSheetHeight]);

  // Gestos del Bottom Sheet
  const handleSheetPointerStart = (clientY) => {
    if (isPlacingPin || isDrawingRoute) return;
    sheetDragRef.current = {
      active: true,
      startY: clientY,
      startHeight: sheetHeightPx,
      moved: false,
    };
    setIsDraggingSheet(true);
  };

  const handleSheetPointerMove = useCallback(
    (clientY) => {
      if (!sheetDragRef.current.active) return;
      const deltaY = sheetDragRef.current.startY - clientY;
      if (Math.abs(deltaY) > 5) {
        sheetDragRef.current.moved = true;
      }
      const maxH = getMaxSheetHeight();
      const nextHeight = Math.min(
        maxH,
        Math.max(SHEET_COLLAPSED_PX, sheetDragRef.current.startHeight + deltaY)
      );
      setSheetHeightPx(nextHeight);
    },
    [getMaxSheetHeight]
  );

  const handleSheetPointerEnd = useCallback(() => {
    if (!sheetDragRef.current.active) return;
    const wasMoved = sheetDragRef.current.moved;
    const startH = sheetDragRef.current.startHeight;
    sheetDragRef.current.active = false;
    setIsDraggingSheet(false);

    const maxH = getMaxSheetHeight();
    const halfH = getHalfSheetHeight();

    if (!wasMoved) {
      if (startH <= SHEET_COLLAPSED_PX + 20) {
        setSheetHeightPx(halfH);
      } else if (startH < maxH - 40) {
        setSheetHeightPx(maxH);
      } else {
        setSheetHeightPx(SHEET_COLLAPSED_PX);
      }
      return;
    }

    setSheetHeightPx((currentH) => {
      const delta = currentH - startH;
      if (delta > 45) return currentH > halfH + 30 ? maxH : halfH;
      if (delta < -45) return currentH < halfH - 20 ? SHEET_COLLAPSED_PX : halfH;
      if (currentH < SHEET_COLLAPSED_PX + 35) return SHEET_COLLAPSED_PX;
      return currentH;
    });
  }, [getHalfSheetHeight, getMaxSheetHeight]);

  useEffect(() => {
    if (!isDraggingSheet) return;
    const onMouseMove = (e) => handleSheetPointerMove(e.clientY);
    const onMouseUp = () => handleSheetPointerEnd();
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, [isDraggingSheet, handleSheetPointerMove, handleSheetPointerEnd]);

  const handleSelectMacroZone = (zoneId) => {
    setSelectedZone(zoneId);
    const nextMacro = JUJUY_MACRO_ZONES[zoneId];
    if (nextMacro?.subzones?.[0]) {
      setSelectedSubzone(nextMacro.subzones[0].name);
    }
    setSelectedSubzoneCoords(null);
  };

  // Cargar alertas vigentes desde Supabase (map_places + alerts temporales en paralelo)
  const fetchAlerts = useCallback(async () => {
    if (!isSupabaseConfigured) return;

    const mapLegacyAlertRow = (row) => {
      const parsed = parseExtraJson(row.extra);
      const createdMs = row.created_at ? new Date(row.created_at).getTime() : Date.now();
      let layer = 'controles';
      let mapPinType = 'controles';
      let subType = parsed.subType || 'control';
      let defaultExpires = createdMs + TTL_BY_SUBTYPE.control;

      if (row.category === 'sos' || row.type === 'sos') {
        layer = 'sos';
        mapPinType = 'sos';
        subType = 'sos';
        defaultExpires = createdMs + TTL_BY_SUBTYPE.sos;
      } else if (row.category === 'lluvia') {
        layer = 'calles';
        mapPinType = 'calles';
        subType = parsed.subType === 'obra' ? 'obra' : 'lluvia';
        defaultExpires =
          createdMs + (subType === 'obra' ? TTL_BY_SUBTYPE.obra : TTL_BY_SUBTYPE.lluvia);
      }

      return {
        id: row.id,
        user_id: row.user_id,
        storageTable: 'alerts',
        layer,
        subType,
        type: row.type || 'critical',
        mapPinType,
        badge: row.badge || 'Alerta Jujuy',
        time: parsed.eventTime || 'Reciente',
        title: row.title,
        desc: row.description,
        confirmCount: row.confirm_count ?? 1,
        dismissVotes: parsed.dismissVotes ?? 0,
        verified: row.verified ?? true,
        author: row.author_name ? `Por: ${row.author_name}` : undefined,
        category: row.category,
        zone: row.zone || 'Centro',
        lat: typeof row.lat === 'number' ? row.lat : -24.1858,
        lng: typeof row.lng === 'number' ? row.lng : -65.2995,
        expiresAt: parsed.expiresAt !== undefined ? parsed.expiresAt : defaultExpires,
        isPermanent: false,
        urgency: parsed.urgency || 'mecanico',
        phone: extractPhoneFromSosRow(row, parsed),
        isRealGps: Boolean(parsed.isRealGps),
        accuracy: typeof parsed.accuracy === 'number' ? parsed.accuracy : null,
        helpers: Array.isArray(parsed.helpers) ? parsed.helpers : [],
        extraText: parsed.extraText,
        routePoints: row.category === 'lluvia' ? sanitizeRoutePoints(parsed.routePoints) : [],
        createdAtMs: createdMs,
        isFromDb: true,
      };
    };

    const mapPlaceRow = (row) => {
      const layer =
        row.place_type === 'gomeria'
          ? 'gomerias'
          : row.place_type === 'negocio'
            ? 'negocios'
            : 'clientes';
      const subType =
        row.place_type === 'gomeria'
          ? 'gomeria_estable'
          : row.place_type === 'negocio'
            ? 'negocio_local'
            : 'cliente_historial';
      const zoneLabel = row.zone || 'Centro y Barrios';
      const badge =
        layer === 'gomerias'
          ? `${row.hours || 'Consultar horario'} • Agenda Estable`
          : layer === 'negocios'
            ? `${row.tag || '🏪 Local / Negocio'} • ${zoneLabel}`
            : `📋 Historial Dirección • ${zoneLabel}`;

      const rawNotes = Array.isArray(row.map_place_notes) ? [...row.map_place_notes] : [];
      rawNotes.sort((a, b) => new Date(a.created_at || 0) - new Date(b.created_at || 0));
      const comments = rawNotes.map((n) => ({
        id: n.id,
        user_id: n.user_id,
        author: n.author_name || 'Cadete Verificado',
        date: n.created_at
          ? new Date(n.created_at).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' })
          : 'Reciente',
        text: n.note,
      }));

      return {
        id: row.id,
        user_id: row.user_id,
        storageTable: 'map_places',
        placeType: row.place_type,
        layer,
        subType,
        type: layer,
        mapPinType: layer,
        badge,
        time: 'Fijo',
        title: row.title,
        desc: row.description || '',
        confirmCount: row.reports_count ?? 1,
        dismissVotes: 0,
        verified: Boolean(row.verified),
        author: row.author_name ? `Por: ${row.author_name}` : undefined,
        category: layer === 'gomerias' ? 'gomeria' : 'cuponeros',
        zone: zoneLabel,
        lat: typeof row.lat === 'number' ? row.lat : -24.1858,
        lng: typeof row.lng === 'number' ? row.lng : -65.2995,
        expiresAt: null,
        isPermanent: true,
        address: row.address || '',
        hours: row.hours || 'Consultar horario',
        phone: layer === 'clientes' ? '' : row.phone || '',
        imageUrl: layer === 'clientes' ? '' : row.image_url || '',
        tag:
          row.tag ||
          (layer === 'negocios'
            ? BUSINESS_TAGS[0]
            : layer === 'clientes'
              ? CLIENT_TAGS[0]
              : ''),
        reportsCount: row.reports_count ?? 1,
        comments,
        createdAtMs: row.created_at ? new Date(row.created_at).getTime() : Date.now(),
        isFromDb: true,
      };
    };

    try {
      const thirtyOneDaysAgoIso = new Date(Date.now() - 31 * DAY_MS).toISOString();
      const placesSelect = canUseCadeteTools
        ? '*, map_place_notes(id, user_id, author_name, note, created_at)'
        : '*';

      const [placesRes, alertsRes] = await Promise.all([
        supabase
          .from('map_places')
          .select(placesSelect)
          .order('created_at', { ascending: false })
          .limit(500),
        supabase
          .from('alerts')
          .select('*')
          .in('category', ['gruas', 'lluvia', 'sos'])
          .gte('created_at', thirtyOneDaysAgoIso)
          .order('created_at', { ascending: false })
          .limit(200),
      ]);

      if (placesRes.error) {
        logClientError({
          scope: 'mapa.fetch_places',
          error: placesRes.error,
          route: '/',
          userId: user?.id,
        });
        showToast(toFriendlyErrorMessage(placesRes.error, 'No se pudieron cargar los lugares del mapa.'));
      }
      if (alertsRes.error) {
        logClientError({
          scope: 'mapa.fetch_alerts',
          error: alertsRes.error,
          route: '/',
          userId: user?.id,
        });
      }

      const mappedTemp =
        !alertsRes.error && Array.isArray(alertsRes.data)
          ? alertsRes.data
              .filter(
                (row) =>
                  row.badge !== '🚩 Reporte Feria' &&
                  row.badge !== '📢 Aviso Admin' &&
                  !String(row.extra || '').includes('"feria_report"') &&
                  !String(row.extra || '').includes('"admin_announcement"')
              )
              .map(mapLegacyAlertRow)
          : [];

      const mappedPlaces =
        !placesRes.error && Array.isArray(placesRes.data) ? placesRes.data.map(mapPlaceRow) : [];
      setDbItems([...mappedTemp, ...mappedPlaces]);
    } catch (err) {
      logClientError({ scope: 'mapa.fetch_all', error: err, route: '/', userId: user?.id });
      showToast(toFriendlyErrorMessage(err, 'No se pudo actualizar el mapa.'));
    }
  }, [canUseCadeteTools, showToast, user?.id]);

  useEffect(() => {
    fetchAlerts();

    if (!isSupabaseConfigured) return;
    let debounceTimer = null;
    const scheduleRefresh = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        fetchAlerts();
      }, 350);
    };

    const channel = supabase
      .channel('public:alerts:realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'alerts' }, (payload) => {
        scheduleRefresh();
        if (
          payload.eventType === 'INSERT' &&
          payload.new?.category === 'sos' &&
          payload.new?.user_id !== user?.id
        ) {
          try {
            navigator.vibrate?.([250, 120, 250]);
          } catch {
            // Vibra solo si el dispositivo/navegador lo soporta
          }
        }
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'map_places' }, scheduleRefresh);

    if (canUseCadeteTools) {
      channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'map_place_notes' },
        scheduleRefresh
      );
    }

    channel.subscribe();

    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      supabase.removeChannel(channel);
    };
  }, [fetchAlerts, user?.id, canUseCadeteTools]);

  // Construir listas limpias memoizadas combinando Supabase + Semillas + Overrides locales + Expiración
  const getItemsForLayer = useCallback(
    (layerKey) => {
      const combined = [
        ...dbItems.filter((item) => item.layer === layerKey),
        ...(seeds[layerKey] || []),
      ];

      return combined
        .map((item) => {
          const override = localExtrasById[item.id];
          return override ? { ...item, ...override } : item;
        })
        .filter((item) => {
          if (item.deleted) return false;
          if (!item.isPermanent && item.expiresAt && item.expiresAt <= clockMs) return false;
          if (!item.isPermanent && (item.dismissVotes || 0) >= 2 && item.subType !== 'obra') {
            return false;
          }
          if (item.subType === 'obra' && (item.dismissVotes || 0) >= 3) {
            return false;
          }
          return true;
        });
    },
    [dbItems, seeds, localExtrasById, clockMs]
  );

  const controlesItems = useMemo(() => getItemsForLayer('controles'), [getItemsForLayer]);
  const callesItems = useMemo(() => getItemsForLayer('calles'), [getItemsForLayer]);
  const gomeriasItems = useMemo(() => getItemsForLayer('gomerias'), [getItemsForLayer]);
  const negociosItems = useMemo(
    () => (canUseCadeteTools ? getItemsForLayer('negocios') : []),
    [canUseCadeteTools, getItemsForLayer]
  );
  const clientesItems = useMemo(
    () => (canUseCadeteTools ? getItemsForLayer('clientes') : []),
    [canUseCadeteTools, getItemsForLayer]
  );
  const sosItems = useMemo(
    () => (canUseCadeteTools ? getItemsForLayer('sos') : []),
    [canUseCadeteTools, getItemsForLayer]
  );

  const activeLayerItems = useMemo(() => {
    if (activeLayer === 'calles') return callesItems;
    if (activeLayer === 'gomerias') return gomeriasItems;
    if (activeLayer === 'negocios' && canUseCadeteTools) return negociosItems;
    if (activeLayer === 'clientes' && canUseCadeteTools) return clientesItems;
    if (activeLayer === 'sos' && canUseCadeteTools) return sosItems;
    return controlesItems;
  }, [
    activeLayer,
    canUseCadeteTools,
    controlesItems,
    callesItems,
    gomeriasItems,
    negociosItems,
    clientesItems,
    sosItems,
  ]);

  // Clima SMN / Open-Meteo
  useEffect(() => {
    let active = true;
    const coords = selectedSubzoneCoords || currentMacroZone.center || [-24.1858, -65.2995];
    const [lat, lng] = coords;

    async function loadWeather() {
      try {
        const res = await fetchWithTimeout(
          `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m&hourly=temperature_2m,precipitation_probability,precipitation,wind_speed_10m,weather_code&forecast_days=2&timezone=America%2FArgentina%2FJujuy`,
          {},
          8000
        );
        if (!res.ok) return;
        const data = await res.json();
        if (!active || !data?.current) return;

        const wmo = decodeWmoWeather(data.current.weather_code);
        const nowHour = new Date().getHours();
        const rainProb =
          data?.hourly?.precipitation_probability?.[nowHour] ??
          (data.current.precipitation > 0 ? 80 : 10);

        const hourlyItems = [];
        if (data?.hourly?.time) {
          for (let i = nowHour; i < nowHour + 12 && i < data.hourly.time.length; i++) {
            const rawTime = data.hourly.time[i] || '';
            const hourLabel = rawTime.split('T')[1] || `${i % 24}:00`;
            const hWmo = decodeWmoWeather(data.hourly.weather_code?.[i] ?? 3);
            hourlyItems.push({
              hour: i === nowHour ? 'Ahora' : hourLabel,
              temp: Math.round(data.hourly.temperature_2m?.[i] ?? data.current.temperature_2m),
              rainProb: Math.round(data.hourly.precipitation_probability?.[i] ?? 0),
              precipMm: Number(data.hourly.precipitation?.[i] ?? 0).toFixed(1),
              wind: Math.round(data.hourly.wind_speed_10m?.[i] ?? 0),
              icon: hWmo.icon,
            });
          }
        }

        setWeather({
          temp: Math.round(data.current.temperature_2m),
          feelsLike: Math.round(data.current.apparent_temperature),
          humidity: Math.round(data.current.relative_humidity_2m),
          wind: Math.round(data.current.wind_speed_10m),
          rainProb,
          desc: wmo.desc,
          icon: wmo.icon,
          source: 'SMN Jujuy',
          hourly: hourlyItems,
        });
      } catch {
        // Mantiene último estado válido
      }
    }

    loadWeather();
    return () => {
      active = false;
    };
  }, [selectedZone, selectedSubzoneCoords, currentMacroZone.center]);

  const resetWeatherIdleTimer = useCallback(() => {
    if (weatherIdleTimerRef.current) clearTimeout(weatherIdleTimerRef.current);
    weatherIdleTimerRef.current = setTimeout(() => {
      setIsWeatherExpanded(false);
    }, 25000);
  }, []);

  useEffect(() => {
    if (!isWeatherExpanded) {
      if (weatherIdleTimerRef.current) clearTimeout(weatherIdleTimerRef.current);
      return;
    }
    resetWeatherIdleTimer();
    return () => {
      if (weatherIdleTimerRef.current) clearTimeout(weatherIdleTimerRef.current);
    };
  }, [isWeatherExpanded, resetWeatherIdleTimer]);

  // Iniciar colocación de pin arrastrable
  const handleStartAddAlert = () => {
    if (!canWriteMap) {
      if (
        window.confirm(
          '🔒 Para agregar alertas o puntos al mapa debés iniciar sesión (Nivel 1 Ciudadano o Delivery Verificado). ¿Ir a Mi Perfil?'
        )
      ) {
        navigate('/perfil');
      }
      return;
    }
    setSheetHeightPx(SHEET_COLLAPSED_PX);
    setIsWeatherExpanded(false);
    setIsPlacingPin((prev) => !prev);
  };

  const applyPresetByLayer = (layerChoice) => {
    if (layerChoice === 'controles') {
      if (reportLayer !== 'controles') clearReportFormFields();
      setReportTab('ruta');
      setReportLayer('controles');
      setReportSubType('control');
    } else if (layerChoice === 'calles') {
      if (reportLayer !== 'calles') clearReportFormFields();
      setReportTab('ruta');
      setReportLayer('calles');
      setReportSubType(null);
    } else if (layerChoice === 'calles_lluvia') {
      if (reportLayer !== 'calles') clearReportFormFields();
      setReportTab('ruta');
      setReportLayer('calles');
      setReportSubType('lluvia');
    } else if (layerChoice === 'calles_obra') {
      if (reportLayer !== 'calles') clearReportFormFields();
      setReportTab('ruta');
      setReportLayer('calles');
      setReportSubType('obra');
    } else if (layerChoice === 'gomerias') {
      if (reportLayer !== 'gomerias') clearReportFormFields();
      setReportTab('ruta');
      setReportLayer('gomerias');
      setReportSubType('gomeria_estable');
    } else if (layerChoice === 'negocios') {
      if (reportLayer !== 'negocios') clearReportFormFields();
      setReportTab('trabajo');
      setReportLayer('negocios');
      setReportSubType('negocio_local');
    } else if (layerChoice === 'clientes') {
      if (reportLayer !== 'clientes') clearReportFormFields();
      setReportTab('trabajo');
      setReportLayer('clientes');
      setReportSubType('cliente_historial');
    }
  };

  const resolveReverseAddress = useCallback(async (lat, lng, timeoutMs = 3000) => {
    try {
      const res = await fetchWithTimeout(
        `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&accept-language=es`,
        {},
        timeoutMs
      );
      if (!res.ok) return '';
      const data = await res.json();
      const addr = data?.address || {};
      const road = addr.road || addr.pedestrian || '';
      const house = addr.house_number ? ` ${addr.house_number}` : '';
      const barrio = addr.neighbourhood || addr.suburb || addr.quarter || '';
      const compact = [road ? `${road}${house}` : '', barrio].filter(Boolean).join(', ');
      return compact || data?.display_name?.split(',').slice(0, 2).join(',').trim() || '';
    } catch {
      return '';
    }
  }, []);

  const handlePinPlaced = async (coords) => {
    setIsPlacingPin(false);
    if (isPickingSosOnMap) {
      setIsPickingSosOnMap(false);
      setSosCoords({ lat: coords.lat, lng: coords.lng, accuracy: null });
      setGpsStatus('manual');
      setSelectedSubzoneCoords([coords.lat, coords.lng]);
      setIsSosModalOpen(true);
      const addrText = await resolveReverseAddress(coords.lat, coords.lng);
      if (addrText) setSosAddress(addrText);
      return;
    }

    if (relocatingEditDraft) {
      const draft = relocatingEditDraft;
      const detectedZone = detectNearestMacroZone(coords.lat, coords.lng);
      setRelocatingEditDraft(null);
      setEditingPlace(draft.item);
      setEditTitle(draft.title);
      setEditTag(draft.tag);
      setEditAddress(draft.address);
      setEditHours(draft.hours);
      setEditPhone(draft.phone);
      setEditDesc(draft.desc);
      setEditImage(draft.image);
      setEditLat(coords.lat);
      setEditLng(coords.lng);
      setEditZone(detectedZone);
      setSelectedSubzoneCoords([coords.lat, coords.lng]);
      showToast(`📍 Nueva ubicación marcada (${detectedZone}). Guardá para aplicar.`);
      return;
    }

    setPickedCoords(coords);
    if (!canUseCadeteTools) {
      clearReportFormFields();
      setReportTab('ruta');
      setReportLayer('controles');
      setReportSubType('control');
    } else {
      resetReportModalState(null);
    }
    setIsReportModalOpen(true);
  };

  const handleStartDrawingRoute = () => {
    const seed =
      reportRoutePoints.length >= ROUTE_MIN_POINTS
        ? [...reportRoutePoints]
        : pickedCoords && typeof pickedCoords.lat === 'number' && typeof pickedCoords.lng === 'number'
          ? [[Number(pickedCoords.lat.toFixed(5)), Number(pickedCoords.lng.toFixed(5))]]
          : [];
    setDraftRoutePoints(seed);
    setIsReportModalOpen(false);
    setSheetHeightPx(SHEET_COLLAPSED_PX);
    setIsWeatherExpanded(false);
    setIsDrawingRoute(true);
  };

  const handleConfirmDrawingRoute = () => {
    const cleaned = sanitizeRoutePoints(draftRoutePoints);
    if (cleaned.length < ROUTE_MIN_POINTS) {
      showToast('Marcá al menos 2 puntos para trazar un tramo.');
      return;
    }
    const mid = getRouteMidpoint(cleaned) || cleaned[0];
    setReportRoutePoints(cleaned);
    setPickedCoords({ lat: mid[0], lng: mid[1] });
    setIsDrawingRoute(false);
    setDraftRoutePoints([]);
    setIsReportModalOpen(true);
    const distLabel = formatRouteDistance(estimateRouteLengthMeters(cleaned));
    showToast(`🛣️ Tramo marcado (${cleaned.length} puntos${distLabel ? `, ${distLabel}` : ''}).`);
  };

  const handlePickPlaceImage = async (e, currentUrl, onImageReady, setBusy) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!isSupabaseConfigured || !user?.id) {
      showToast('Iniciá sesión para subir fotos.');
      return;
    }
    setBusy(true);
    try {
      const uploadedUrl = await uploadPlacePhoto(file, user.id);
      if (currentUrl && currentUrl !== uploadedUrl && currentUrl !== editingPlace?.imageUrl) {
        deletePlacePhotoByUrl(currentUrl);
      }
      onImageReady(uploadedUrl);
    } catch (err) {
      showToast(toFriendlyErrorMessage(err, err?.message || 'No se pudo subir la imagen seleccionada.'));
    } finally {
      setBusy(false);
    }
  };

  const handleSelectReportImage = (e) =>
    handlePickPlaceImage(e, reportImage, setReportImage, setCompressingReportImage);

  const handleSelectEditImage = (e) =>
    handlePickPlaceImage(e, editImage, setEditImage, setCompressingEditImage);

  const appendNoteToPlace = async (item, rawText, optionalPhone = '', optionalImageUrl = '') => {
    if (!canUseCadeteTools || !user) return false;
    const text = String(rawText || '').trim().slice(0, PLACE_NOTE_MAX_LENGTH);
    if (!text) return false;

    const riderName = (
      profile?.full_name ||
      user.email?.split('@')[0] ||
      'Cadete Verificado'
    ).slice(0, 60);
    const authorLabel = `${riderName} (${profile?.vehicle || 'Moto'})`;
    const newCommentObj = {
      id: `c-${Date.now()}`,
      user_id: user.id,
      author: authorLabel,
      date: new Date().toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' }),
      text,
    };

    const canEditPlace = canUserEditPlace(item, { userId: user?.id, isAdmin, nowMs: clockMs });
    let nextComments = [...(item.comments || []), newCommentObj];
    const uniqueOtherAuthors = new Set(
      nextComments.filter((c) => c.user_id && c.user_id !== item.user_id).map((c) => c.user_id)
    );
    let nextReports = 1 + uniqueOtherAuthors.size;
    let nextVerified = Boolean(item.verified) || nextReports >= 3;
    const canAttachPhoto = item.layer === 'negocios' || item.layer === 'gomerias';
    let resolvedPhone =
      item.layer === 'clientes' ? '' : (item.phone || (canEditPlace ? optionalPhone : '') || '').trim();
    let resolvedImageUrl =
      item.layer === 'clientes' ? '' : item.imageUrl || (canEditPlace && canAttachPhoto ? optionalImageUrl : '') || '';

    if (item.isFromDb && isSupabaseConfigured && item.storageTable === 'map_places') {
      const { data: insertedNote, error: noteErr } = await supabase
        .from('map_place_notes')
        .insert({
          place_id: item.id,
          user_id: user.id,
          author_name: authorLabel.slice(0, 95),
          note: text,
        })
        .select('id, user_id, author_name, note, created_at')
        .single();
      if (noteErr) throw noteErr;

      const placePatch = {};
      if (canEditPlace && item.layer !== 'clientes' && optionalPhone.trim() && !item.phone) {
        placePatch.phone = optionalPhone.trim().slice(0, 32);
      }
      if (canEditPlace && canAttachPhoto && optionalImageUrl && !item.imageUrl) {
        placePatch.image_url = optionalImageUrl;
      }

      if (Object.keys(placePatch).length > 0) {
        const { data: patchedRows, error: patchErr } = await supabase
          .from('map_places')
          .update(placePatch)
          .eq('id', item.id)
          .select('id');
        if (patchErr || !patchedRows || patchedRows.length === 0) {
          resolvedPhone = item.phone || '';
          resolvedImageUrl = item.imageUrl || '';
        } else {
          if (placePatch.phone) resolvedPhone = placePatch.phone;
          if (placePatch.image_url) resolvedImageUrl = placePatch.image_url;
        }
      }

      const persistedNote = {
        id: insertedNote?.id || newCommentObj.id,
        user_id: insertedNote?.user_id || user.id,
        author: insertedNote?.author_name || authorLabel,
        date: insertedNote?.created_at
          ? new Date(insertedNote.created_at).toLocaleDateString('es-AR', {
              day: '2-digit',
              month: '2-digit',
            })
          : newCommentObj.date,
        text: insertedNote?.note || text,
      };
      nextComments = [...(item.comments || []), persistedNote];
      const persistedDistinct = new Set(
        nextComments.filter((c) => c.user_id && c.user_id !== item.user_id).map((c) => c.user_id)
      );
      nextReports = 1 + persistedDistinct.size;
      nextVerified = Boolean(item.verified) || nextReports >= 3;

      setDbItems((prev) =>
        prev.map((d) =>
          d.id === item.id
            ? {
                ...d,
                comments: nextComments,
                reportsCount: nextReports,
                confirmCount: nextReports,
                verified: nextVerified,
                ...(resolvedPhone ? { phone: resolvedPhone } : {}),
                ...(resolvedImageUrl ? { imageUrl: resolvedImageUrl } : {}),
              }
            : d
        )
      );
      return true;
    }

    saveLocalOverride(item.id, {
      comments: nextComments,
      reportsCount: nextReports,
      confirmCount: nextReports,
      verified: nextVerified,
      ...(resolvedPhone ? { phone: resolvedPhone } : {}),
      ...(resolvedImageUrl ? { imageUrl: resolvedImageUrl } : {}),
    });

    return true;
  };

  const mergeNoteIntoPlace = async (targetItem) => {
    if (!canWriteMap || !user) {
      navigate('/perfil');
      return;
    }
    if (!canUseCadeteTools) {
      showToast('Solo cadetes verificados (Nivel 2+) pueden sumar notas al historial.');
      return;
    }
    if (!reportDesc.trim()) {
      showToast('Escribí en "Detalle adicional" qué querés sumar al historial.');
      reportDetailInputRef.current?.focus();
      return;
    }
    setSavingAlert(true);
    try {
      const optionalImg =
        targetItem.layer === 'negocios' || targetItem.layer === 'gomerias' ? reportImage : '';
      const optionalPhone = targetItem.layer === 'clientes' ? '' : reportPhone;
      await appendNoteToPlace(targetItem, reportDesc, optionalPhone, optionalImg);
      setActiveLayer(targetItem.layer);
      if (typeof targetItem.lat === 'number' && typeof targetItem.lng === 'number') {
        setSelectedSubzoneCoords([targetItem.lat, targetItem.lng]);
      }
      setMergeTargetItem(null);
      setReportImage('');
      setReportTab(null);
      setReportLayer(null);
      setReportSubType(null);
      setPickedCoords(null);
      setIsReportModalOpen(false);
      showToast('💬 Experiencia sumada al historial existente (sin duplicar).');
    } catch (err) {
      logClientError({ scope: 'mapa.merge_place_note', error: err, route: '/', userId: user?.id });
      showToast(toFriendlyErrorMessage(err, 'No se pudo sumar tu nota al registro existente.'));
    } finally {
      setSavingAlert(false);
    }
  };

  const handlePublishAlert = async () => {
    if (!canWriteMap || !user) {
      navigate('/perfil');
      return;
    }
    if (!canUseCadeteTools && reportLayer !== 'controles') {
      showToast('Las cuentas Ciudadano solo pueden publicar Controles de Policía.');
      return;
    }
    if (
      !reportLayer ||
      (reportLayer === 'calles' && reportSubType !== 'obra' && reportSubType !== 'lluvia')
    ) {
      showToast('Elegí primero el tipo de punto que querés publicar.');
      return;
    }
    if (mergeTargetItem) {
      await mergeNoteIntoPlace(mergeTargetItem);
      return;
    }
    const cleanTitle = reportTitle.trim().slice(0, 150);
    if (cleanTitle.length < 3) {
      showToast('Ingresá una ubicación, nombre o dirección (mín. 3 caracteres).');
      return;
    }

    setSavingAlert(true);
    const authorName = (
      profile?.full_name ||
      user.email?.split('@')[0] ||
      (canUseCadeteTools ? 'Cadete Verificado' : 'Vecino Jujuy')
    ).slice(0, 70);
    const authorRoleLabel = canUseCadeteTools ? 'Delivery' : 'Vecino';
    const vehicle = canUseCadeteTools ? profile?.vehicle || 'Moto' : 'Ciudadano';
    const defaultCoords =
      selectedSubzoneCoords || JUJUY_ZONES_COORDS[selectedZone] || [-24.1858, -65.2995];
    const validRoutePoints =
      reportLayer === 'calles' ? sanitizeRoutePoints(reportRoutePoints) : [];
    const routeMid =
      validRoutePoints.length >= ROUTE_MIN_POINTS ? getRouteMidpoint(validRoutePoints) : null;
    const finalLat = routeMid ? routeMid[0] : pickedCoords?.lat ?? defaultCoords[0];
    const finalLng = routeMid ? routeMid[1] : pickedCoords?.lng ?? defaultCoords[1];
    const resolvedZone =
      pickedCoords || validRoutePoints.length >= ROUTE_MIN_POINTS
        ? detectNearestMacroZone(finalLat, finalLng)
        : selectedZone;

    const cleanDesc = reportDesc.trim().slice(0, 1000);
    const cleanAddress = reportAddress.trim().slice(0, 200);
    const cleanHours = reportHours.trim().slice(0, 80);
    const cleanPhone = reportPhone.trim().slice(0, 32);

    const isPermanentPlaceLayer =
      reportLayer === 'gomerias' || reportLayer === 'negocios' || reportLayer === 'clientes';

    try {
      if (isPermanentPlaceLayer) {
        if ((reportLayer === 'negocios' || reportLayer === 'clientes') && !canUseCadeteTools) {
          showToast('Solo cadetes verificados (Nivel 2+) pueden registrar negocios o clientes.');
          setSavingAlert(false);
          return;
        }

        const placeType =
          reportLayer === 'gomerias'
            ? 'gomeria'
            : reportLayer === 'negocios'
              ? 'negocio'
              : 'cliente';

        const resolvedTag =
          reportLayer === 'negocios'
            ? reportTag || BUSINESS_TAGS[0]
            : reportLayer === 'clientes'
              ? reportTag || CLIENT_TAGS[0]
              : null;

        const resolvedDescription =
          cleanDesc ||
          (reportLayer === 'negocios'
            ? 'Local / negocio registrado por delivery.'
            : reportLayer === 'clientes'
              ? resolvedTag
              : `Gomería / repuestera registrada por ${authorRoleLabel}: ${authorName}.`);

        const allowedPhoto =
          reportLayer === 'negocios' || reportLayer === 'gomerias' ? reportImage || null : null;

        if (isSupabaseConfigured) {
          const { error: placeErr } = await supabase.from('map_places').insert({
            user_id: user.id,
            author_name: `${authorName} (${vehicle})`.slice(0, 95),
            place_type: placeType,
            title: cleanTitle,
            description: resolvedDescription,
            tag: resolvedTag,
            phone: reportLayer === 'clientes' ? null : cleanPhone || null,
            hours: reportLayer === 'clientes' ? null : cleanHours || null,
            address: reportLayer === 'clientes' ? null : cleanAddress || null,
            image_url: allowedPhoto,
            zone: resolvedZone,
            lat: finalLat,
            lng: finalLng,
            reports_count: 1,
            verified: Boolean(isAdmin),
          });
          if (placeErr) throw placeErr;
          await fetchAlerts();
        } else {
          const localNew = {
            id: `local-${Date.now()}`,
            user_id: user.id,
            storageTable: 'map_places',
            placeType,
            layer: reportLayer,
            subType:
              reportLayer === 'gomerias'
                ? 'gomeria_estable'
                : reportLayer === 'negocios'
                  ? 'negocio_local'
                  : 'cliente_historial',
            type: reportLayer,
            mapPinType: reportLayer,
            badge:
              reportLayer === 'gomerias'
                ? `${cleanHours || 'Consultar horario'} • Agenda Estable`
                : reportLayer === 'negocios'
                  ? `${resolvedTag} • ${resolvedZone}`
                  : `📋 Historial Dirección • ${resolvedZone}`,
            time: 'Fijo',
            title: cleanTitle,
            desc: resolvedDescription,
            tag: resolvedTag || '',
            phone: reportLayer === 'clientes' ? '' : cleanPhone,
            hours: cleanHours || 'Consultar horario',
            address: cleanAddress,
            imageUrl: allowedPhoto || '',
            confirmCount: 1,
            reportsCount: 1,
            dismissVotes: 0,
            verified: Boolean(isAdmin),
            author: `${authorRoleLabel}: ${authorName}`,
            category: reportLayer === 'gomerias' ? 'gomeria' : 'cuponeros',
            zone: resolvedZone,
            lat: finalLat,
            lng: finalLng,
            expiresAt: null,
            isPermanent: true,
            comments: [],
            createdAtMs: Date.now(),
            isFromDb: false,
          };
          setDbItems((prev) => [localNew, ...prev]);
        }

        setActiveLayer(reportLayer);
        setPickedCoords(null);
        setReportImage('');
        setReportTab(null);
        setReportLayer(null);
        setReportSubType(null);
        setIsReportModalOpen(false);
        showToast('📍 Punto permanente publicado en el mapa.');
        return;
      }

      let category = 'gruas';
      let type = 'critical';
      let badge = '🚓 Control Policial • 2h 30m';
      let expiresAt = Date.now() + TTL_BY_SUBTYPE.control;
      let extraObj = { subType: 'control', expiresAt, dismissVotes: 0 };

      if (reportLayer === 'calles') {
        category = 'lluvia';
        type = 'weather';
        if (reportSubType === 'obra') {
          badge = '🚧 Calle Rota / Obra • 30 días';
          expiresAt = Date.now() + TTL_BY_SUBTYPE.obra;
          extraObj = {
            subType: 'obra',
            expiresAt,
            dismissVotes: 0,
            ...(validRoutePoints.length >= ROUTE_MIN_POINTS ? { routePoints: validRoutePoints } : {}),
          };
        } else {
          badge = '🌊 Badén / Lluvia • 5 horas';
          expiresAt = Date.now() + TTL_BY_SUBTYPE.lluvia;
          extraObj = {
            subType: 'lluvia',
            expiresAt,
            dismissVotes: 0,
            ...(validRoutePoints.length >= ROUTE_MIN_POINTS ? { routePoints: validRoutePoints } : {}),
          };
        }
      }

      const resolvedDescription =
        reportLayer === 'controles'
          ? cleanDesc
          : cleanDesc || `Reportado por ${authorRoleLabel}: ${authorName}.`;

      const newDbRow = {
        user_id: user.id,
        author_name: `${authorName} (${vehicle})`.slice(0, 95),
        vehicle,
        type,
        category,
        badge: badge.slice(0, 75),
        title: cleanTitle,
        description: resolvedDescription,
        zone: resolvedZone,
        lat: finalLat,
        lng: finalLng,
        confirm_count: 1,
        verified: canUseCadeteTools,
        extra: JSON.stringify(extraObj),
      };

      if (isSupabaseConfigured) {
        const { error } = await supabase.from('alerts').insert(newDbRow);
        if (error) throw error;
        await fetchAlerts();
      } else {
        const localNew = {
          id: `local-${Date.now()}`,
          user_id: user.id,
          layer: reportLayer,
          subType: extraObj.subType,
          type,
          mapPinType: reportLayer,
          badge,
          time: 'Ahora mismo',
          title: newDbRow.title,
          desc: newDbRow.description,
          confirmCount: 1,
          dismissVotes: 0,
          verified: canUseCadeteTools,
          author: `${authorRoleLabel}: ${authorName}`,
          category,
          zone: resolvedZone,
          lat: finalLat,
          lng: finalLng,
          expiresAt,
          isPermanent: false,
          createdAtMs: Date.now(),
          ...extraObj,
        };
        setDbItems((prev) => [localNew, ...prev]);
      }

      setActiveLayer(reportLayer);
      setPickedCoords(null);
      setReportImage('');
      setReportRoutePoints([]);
      setDraftRoutePoints([]);
      setReportTab(null);
      setReportLayer(null);
      setReportSubType(null);
      setIsReportModalOpen(false);
      showToast('📍 Alerta publicada en el mapa.');
    } catch (err) {
      logClientError({ scope: 'mapa.publish_alert', error: err, route: '/', userId: user?.id });
      showToast(toFriendlyErrorMessage(err, 'No se pudo publicar en el mapa.'));
    } finally {
      setSavingAlert(false);
    }
  };

  // Extender vigencia ("Sigue ahí")
  const handleConfirmStillThere = async (item) => {
    if (!canWriteMap) {
      if (window.confirm('Iniciá sesión para confirmar alertas en vivo. ¿Ir a Mi Perfil?')) {
        navigate('/perfil');
      }
      return;
    }
    if (item.layer !== 'controles' && !canUseCadeteTools) {
      showToast('Solo cadetes verificados pueden confirmar alertas en esta capa.');
      return;
    }
    if (confirmedItems[item.id] || busyItemId === item.id) return;

    const prevConfirmCount = item.confirmCount || 1;
    const prevExpiresAt = item.expiresAt;
    let nextCount = prevConfirmCount + 1;
    let nextExpiresAt = item.expiresAt;
    if (item.subType === 'control') {
      nextExpiresAt = Math.max(Date.now(), item.expiresAt || Date.now()) + 45 * 60 * 1000;
    } else if (item.subType === 'lluvia') {
      nextExpiresAt = Math.max(Date.now(), item.expiresAt || Date.now()) + 60 * 60 * 1000;
    }

    setBusyItemId(item.id);
    setConfirmedItems((prev) => ({ ...prev, [item.id]: true }));
    saveLocalOverride(item.id, {
      confirmCount: nextCount,
      expiresAt: nextExpiresAt,
    });

    try {
      if (item.isFromDb && isSupabaseConfigured) {
        const { data: freshRow, error: readErr } = await supabase
          .from('alerts')
          .select('confirm_count, extra')
          .eq('id', item.id)
          .maybeSingle();
        if (readErr) throw readErr;

        const freshExtra = parseExtraJson(freshRow?.extra);
        nextCount = (freshRow?.confirm_count ?? prevConfirmCount) + 1;
        const baseExp = freshExtra.expiresAt ?? nextExpiresAt;
        if (item.subType === 'control') {
          nextExpiresAt = Math.max(Date.now(), baseExp || Date.now()) + 45 * 60 * 1000;
        } else if (item.subType === 'lluvia') {
          nextExpiresAt = Math.max(Date.now(), baseExp || Date.now()) + 60 * 60 * 1000;
        }

        const updatedExtra = {
          ...freshExtra,
          subType: item.subType,
          expiresAt: nextExpiresAt,
          dismissVotes: freshExtra.dismissVotes ?? item.dismissVotes ?? 0,
        };
        const { error } = await supabase
          .from('alerts')
          .update({ confirm_count: nextCount, extra: JSON.stringify(updatedExtra) })
          .eq('id', item.id);
        if (error) throw error;
        saveLocalOverride(item.id, { confirmCount: nextCount, expiresAt: nextExpiresAt });
      }
    } catch (err) {
      setConfirmedItems((prev) => ({ ...prev, [item.id]: false }));
      saveLocalOverride(item.id, { confirmCount: prevConfirmCount, expiresAt: prevExpiresAt });
      logClientError({ scope: 'mapa.confirm_alert', error: err, route: '/', userId: user?.id });
      showToast(toFriendlyErrorMessage(err, 'No se pudo confirmar la alerta.'));
    } finally {
      setBusyItemId(null);
    }
  };

  // Votar "Ya se fue" o borrar si es autor/admin
  const handleDismissOrDelete = async (item) => {
    if (!canWriteMap) {
      navigate('/perfil');
      return;
    }
    if (item.layer !== 'controles' && !canUseCadeteTools) {
      showToast('Solo cadetes verificados pueden interactuar en esta capa.');
      return;
    }
    if (busyItemId === item.id) return;
    const isOwnerOrAdmin = user && (item.user_id === user.id || isAdmin);

    // Lugares permanentes: Admin siempre puede borrar; autor en primeros 15 min si no hay notas ajenas
    if (item.isPermanent) {
      if (!canUserDeletePlace(item, { userId: user?.id, isAdmin, nowMs: clockMs })) {
        showToast('No podés eliminar este lugar (venció la ventana de 15 min o ya tiene notas de otros cadetes).');
        return;
      }
      const entityLabel = getPlaceEntityLabel(item.layer);
      const confirmMsg = isAdmin
        ? `¿Eliminar "${item.title}" de la agenda permanente (solo Moderador)?`
        : `¿Eliminar tu ${entityLabel} "${item.title}"? (Disponible durante 15 min si nadie sumó notas)`;
      if (!window.confirm(confirmMsg)) {
        return;
      }
      setBusyItemId(item.id);
      try {
        if (item.isFromDb && isSupabaseConfigured) {
          const { data: deletedRows, error } = await supabase
            .from('map_places')
            .delete()
            .eq('id', item.id)
            .select('id');
          if (error) throw error;
          if (!deletedRows || deletedRows.length === 0) {
            showToast(
              'No se pudo eliminar: venció la ventana de 15 min, otro cadete sumó una nota o no tenés permisos.'
            );
            await fetchAlerts();
            return;
          }
          if (item.imageUrl) {
            deletePlacePhotoByUrl(item.imageUrl);
          }
          setDbItems((prev) => prev.filter((d) => d.id !== item.id));
        } else {
          saveLocalOverride(item.id, { deleted: true });
        }
        showToast('🗑️ Registro eliminado de la agenda.');
      } catch (err) {
        logClientError({ scope: 'mapa.delete_permanent', error: err, route: '/', userId: user?.id });
        showToast(toFriendlyErrorMessage(err, 'No se pudo eliminar el registro.'));
      } finally {
        setBusyItemId(null);
      }
      return;
    }

    if (isOwnerOrAdmin) {
      setBusyItemId(item.id);
      try {
        if (item.isFromDb && isSupabaseConfigured) {
          const { data: deletedRows, error } = await supabase
            .from('alerts')
            .delete()
            .eq('id', item.id)
            .select('id');
          if (error) throw error;
          if (!deletedRows || deletedRows.length === 0) {
            showToast('No se pudo eliminar la alerta.');
            await fetchAlerts();
            return;
          }
          setDbItems((prev) => prev.filter((d) => d.id !== item.id));
        } else {
          saveLocalOverride(item.id, { deleted: true });
        }
        showToast('🗑️ Alerta eliminada.');
      } catch (err) {
        logClientError({ scope: 'mapa.delete_alert', error: err, route: '/', userId: user?.id });
        showToast(toFriendlyErrorMessage(err, 'No se pudo eliminar la alerta.'));
      } finally {
        setBusyItemId(null);
      }
      return;
    }

    // Voto comunitario "Ya se fue" (con 2 votos en controles/lluvia o 3 en obra, desaparece)
    if (dismissedByMe[item.id]) return;
    const prevDismiss = item.dismissVotes || 0;
    const nextDismiss = prevDismiss + 1;
    setBusyItemId(item.id);
    setDismissedByMe((prev) => ({ ...prev, [item.id]: true }));
    saveLocalOverride(item.id, { dismissVotes: nextDismiss });

    try {
      if (item.isFromDb && isSupabaseConfigured) {
        const { data: freshRow, error: readErr } = await supabase
          .from('alerts')
          .select('extra')
          .eq('id', item.id)
          .maybeSingle();
        if (readErr) throw readErr;

        const freshExtra = parseExtraJson(freshRow?.extra);
        const syncedDismiss = (freshExtra.dismissVotes ?? prevDismiss) + 1;
        const updatedExtra = {
          ...freshExtra,
          subType: item.subType,
          expiresAt: freshExtra.expiresAt ?? item.expiresAt,
          dismissVotes: syncedDismiss,
        };
        const { error } = await supabase
          .from('alerts')
          .update({ extra: JSON.stringify(updatedExtra) })
          .eq('id', item.id);
        if (error) throw error;
        saveLocalOverride(item.id, { dismissVotes: syncedDismiss });
      }
    } catch (err) {
      setDismissedByMe((prev) => ({ ...prev, [item.id]: false }));
      saveLocalOverride(item.id, { dismissVotes: prevDismiss });
      logClientError({ scope: 'mapa.dismiss_alert', error: err, route: '/', userId: user?.id });
      showToast(toFriendlyErrorMessage(err, 'No se pudo registrar tu voto.'));
    } finally {
      setBusyItemId(null);
    }
  };

  // Agregar nueva experiencia / comentario estadístico en una dirección de Clientes o Negocios
  const handleAddClientComment = async (item) => {
    if (!canUseCadeteTools || !user || busyItemId === item.id) return;
    if (!newCommentText.trim()) return;

    setBusyItemId(item.id);
    try {
      const ok = await appendNoteToPlace(item, newCommentText);
      if (ok) {
        setNewCommentText('');
        setCommentingItemId(null);
        showToast('💬 Nota sumada al historial.');
      }
    } catch (err) {
      logClientError({ scope: 'mapa.client_comment', error: err, route: '/', userId: user?.id });
      showToast(toFriendlyErrorMessage(err, 'No se pudo guardar la nota.'));
    } finally {
      setBusyItemId(null);
    }
  };

  // Eliminar una nota individual del historial (autor de la nota o Admin, sobre map_place_notes)
  const handleDeletePlaceNote = async (item, note) => {
    if (!user || item.storageTable !== 'map_places' || busyItemId === item.id) return;
    if (note.user_id !== user.id && !isAdmin) return;
    if (!window.confirm('¿Eliminar esta nota del historial?')) return;

    setBusyItemId(item.id);
    try {
      if (isSupabaseConfigured) {
        const { data: deletedNotes, error } = await supabase
          .from('map_place_notes')
          .delete()
          .eq('id', note.id)
          .select('id');
        if (error) throw error;
        if (!deletedNotes || deletedNotes.length === 0) {
          showToast('No se pudo eliminar la nota porque ya no existe o faltan permisos.');
          await fetchAlerts();
          return;
        }
      }
      setDbItems((prev) =>
        prev.map((d) => {
          if (d.id !== item.id) return d;
          const nextComments = (d.comments || []).filter((c) => c.id !== note.id);
          const uniqueOthers = new Set(
            nextComments.filter((c) => c.user_id && c.user_id !== d.user_id).map((c) => c.user_id)
          );
          const nextCount = 1 + uniqueOthers.size;
          return {
            ...d,
            comments: nextComments,
            reportsCount: nextCount,
            confirmCount: nextCount,
          };
        })
      );
      showToast('🗑️ Nota eliminada del historial.');
    } catch (err) {
      logClientError({ scope: 'mapa.delete_place_note', error: err, route: '/', userId: user?.id });
      showToast(toFriendlyErrorMessage(err, 'No se pudo eliminar la nota.'));
    } finally {
      setBusyItemId(null);
    }
  };

  const openEditPlaceModal = (item) => {
    if (!canUserEditPlace(item, { userId: user?.id, isAdmin, nowMs: clockMs })) {
      showToast('Solo podés editar este lugar en los primeros 15 min si no tiene notas ajenas.');
      return;
    }
    setEditingPlace(item);
    setEditTitle(item.title || '');
    setEditTag(
      item.tag ||
        (item.layer === 'negocios'
          ? BUSINESS_TAGS[0]
          : item.layer === 'clientes'
            ? CLIENT_TAGS[0]
            : '')
    );
    setEditAddress(item.address || '');
    setEditHours(item.hours && item.hours !== 'Consultar horario' ? item.hours : '');
    setEditPhone(item.layer === 'clientes' ? '' : item.phone || '');
    setEditDesc(item.desc || '');
    setEditImage(item.layer === 'clientes' ? '' : item.imageUrl || '');
    setEditLat(item.lat ?? -24.1858);
    setEditLng(item.lng ?? -65.2995);
    setEditZone(item.zone || 'Centro y Barrios');
  };

  const handleStartRelocateEditPin = () => {
    if (!editingPlace) return;
    const draft = {
      item: editingPlace,
      title: editTitle,
      tag: editTag,
      address: editAddress,
      hours: editHours,
      phone: editPhone,
      desc: editDesc,
      image: editImage,
      lat: editLat,
      lng: editLng,
      zone: editZone,
    };
    setRelocatingEditDraft(draft);
    setEditingPlace(null);
    setSheetHeightPx(SHEET_COLLAPSED_PX);
    setIsWeatherExpanded(false);
    setIsPlacingPin(true);
  };

  const handleSavePlaceEdit = async () => {
    if (!editingPlace || !user) return;
    if (!canUserEditPlace(editingPlace, { userId: user.id, isAdmin, nowMs: clockMs })) {
      showToast(
        'Venció la ventana de 15 minutos o ya sumaron notas otros cadetes. Solo un administrador puede editarlo.'
      );
      setEditingPlace(null);
      return;
    }

    const entityLabel = getPlaceEntityLabel(editingPlace.layer);
    const cleanTitle = editTitle.trim().slice(0, 150);
    if (cleanTitle.length < 3) {
      showToast('Ingresá un nombre o referencia (mín. 3 caracteres).');
      return;
    }
    const cleanDesc = editDesc.trim().slice(0, 1000);
    const cleanPhone = editingPlace.layer === 'clientes' ? '' : editPhone.trim().slice(0, 32);
    const cleanAddress = editingPlace.layer === 'clientes' ? '' : editAddress.trim().slice(0, 200);
    const cleanHours = editingPlace.layer === 'clientes' ? '' : editHours.trim().slice(0, 80);
    const cleanTag =
      editingPlace.layer === 'negocios'
        ? editTag || BUSINESS_TAGS[0]
        : editingPlace.layer === 'clientes'
          ? editTag || CLIENT_TAGS[0]
          : null;
    const cleanImage =
      editingPlace.layer === 'negocios' || editingPlace.layer === 'gomerias' ? editImage : '';
    const finalLat = typeof editLat === 'number' ? editLat : editingPlace.lat;
    const finalLng = typeof editLng === 'number' ? editLng : editingPlace.lng;
    const finalZone = editZone || editingPlace.zone || 'Centro y Barrios';
    const previousImageUrl = editingPlace.imageUrl || '';

    setSavingEditPlace(true);
    try {
      if (
        editingPlace.isFromDb &&
        isSupabaseConfigured &&
        editingPlace.storageTable === 'map_places'
      ) {
        const { data: updatedRows, error } = await supabase
          .from('map_places')
          .update({
            title: cleanTitle,
            description: cleanDesc,
            tag: cleanTag,
            address: cleanAddress || null,
            hours: cleanHours || null,
            phone: cleanPhone || null,
            image_url: cleanImage || null,
            lat: finalLat,
            lng: finalLng,
            zone: finalZone,
          })
          .eq('id', editingPlace.id)
          .select('id');
        if (error) throw error;
        if (!updatedRows || updatedRows.length === 0) {
          showToast(
            'No se guardaron los cambios: venció la ventana de 15 min, otro cadete sumó una nota o faltan permisos.'
          );
          setEditingPlace(null);
          await fetchAlerts();
          return;
        }
        if (previousImageUrl && previousImageUrl !== cleanImage) {
          deletePlacePhotoByUrl(previousImageUrl);
        }
        await fetchAlerts();
      } else {
        saveLocalOverride(editingPlace.id, {
          title: cleanTitle,
          desc: cleanDesc,
          tag: cleanTag || '',
          address: cleanAddress,
          hours: cleanHours || 'Consultar horario',
          phone: cleanPhone,
          imageUrl: cleanImage,
          lat: finalLat,
          lng: finalLng,
          zone: finalZone,
        });
      }
      setEditingPlace(null);
      showToast(`✅ Datos del ${entityLabel} actualizados.`);
    } catch (err) {
      logClientError({ scope: 'mapa.edit_place', error: err, route: '/', userId: user?.id });
      showToast(toFriendlyErrorMessage(err, `No se pudo actualizar el ${entityLabel}.`));
    } finally {
      setSavingEditPlace(false);
    }
  };

  const openReportPlaceModal = (place, note = null) => {
    if (!user) {
      navigate('/perfil');
      return;
    }
    if (!canUseCadeteTools) {
      showToast('Solo cadetes verificados pueden reportar elementos del mapa.');
      return;
    }
    setReportingTarget({ place, note });
    setReportReason(PLACE_REPORT_REASONS[0].id);
    setReportDetails('');
  };

  const handleSubmitPlaceReport = async () => {
    if (!reportingTarget || !user || submittingPlaceReport) return;
    const { place, note } = reportingTarget;
    if (!place?.isFromDb || place.storageTable !== 'map_places') {
      showToast('Este punto de demostración no requiere reporte en servidor.');
      setReportingTarget(null);
      return;
    }

    setSubmittingPlaceReport(true);
    try {
      const { error } = await supabase.from('map_place_reports').insert({
        place_id: place.id,
        note_id: note?.id || null,
        reporter_id: user.id,
        reason: reportReason,
        details: reportDetails.trim().slice(0, 400),
      });
      if (error) {
        if (error.code === '23505') {
          showToast('Ya enviaste un reporte pendiente para este elemento.');
          setReportingTarget(null);
          return;
        }
        throw error;
      }
      setReportingTarget(null);
      showToast('🚩 Reporte enviado al Administrador para revisión.');
    } catch (err) {
      logClientError({ scope: 'mapa.report_place', error: err, route: '/', userId: user?.id });
      showToast(toFriendlyErrorMessage(err, 'No se pudo enviar el reporte.'));
    } finally {
      setSubmittingPlaceReport(false);
    }
  };

  // Captura la ubicación GPS real del delivery (alta precisión + reintento bajo techo + dirección por Nominatim)
  const requestRealGpsLocation = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsStatus('error');
      return Promise.resolve(null);
    }

    setGpsStatus('locating');

    const getPos = (options) =>
      new Promise((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, options);
      });

    return getPos({ enableHighAccuracy: true, maximumAge: 0, timeout: 6500 })
      .catch((err) => {
        // Si falla alta precisión bajo techo o tarda demasiado (code 2 o 3), reintenta por red/Wi-Fi
        if (err && (err.code === 2 || err.code === 3)) {
          return getPos({ enableHighAccuracy: false, maximumAge: 60000, timeout: 5000 });
        }
        throw err;
      })
      .then(async (pos) => {
        const nextCoords = {
          lat: Number(pos.coords.latitude.toFixed(5)),
          lng: Number(pos.coords.longitude.toFixed(5)),
          accuracy: Math.round(pos.coords.accuracy || 0),
        };
        setSosCoords(nextCoords);
        setGpsStatus('ready');
        setSelectedSubzoneCoords([nextCoords.lat, nextCoords.lng]);

        const addrText = await resolveReverseAddress(nextCoords.lat, nextCoords.lng, 2000);
        if (addrText) setSosAddress(addrText);
        return { coords: nextCoords, address: addrText };
      })
      .catch(() => {
        setGpsStatus('error');
        return null;
      });
  }, [resolveReverseAddress]);

  const handleOpenSosModal = useCallback(() => {
    if (!canUseCadeteTools) return;
    const savedWa = profile?.whatsapp || '';
    const hasSaved = hasRegisteredPhone(savedWa);
    setSosPhone(hasSaved ? formatArPhone(savedWa) : '');
    setSosCategory(null);
    setSelectedSosOption(null);
    setSosNote('');
    setLastSentSos(null);
    setIsPickingSosOnMap(false);
    setIsSosModalOpen(true);
    requestRealGpsLocation();
  }, [canUseCadeteTools, profile?.whatsapp, requestRealGpsLocation]);

  useEffect(() => {
    if (!canUseCadeteTools) return;
    if (location.state?.openSos) {
      handleOpenSosModal();
      navigate(location.pathname, { replace: true, state: {} });
    } else if (Array.isArray(location.state?.focusSosCoords)) {
      setActiveLayer('sos');
      setSelectedSubzoneCoords(location.state.focusSosCoords);
      navigate(location.pathname, { replace: true, state: {} });
    }
  }, [location.state, location.pathname, canUseCadeteTools, handleOpenSosModal, navigate]);

  useEffect(() => {
    const onGlobalSos = () => {
      handleOpenSosModal();
    };
    window.addEventListener('comuna-open-sos', onGlobalSos);
    return () => window.removeEventListener('comuna-open-sos', onGlobalSos);
  }, [handleOpenSosModal]);

  const handleStartManualSosPin = () => {
    setIsSosModalOpen(false);
    setIsPickingSosOnMap(true);
    setSheetHeightPx(SHEET_COLLAPSED_PX);
    setIsPlacingPin(true);
  };

  const handleEmitSos = async () => {
    if (!canUseCadeteTools || !user || !selectedSosOption) return;
    setSendingSos(true);

    // Si todavía no había terminado de capturar el GPS real, espera máx. 4s para no demorar la emergencia
    let resolvedCoords = sosCoords;
    let resolvedAddress = sosAddress;
    if (!resolvedCoords) {
      const gpsRes = await Promise.race([
        requestRealGpsLocation(),
        new Promise((resolve) => setTimeout(() => resolve(null), 4000)),
      ]);
      if (gpsRes?.coords) {
        resolvedCoords = gpsRes.coords;
        resolvedAddress = gpsRes.address || resolvedAddress;
      }
    }

    const riderName = profile?.full_name || user.email?.split('@')[0] || 'Cadete Jujuy';
    const vehicle = profile?.vehicle || 'Moto';
    const timeStr = new Date().toLocaleTimeString('es-AR', {
      hour: '2-digit',
      minute: '2-digit',
    });
    const fallbackCoords =
      selectedSubzoneCoords || JUJUY_ZONES_COORDS[selectedZone] || [-24.1858, -65.2995];
    const finalLat = resolvedCoords?.lat ?? fallbackCoords[0];
    const finalLng = resolvedCoords?.lng ?? fallbackCoords[1];
    const isRealGps = Boolean(resolvedCoords);
    const expiresAt = Date.now() + TTL_BY_SUBTYPE.sos;

    const candidatePhone = hasRegisteredPhone(sosPhone)
      ? formatArPhone(sosPhone)
      : hasRegisteredPhone(profile?.whatsapp)
        ? formatArPhone(profile.whatsapp)
        : '';
    const phoneToShare = candidatePhone;

    // Si completó/actualizó su teléfono en este SOS y no lo tenía registrado en Supabase, lo guarda en su perfil
    if (
      phoneToShare &&
      (!hasRegisteredPhone(profile?.whatsapp) || formatArPhone(profile?.whatsapp) !== phoneToShare)
    ) {
      updateProfile({ whatsapp: phoneToShare }).catch(() => { });
    }

    const extraObj = {
      subType: 'sos',
      urgency: selectedSosOption.urgency,
      phone: phoneToShare,
      eventTime: `${timeStr} hs`,
      address: resolvedAddress || '',
      isRealGps,
      accuracy: resolvedCoords?.accuracy || null,
      helpers: [],
      expiresAt,
    };

    const sosTitle = `${selectedSosOption.titlePrefix} • ${riderName} (${vehicle})`;
    const locationText = resolvedAddress
      ? `Calle: ${resolvedAddress}`
      : isRealGps
        ? `GPS real: ${finalLat}, ${finalLng}`
        : `Zona: ${selectedZone} (${selectedSubzone})`;

    const sosDescription = `${sosNote.trim() || selectedSosOption.label}. ${locationText} • Hora: ${timeStr} hs${phoneToShare ? ` • WhatsApp: ${phoneToShare}` : ''
      }`;

    const newSosRow = {
      user_id: user.id,
      author_name: `${riderName} (${vehicle})`,
      vehicle,
      type: 'sos',
      category: 'sos',
      badge:
        selectedSosOption.urgency === 'grave'
          ? '🚨 URGENCIA GRAVE • ACCIDENTE/SEGURIDAD'
          : `🚨 AUXILIO MECÁNICO • ${timeStr} hs`,
      title: sosTitle,
      description: sosDescription,
      zone: resolvedAddress || selectedZone,
      lat: finalLat,
      lng: finalLng,
      confirm_count: 1,
      verified: true,
      extra: JSON.stringify(extraObj),
    };

    try {
      let emittedSosPayload = {
        id: `local-sos-${Date.now()}`,
        ...newSosRow,
        created_at: new Date().toISOString(),
      };

      if (isSupabaseConfigured) {
        const { data: insertedRow, error } = await supabase
          .from('alerts')
          .insert(newSosRow)
          .select()
          .single();
        if (error) throw error;
        if (insertedRow) {
          emittedSosPayload = insertedRow;
        }
        await fetchAlerts();
      } else {
        setDbItems((prev) => [
          {
            id: emittedSosPayload.id,
            user_id: user.id,
            layer: 'sos',
            subType: 'sos',
            type: 'sos',
            mapPinType: 'sos',
            badge: newSosRow.badge,
            time: `${timeStr} hs`,
            title: sosTitle,
            desc: sosDescription,
            confirmCount: 1,
            verified: true,
            category: 'sos',
            zone: newSosRow.zone,
            lat: finalLat,
            lng: finalLng,
            ...extraObj,
          },
          ...prev,
        ]);
      }

      try {
        localStorage.setItem(LAST_LOCAL_SOS_KEY, JSON.stringify(emittedSosPayload));
      } catch {
        // Ignora error de storage
      }
      window.dispatchEvent(new CustomEvent('comuna-sos-emitted', { detail: emittedSosPayload }));

      setLastSentSos(null);
      setSosCategory(null);
      setSelectedSosOption(null);
      setSosNote('');
      setIsSosModalOpen(false);
      setActiveLayer('sos');
      setSelectedSubzoneCoords([finalLat, finalLng]);
      showToast('🚨 Alerta SOS enviada a los compañeros.');
    } catch (err) {
      logClientError({ scope: 'mapa.emit_sos', error: err, route: '/', userId: user?.id });
      showToast(toFriendlyErrorMessage(err, 'No se pudo emitir la alerta SOS. Reintentá ahora.'));
    } finally {
      setSendingSos(false);
    }
  };

  // Compañero toca "🤝 Voy en camino" en un SOS activo
  const handleOfferSosHelp = async (sosItem) => {
    if (!canUseCadeteTools || !user || busyItemId === sosItem.id) return;
    const helperName = profile?.full_name || user.email?.split('@')[0] || 'Compañero';
    const currentHelpers = Array.isArray(sosItem.helpers) ? sosItem.helpers : [];
    if (currentHelpers.includes(helperName)) return;

    setBusyItemId(sosItem.id);
    let nextHelpers = [...currentHelpers, helperName];
    let nextConfirm = (sosItem.confirmCount || 1) + 1;
    saveLocalOverride(sosItem.id, { helpers: nextHelpers, confirmCount: nextConfirm });

    try {
      if (sosItem.isFromDb && isSupabaseConfigured) {
        const { data: freshRow, error: readErr } = await supabase
          .from('alerts')
          .select('confirm_count, extra')
          .eq('id', sosItem.id)
          .maybeSingle();
        if (readErr) throw readErr;

        const freshParsed = freshRow ? parseSosAlertRow({ ...sosItem, ...freshRow }) : sosItem;
        const freshHelpers = Array.isArray(freshParsed?.helpers)
          ? freshParsed.helpers
          : currentHelpers;
        nextHelpers = freshHelpers.includes(helperName)
          ? freshHelpers
          : [...freshHelpers, helperName];
        nextConfirm = (freshRow?.confirm_count ?? sosItem.confirmCount ?? 1) + 1;

        const updatedExtra = buildUpdatedSosExtra(freshParsed || sosItem, {
          helpers: nextHelpers,
        });
        const { error } = await supabase
          .from('alerts')
          .update({
            confirm_count: nextConfirm,
            extra: JSON.stringify(updatedExtra),
          })
          .eq('id', sosItem.id);
        if (error) throw error;
        saveLocalOverride(sosItem.id, { helpers: nextHelpers, confirmCount: nextConfirm });
      }
      showToast('🤝 Avisado al compañero que vas en camino.');
    } catch (err) {
      saveLocalOverride(sosItem.id, {
        helpers: currentHelpers,
        confirmCount: sosItem.confirmCount || 1,
      });
      logClientError({ scope: 'mapa.sos_help', error: err, route: '/', userId: user?.id });
      showToast(toFriendlyErrorMessage(err, 'No se pudo registrar tu ayuda.'));
    } finally {
      setBusyItemId(null);
    }
  };

  const handleCloseSosResolved = async (sosItem) => {
    if (!user || busyItemId === sosItem.id) return;
    if (sosItem.user_id !== user.id && !isAdmin) return;
    setBusyItemId(sosItem.id);
    try {
      if (sosItem.isFromDb && isSupabaseConfigured) {
        const { error } = await supabase.from('alerts').delete().eq('id', sosItem.id);
        if (error) throw error;
        setDbItems((prev) => prev.filter((d) => d.id !== sosItem.id));
      } else {
        saveLocalOverride(sosItem.id, { deleted: true });
      }
      window.dispatchEvent(new CustomEvent('comuna-sos-resolved', { detail: { id: sosItem.id } }));
      showToast('✅ Alerta SOS cerrada.');
    } catch (err) {
      logClientError({ scope: 'mapa.close_sos', error: err, route: '/', userId: user?.id });
      showToast(toFriendlyErrorMessage(err, 'No se pudo cerrar la alerta SOS.'));
    } finally {
      setBusyItemId(null);
    }
  };

  const buildWhatsappSosUrl = (sos) => {
    const mapsLink = `https://maps.google.com/?q=${sos.lat},${sos.lng}`;
    const msg =
      `🚨 *SOS CADETE JUJUY* (${sos.time})\n` +
      `👤 *${sos.title}*\n` +
      `⚠️ *Motivo:* ${sos.label}${sos.note ? ` — ${sos.note}` : ''}\n` +
      `📍 *Zona:* ${sos.zone}\n` +
      (sos.phone ? `📱 *WhatsApp:* ${sos.phone}\n` : '') +
      `🗺️ *Ubicación exacta:* ${mapsLink}`;
    return `https://wa.me/?text=${encodeURIComponent(msg)}`;
  };

  const handleFocusOnMap = (item) => {
    const validRoute =
      item.layer === 'calles' ? sanitizeRoutePoints(item.routePoints) : [];
    if (validRoute.length >= ROUTE_MIN_POINTS) {
      setSelectedRouteBounds({ points: validRoute, ts: Date.now() });
      setSheetHeightPx(SHEET_COLLAPSED_PX);
      return;
    }
    if (typeof item.lat === 'number' && typeof item.lng === 'number') {
      setSelectedSubzoneCoords([item.lat, item.lng]);
      setSheetHeightPx(SHEET_COLLAPSED_PX);
    }
  };

  const isSheetCollapsed = sheetHeightPx <= SHEET_COLLAPSED_PX + 24;
  const isMapInteractiveMode = isPlacingPin || isDrawingRoute;

  // Botones de capa separados según rol
  const layerButtons = [
    { id: 'controles', label: 'Controles', icon: 'local_police', count: controlesItems.length },
    { id: 'calles', label: 'Calles', icon: 'warning', count: callesItems.length },
    { id: 'gomerias', label: 'Gomerías', icon: 'tire_repair', count: gomeriasItems.length },
    ...(canUseCadeteTools
      ? [
        { id: 'negocios', label: 'Negocios', icon: 'storefront', count: negociosItems.length },
        { id: 'clientes', label: 'Clientes', icon: 'fact_check', count: clientesItems.length },
        { id: 'sos', label: 'SOS', icon: 'emergency', count: sosItems.length },
      ]
      : []),
  ];

  const layerDescriptions = {
    controles: 'Controles móviles expiran solos a las 2h 30m (o con 2 votos "Ya se fue")',
    calles: canUseCadeteTools
      ? 'Badenes por lluvia duran 5h • Calles rotas/obras duran 30 días'
      : 'Calles rotas, obras y badenes en vivo • Solo lectura para cuentas Ciudadano',
    gomerias: canUseCadeteTools
      ? 'Agenda estable de gomerías y talleres • Editable 15 min si no tiene notas'
      : 'Agenda de gomerías y talleres de Jujuy • Solo lectura para cuentas Ciudadano',
    negocios: 'Locales y comercios registrados por deliverys: demoras, acceso y teléfono',
    clientes: 'Historial colaborativo de direcciones (sin teléfonos personales)',
    sos: 'Emergencias y auxilios mecánicos en vivo de deliverys verificados',
  };

  return (
    <div
      ref={containerRef}
      className="relative w-full h-[calc(100vh-9rem)] h-[calc(100dvh-8rem-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px))] overflow-hidden bg-surface select-none"
    >
      {/* 1. MAPA INTERACTIVO AL FONDO (Solo muestra los pines de la capa elegida) */}
      <div className="absolute inset-0 z-10">
        <JujuyMap
          selectedZone={selectedZone}
          selectedSubzoneCoords={selectedSubzoneCoords}
          selectedRouteBounds={selectedRouteBounds}
          userGpsCoords={sosCoords}
          alerts={activeLayerItems}
          isPlacingPin={isPlacingPin}
          placingInitialCoords={
            relocatingEditDraft &&
            typeof relocatingEditDraft.lat === 'number' &&
            typeof relocatingEditDraft.lng === 'number'
              ? [relocatingEditDraft.lat, relocatingEditDraft.lng]
              : null
          }
          placingBottomOffset={Math.min(sheetHeightPx + 14, 230)}
          onPinPlaced={handlePinPlaced}
          onCancelPlacing={handleCancelPlacing}
          onSelectPin={(item) => {
            if (
              !isMapInteractiveMode &&
              (item.layer === 'negocios' || item.layer === 'clientes' || item.layer === 'gomerias')
            ) {
              setSelectedMapPin(item);
            } else {
              setSelectedMapPin(null);
            }
          }}
          isDrawingRoute={isDrawingRoute}
          drawingRoutePoints={draftRoutePoints}
          drawingRouteSubType={reportSubType || 'obra'}
          onDrawingRouteChange={setDraftRoutePoints}
          onConfirmDrawingRoute={handleConfirmDrawingRoute}
          onCancelDrawingRoute={handleCancelDrawingRoute}
        />
      </div>

      {/* 2. HUD SUPERIOR FLOTANTE: Zonas, Clima SMN y Alerta SOS Viva (si existe para Deliverys) */}
      <div className="absolute top-2.5 left-3 right-3 z-20 flex flex-col gap-2 pointer-events-none">
        {/* Banner Rojo Automático si hay algún SOS activo (Exclusivo Deliverys Nivel 2+) */}
        {canUseCadeteTools && sosItems.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setActiveLayer('sos');
              setSheetHeightPx(getHalfSheetHeight());
            }}
            className="pointer-events-auto w-full bg-error text-on-error px-3 py-2 rounded-2xl shadow-xl border border-white/25 flex items-center justify-between gap-2 animate-pulse active:scale-98"
          >
            <div className="flex items-center gap-2 min-w-0 text-left">
              <span className="material-symbols-outlined text-xl flex-shrink-0">emergency</span>
              <div className="min-w-0">
                <span className="font-label-sm text-[10px] font-extrabold uppercase block">
                  🚨 {sosItems.length} SOS Activo en Jujuy • Tocá para ayudar
                </span>
                <span className="font-label-md text-label-md font-extrabold truncate block">
                  {sosItems[0].title}
                </span>
              </div>
            </div>
            <span className="px-2 py-1 rounded-full bg-white/20 font-label-sm text-[10px] font-extrabold flex-shrink-0">
              Ver ({sosItems[0].helpers?.length || 0} yendo)
            </span>
          </button>
        )}

        {!isMapInteractiveMode && (
          <>
            {/* Selector Compacto de 3 Zonas */}
            <div className="pointer-events-auto relative overflow-hidden rounded-2xl bg-primary-container/95 backdrop-blur-md text-on-primary-container p-2.5 shadow-lg border border-white/15">
          <div className="relative z-10 flex flex-col space-y-1.5">
            <div className="flex items-center justify-between px-0.5">
              <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-white/20">
                <span className="w-1.5 h-1.5 rounded-full bg-tertiary-fixed animate-ping"></span>
                <span className="font-label-sm text-[10px] text-on-primary-container tracking-wider uppercase font-extrabold">
                  Radar Jujuy • 3 Zonas
                </span>
              </div>
              <div className="flex items-center gap-1 text-on-primary-container/90">
                <span className="material-symbols-outlined text-xs">layers</span>
                <span className="font-label-sm text-[10px] font-bold uppercase">
                  Capa: {activeLayer}
                </span>
              </div>
            </div>

            <div className="h-8 flex items-center">
              <div className="grid grid-cols-3 gap-1.5 w-full">
                {macroZonesList.map((zone) => {
                  const isSelected = selectedZone === zone.id;
                  return (
                    <button
                      key={zone.id}
                      type="button"
                      onClick={() => handleSelectMacroZone(zone.id)}
                      className={`h-8 px-2 rounded-xl font-label-sm text-label-sm transition-all flex items-center justify-center gap-1 text-center active:scale-95 ${isSelected
                          ? 'bg-surface-container-lowest text-primary shadow-sm font-extrabold'
                          : 'bg-white/15 text-on-primary-container hover:bg-white/25 font-bold'
                        }`}
                    >
                      {isSelected && (
                        <span
                          className="material-symbols-outlined text-xs"
                          style={{ fontVariationSettings: "'FILL' 1" }}
                        >
                          my_location
                        </span>
                      )}
                      <span className="truncate">{zone.shortLabel}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* Cápsula Flotante de Clima en Vivo */}
        <div className="pointer-events-auto bg-surface-container-lowest/95 backdrop-blur-md rounded-2xl px-3 py-2 shadow-lg flex flex-col gap-2 border border-surface-container">
          <div
            role="button"
            tabIndex={0}
            onClick={() => setIsWeatherExpanded((prev) => !prev)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setIsWeatherExpanded((prev) => !prev);
              }
            }}
            className="flex items-center justify-between gap-2 cursor-pointer"
          >
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-secondary-container text-on-secondary-container flex items-center justify-center flex-shrink-0">
                <span
                  className="material-symbols-outlined text-lg text-primary"
                  style={{ fontVariationSettings: "'FILL' 1" }}
                >
                  {weather.icon}
                </span>
              </div>
              <div className="flex flex-col min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="font-label-md text-label-md text-on-surface font-extrabold truncate">
                    {weather.desc} • {weather.temp}°C
                  </span>
                  <span className="px-1.5 py-0.2 rounded-full bg-surface-container-high text-on-surface font-label-sm text-[9px] font-extrabold flex-shrink-0">
                    {weather.source}
                  </span>
                </div>
                <p className="font-body-sm text-[11px] text-secondary truncate">
                  Viento {weather.wind} km/h • 🌧️ {weather.rainProb}% • {selectedSubzone}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1 flex-shrink-0">
              <span className="font-label-sm text-label-sm text-on-surface font-extrabold">12h</span>
              <span className="material-symbols-outlined text-secondary text-base">
                {isWeatherExpanded ? 'expand_less' : 'expand_more'}
              </span>
            </div>
          </div>

          {isWeatherExpanded && (
            <div className="pt-1.5 border-t border-surface-container space-y-1.5 animate-in fade-in duration-150">
              <div className="flex items-center justify-between text-secondary">
                <span className="font-label-sm text-[10px] uppercase tracking-wider font-extrabold text-primary">
                  Próximas 12 Horas ({selectedSubzone})
                </span>
                <span className="font-label-sm text-[10px] text-secondary">
                  Deslizá ↔ • Tocá arriba para cerrar
                </span>
              </div>

              <div
                ref={hourlyScrollRef}
                onScroll={resetWeatherIdleTimer}
                onTouchStart={resetWeatherIdleTimer}
                onTouchMove={resetWeatherIdleTimer}
                onTouchEnd={resetWeatherIdleTimer}
                onMouseDown={(e) => {
                  resetWeatherIdleTimer();
                  const el = hourlyScrollRef.current;
                  if (!el) return;
                  dragScrollState.current = {
                    isDown: true,
                    startX: e.pageX - el.offsetLeft,
                    scrollLeft: el.scrollLeft,
                  };
                }}
                onMouseLeave={() => {
                  dragScrollState.current.isDown = false;
                }}
                onMouseUp={() => {
                  resetWeatherIdleTimer();
                  dragScrollState.current.isDown = false;
                }}
                onMouseMove={(e) => {
                  resetWeatherIdleTimer();
                  if (!dragScrollState.current.isDown || !hourlyScrollRef.current) return;
                  e.preventDefault();
                  const x = e.pageX - hourlyScrollRef.current.offsetLeft;
                  const walk = (x - dragScrollState.current.startX) * 1.4;
                  hourlyScrollRef.current.scrollLeft = dragScrollState.current.scrollLeft - walk;
                }}
                className="flex items-stretch gap-1.5 overflow-x-auto no-scrollbar pb-1 touch-pan-x cursor-grab active:cursor-grabbing"
              >
                {weather.hourly.map((h, idx) => (
                  <div
                    key={`${h.hour}-${idx}`}
                    className={`flex-shrink-0 min-w-[76px] rounded-lg p-1.5 flex flex-col items-center gap-0.5 text-center border ${idx === 0
                        ? 'bg-primary-fixed/35 border-primary/30'
                        : 'bg-surface-container-low border-surface-container'
                      }`}
                  >
                    <span className="font-label-sm text-[10px] font-extrabold text-on-surface">
                      {h.hour}
                    </span>
                    <span
                      className="material-symbols-outlined text-base text-primary"
                      style={{ fontVariationSettings: "'FILL' 1" }}
                    >
                      {h.icon}
                    </span>
                    <span className="font-label-md text-label-md font-extrabold text-on-surface">
                      {h.temp}°C
                    </span>
                    <span className="font-label-sm text-[9px] text-primary font-bold">
                      🌧️ {h.rainProb}% ({h.precipMm}mm)
                    </span>
                    <span className="font-label-sm text-[9px] text-secondary font-medium">
                      💨 {h.wind} km/h
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
            </div>
          </>
        )}
      </div>

      {/* ATAJO RÁPIDO AL TOCAR UN PIN PERMANENTE */}
      {selectedMapPin && !isMapInteractiveMode && !isReportModalOpen && sheetHeightPx <= 240 && (
        <div
          style={{ bottom: `${Math.min(sheetHeightPx + 66, 284)}px` }}
          className="absolute left-3 right-3 z-20 flex justify-center pointer-events-none"
        >
          <div className="pointer-events-auto w-full max-w-md rounded-2xl bg-surface-container-lowest/95 backdrop-blur-md border border-outline-variant/60 shadow-xl px-3 py-2 flex items-center justify-between gap-2">
            {selectedMapPin.imageUrl && selectedMapPin.layer !== 'clientes' && (
              <img
                src={selectedMapPin.imageUrl}
                alt={selectedMapPin.title}
                className="w-9 h-9 rounded-lg object-cover border border-outline-variant/50 shrink-0"
              />
            )}
            <div className="min-w-0 flex-1">
              <span className="font-label-sm text-[10px] font-extrabold uppercase text-[#005A7D] block">
                {selectedMapPin.layer === 'gomerias'
                  ? '🔧 Gomería / Taller'
                  : selectedMapPin.layer === 'negocios'
                    ? '🏪 Local / Negocio'
                    : '📋 Historial Cliente'}
                {canUseCadeteTools ? ` • ${(selectedMapPin.comments || []).length} notas` : ''}
              </span>
              <p className="font-label-md text-label-md text-on-surface font-bold truncate">
                {selectedMapPin.title}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                const target = selectedMapPin;
                setActiveLayer(target.layer);
                setSheetHeightPx(getHalfSheetHeight());
                if (canUseCadeteTools) {
                  setCommentingItemId(target.id);
                  setNewCommentText('');
                }
                setSelectedMapPin(null);
                setTimeout(() => {
                  document.getElementById(`map-card-${target.id}`)?.scrollIntoView({
                    behavior: 'smooth',
                    block: 'center',
                  });
                }, 140);
              }}
              className="px-3 py-1.5 rounded-full bg-[#005A7D] text-white font-label-sm text-[11px] font-extrabold whitespace-nowrap active:scale-95 transition-transform"
            >
              {canUseCadeteTools ? 'Ver historial / Sumar nota' : 'Ver detalle'}
            </button>
            <button
              type="button"
              onClick={() => setSelectedMapPin(null)}
              aria-label="Cerrar atajo de pin"
              className="w-7 h-7 rounded-full bg-surface-container text-secondary flex items-center justify-center shrink-0"
            >
              <span className="material-symbols-outlined text-sm">close</span>
            </button>
          </div>
        </div>
      )}

      {/* 3. BOTONES FLOTANTES SOBRE EL MAPA: Refresh | Agregar Alerta (ocultos al ubicar pin o trazar tramo) */}
      {!isMapInteractiveMode && (
        <div
          style={{ bottom: `${Math.min(sheetHeightPx + 12, 230)}px` }}
          className="absolute left-3 right-3 z-20 flex items-center justify-between gap-2 pointer-events-none transition-[bottom] duration-150"
        >
          <button
            onClick={fetchAlerts}
            className="pointer-events-auto w-11 h-11 rounded-full bg-surface-container-lowest/95 text-on-surface flex items-center justify-center shadow-lg border border-surface-container active:scale-90 transition-transform flex-shrink-0"
            title="Actualizar Radar"
            type="button"
          >
            <span className="material-symbols-outlined text-xl">refresh</span>
          </button>

          <div className="flex items-center gap-2 pointer-events-none">
            {/* Agregar Alerta (Pin Arrastrable) */}
            <button
              id="btn-quick-report"
              onClick={handleStartAddAlert}
              className="pointer-events-auto h-11 rounded-full px-4 flex items-center justify-center gap-1.5 shadow-lg active:scale-95 transition-all bg-inverse-surface/95 text-inverse-on-surface font-bold"
              type="button"
            >
              <span className="material-symbols-outlined text-lg text-primary-fixed">
                {!canWriteMap ? 'lock' : !canUseCadeteTools ? 'local_police' : 'add_location_alt'}
              </span>
              <span className="font-label-md text-label-md">
                {!canWriteMap
                  ? 'Ingresar para Reportar'
                  : !canUseCadeteTools
                    ? 'Reportar Control'
                    : 'Agregar Alerta'}
              </span>
            </button>
          </div>
        </div>
      )}

      {/* 4. BARRA / CAJÓN INFERIOR DESLIZABLE POR CAPAS SEPARADAS */}
      <section
        aria-disabled={isMapInteractiveMode}
        style={{ height: `${sheetHeightPx}px` }}
        className={`absolute left-0 right-0 bottom-0 z-30 bg-surface-container-lowest rounded-t-3xl shadow-[0_-8px_30px_rgba(21,28,39,0.18)] border-t border-surface-container flex flex-col overflow-hidden ${isDraggingSheet ? '' : 'transition-[height] duration-200 ease-out'} ${isMapInteractiveMode ? 'opacity-60 pointer-events-none select-none' : ''}`}
      >
        {/* Cabecera Arrastrable */}
        <div
          onTouchStart={(e) => {
            if (e.touches?.[0]) handleSheetPointerStart(e.touches[0].clientY);
          }}
          onTouchMove={(e) => {
            if (e.touches?.[0]) handleSheetPointerMove(e.touches[0].clientY);
          }}
          onTouchEnd={handleSheetPointerEnd}
          onMouseDown={(e) => handleSheetPointerStart(e.clientY)}
          className={`pt-2 pb-1.5 px-4 touch-none flex-shrink-0 bg-surface-container-lowest ${
            isMapInteractiveMode ? 'cursor-default' : 'cursor-grab active:cursor-grabbing'
          }`}
        >
          <div className="w-11 h-1.5 rounded-full bg-secondary/30 mx-auto mb-1.5" />
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <span className="material-symbols-outlined text-primary text-lg">layers</span>
              <h2 className="font-label-lg text-label-lg text-on-surface font-extrabold">
                Capas del Mapa
              </h2>
            </div>
            <button
              type="button"
              disabled={isMapInteractiveMode}
              onClick={(e) => {
                e.stopPropagation();
                if (isMapInteractiveMode) return;
                setSheetHeightPx(isSheetCollapsed ? getHalfSheetHeight() : SHEET_COLLAPSED_PX);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-surface-container text-secondary font-label-sm text-[11px] font-bold active:scale-95 disabled:opacity-70"
            >
              <span>
                {isMapInteractiveMode
                  ? '🔒 Bloqueada'
                  : isSheetCollapsed
                    ? 'Subir barra ↑'
                    : 'Bajar barra ↓'}
              </span>
            </button>
          </div>
        </div>

        {/* Selector de Capas Independientes (Muestra pines y lista SOLO de la capa seleccionada) */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar px-4 pb-2.5 flex-shrink-0 border-b border-surface-container/70">
          {layerButtons.map((btn) => {
            const isActive = activeLayer === btn.id;
            const isSosBtn = btn.id === 'sos' && btn.count > 0;
            return (
              <button
                key={btn.id}
                type="button"
                disabled={isMapInteractiveMode}
                onClick={() => {
                  if (isMapInteractiveMode) return;
                  setActiveLayer(btn.id);
                }}
                className={`px-3 py-1.5 rounded-full font-label-sm text-label-sm shadow-xs flex-shrink-0 flex items-center gap-1.5 transition-all disabled:opacity-70 ${isActive
                    ? btn.id === 'gomerias'
                      ? 'bg-tertiary text-on-tertiary font-extrabold'
                      : btn.id === 'negocios'
                        ? 'bg-[#005A7D] text-white font-extrabold'
                        : btn.id === 'clientes'
                          ? 'bg-indigo-600 text-white font-extrabold'
                          : btn.id === 'sos'
                            ? 'bg-error text-on-error font-extrabold'
                            : 'bg-primary text-on-primary font-extrabold'
                    : isSosBtn
                      ? 'bg-error-container text-on-error-container font-extrabold animate-pulse'
                      : 'bg-surface-container-low text-on-surface font-bold hover:bg-surface-container'
                  }`}
              >
                <span className="material-symbols-outlined text-sm">{btn.icon}</span>
                <span>
                  {btn.label} ({btn.count})
                </span>
              </button>
            );
          })}
        </div>

        {/* Descripción breve de la capa activa + Lista de tarjetas */}
        <div className="flex-1 overflow-y-auto px-4 py-2.5 space-y-2.5 bg-surface">
          <div className="px-2.5 py-1.5 rounded-lg bg-surface-container-low text-secondary font-body-sm text-[11px] font-semibold flex items-center gap-1.5">
            <span className="material-symbols-outlined text-sm text-primary">info</span>
            <span>{layerDescriptions[activeLayer]}</span>
          </div>

          {activeLayerItems.length === 0 && (
            <div className="p-6 rounded-xl bg-surface-container-lowest border border-surface-container text-center space-y-1">
              <span className="material-symbols-outlined text-3xl text-secondary">
                {activeLayer === 'sos' ? 'verified_user' : 'map'}
              </span>
              <p className="font-label-md text-label-md text-on-surface font-bold">
                {activeLayer === 'sos'
                  ? 'Sin alertas SOS activas en este momento'
                  : 'No hay reportes activos en esta capa'}
              </p>
              <p className="font-body-sm text-body-sm text-secondary">
                {activeLayer === 'sos'
                  ? 'Si un compañero necesita ayuda mecánica o médica aparecerá aquí con su GPS.'
                  : 'Usá "Agregar Alerta" para ubicar un punto en el mapa.'}
              </p>
            </div>
          )}

          {activeLayerItems.map((item) => {
            const isConfirmed = confirmedItems[item.id];
            const isDismissed = dismissedByMe[item.id];
            const isOwnerOrAdmin = user && (item.user_id === user.id || isAdmin);
            const borderColor =
              item.layer === 'gomerias'
                ? 'bg-tertiary'
                : item.layer === 'negocios'
                  ? 'bg-[#005A7D]'
                  : item.layer === 'clientes'
                    ? 'bg-indigo-600'
                    : item.layer === 'calles'
                      ? 'bg-sky-600'
                      : item.layer === 'sos'
                        ? 'bg-error'
                        : 'bg-primary-container';

            return (
              <article
                id={`map-card-${item.id}`}
                key={item.id}
                className="relative bg-surface-container-lowest rounded-xl p-3.5 shadow-sm flex flex-col space-y-2 overflow-hidden border border-surface-container/60"
              >
                <div className={`absolute left-0 top-0 bottom-0 w-1.5 ${borderColor}`} />

                {/* Cabecera de la tarjeta */}
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span
                    className={`px-2 py-0.5 rounded-full font-label-sm text-[10px] uppercase font-extrabold flex items-center gap-1 ${item.layer === 'gomerias'
                        ? 'bg-tertiary-container text-on-tertiary-container'
                        : item.layer === 'negocios'
                          ? 'bg-[#E0F2FE] text-[#00344B]'
                          : item.layer === 'clientes'
                            ? 'bg-indigo-100 text-indigo-800'
                            : item.layer === 'calles'
                              ? 'bg-sky-100 text-sky-900'
                              : 'bg-error-container text-on-error-container'
                      }`}
                  >
                    {item.layer === 'clientes' ? item.tag : item.badge}
                  </span>

                  <div className="flex items-center gap-2">
                    {(() => {
                      const hasRoute =
                        item.layer === 'calles' &&
                        sanitizeRoutePoints(item.routePoints).length >= ROUTE_MIN_POINTS;
                      return (
                        <button
                          type="button"
                          onClick={() => handleFocusOnMap(item)}
                          className="text-primary font-label-sm text-label-sm font-bold flex items-center gap-0.5 hover:underline"
                        >
                          <span className="material-symbols-outlined text-sm">
                            {hasRoute ? 'route' : 'pin_drop'}
                          </span>
                          {hasRoute ? 'Ver tramo' : 'Ver pin'}
                        </button>
                      );
                    })()}

                    {/* Vigencia automática visible */}
                    {!item.isPermanent && item.expiresAt && (
                      <span className="font-label-sm text-[10px] text-secondary font-bold bg-surface-container px-1.5 py-0.5 rounded">
                        ⏳ {formatRemainingTime(item.expiresAt)}
                      </span>
                    )}

                    {/* Edición, borrado y reporte de lugares permanentes */}
                    {(() => {
                      const canEditCurrentPlace =
                        canUseCadeteTools &&
                        item.isPermanent &&
                        (item.storageTable === 'map_places' || !item.isFromDb) &&
                        canUserEditPlace(item, { userId: user?.id, isAdmin, nowMs: clockMs });
                      const canDeleteCurrentPlace =
                        canUseCadeteTools &&
                        item.isPermanent &&
                        canUserDeletePlace(item, { userId: user?.id, isAdmin, nowMs: clockMs }) &&
                        (!item.isFromDb || item.storageTable === 'map_places' || isAdmin);
                      const canReportPlace =
                        canUseCadeteTools &&
                        item.isPermanent &&
                        item.isFromDb &&
                        item.storageTable === 'map_places' &&
                        user;
                      const editMinsLeft =
                        !isAdmin && canEditCurrentPlace
                          ? getPlaceEditRemainingMinutes(item, clockMs)
                          : 0;
                      const entityLabel = getPlaceEntityLabel(item.layer);

                      return (
                        <>
                          {item.isPermanent && (
                            <span
                              className={`px-1.5 py-0.5 rounded-full font-label-sm text-[10px] font-bold inline-flex items-center gap-0.5 ${
                                item.verified
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : 'bg-amber-50 text-amber-800 border border-amber-200'
                              }`}
                            >
                              <span className="material-symbols-outlined text-[12px]">
                                {item.verified ? 'verified' : 'schedule'}
                              </span>
                              <span>{item.verified ? 'Verificado' : 'Sin verificar'}</span>
                            </span>
                          )}
                          {canEditCurrentPlace && (
                            <button
                              type="button"
                              onClick={() => openEditPlaceModal(item)}
                              className="px-2 py-0.5 rounded-full bg-[#E0F2FE] text-[#005A7D] font-label-sm text-[10px] font-bold flex items-center gap-0.5 hover:bg-sky-200/70"
                              title={
                                isAdmin
                                  ? `Editar ${entityLabel} (Moderador)`
                                  : `Editar ${entityLabel} (${editMinsLeft} min restantes si nadie sumó notas)`
                              }
                            >
                              <span className="material-symbols-outlined text-[13px]">edit</span>
                              <span>{isAdmin ? 'Editar' : `Editar · ${editMinsLeft}m`}</span>
                            </button>
                          )}
                          {canDeleteCurrentPlace && (
                            <button
                              type="button"
                              onClick={() => handleDismissOrDelete(item)}
                              className="text-error flex items-center"
                              title={
                                isAdmin
                                  ? 'Eliminar registro (Solo Admin)'
                                  : `Eliminar ${entityLabel} (${getPlaceEditRemainingMinutes(item, clockMs)} min restantes)`
                              }
                            >
                              <span className="material-symbols-outlined text-base">delete</span>
                            </button>
                          )}
                          {canReportPlace && (
                            <button
                              type="button"
                              onClick={() => openReportPlaceModal(item, null)}
                              className="text-secondary hover:text-error flex items-center"
                              title="Reportar error o cierre al Administrador"
                              aria-label="Reportar lugar"
                            >
                              <span className="material-symbols-outlined text-base">flag</span>
                            </button>
                          )}
                        </>
                      );
                    })()}
                  </div>
                </div>

                {/* Cuerpo según tipo de capa */}
                <div>
                  <h3 className="font-label-lg text-label-lg text-on-surface font-extrabold">
                    {item.title}
                  </h3>
                  {item.desc && (
                    <p className="font-body-sm text-body-sm text-secondary mt-0.5">{item.desc}</p>
                  )}
                  {item.layer === 'calles' &&
                    (() => {
                      const validRoute = sanitizeRoutePoints(item.routePoints);
                      if (validRoute.length < ROUTE_MIN_POINTS) return null;
                      const distLabel = formatRouteDistance(estimateRouteLengthMeters(validRoute));
                      return (
                        <div className="mt-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-orange-50 text-orange-800 border border-orange-200 font-label-sm text-[10px] font-extrabold">
                          <span>
                            🚧 Tramo marcado • {validRoute.length} puntos
                            {distLabel ? ` (${distLabel})` : ''}
                          </span>
                        </div>
                      );
                    })()}
                </div>

                {/* VISTA ESPECIAL CAPA 3: GOMERÍAS ESTABLES */}
                {item.layer === 'gomerias' && (
                  <div className="space-y-2 pt-1">
                    {item.imageUrl && (
                      <button
                        type="button"
                        onClick={() =>
                          setZoomedPlacePhoto({ url: item.imageUrl, title: item.title })
                        }
                        className="block w-full overflow-hidden rounded-xl border border-surface-container active:scale-[0.99] transition-transform"
                        title="Ampliar foto de la gomería"
                      >
                        <img
                          src={item.imageUrl}
                          alt={item.title}
                          className="h-28 w-full object-cover"
                        />
                      </button>
                    )}
                    <div className="text-[11px] font-body-sm text-on-surface flex flex-col gap-0.5 bg-surface-container-low p-2 rounded-lg">
                      <span>📍 {item.address || item.zone}</span>
                      <span className="font-bold text-tertiary">🕒 {item.hours || 'Consultar horario'}</span>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {item.phone ? (
                        <a
                          href={`tel:+${item.phone.replace(/\D/g, '')}`}
                          className="h-9 rounded-full bg-tertiary text-on-tertiary font-label-sm text-label-sm font-extrabold flex items-center justify-center gap-1 active:scale-95"
                        >
                          <span className="material-symbols-outlined text-sm">call</span>
                          Llamar
                        </a>
                      ) : (
                        <span className="h-9 rounded-full bg-surface-container text-secondary font-label-sm text-label-sm flex items-center justify-center">
                          Sin teléfono
                        </span>
                      )}
                      <a
                        href={`https://maps.google.com/?q=${item.lat},${item.lng}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="h-9 rounded-full bg-surface-container text-on-surface font-label-sm text-label-sm font-extrabold flex items-center justify-center gap-1 active:scale-95"
                      >
                        <span className="material-symbols-outlined text-sm text-primary">
                          navigation
                        </span>
                        Google Maps
                      </a>
                    </div>
                    {canUseCadeteTools && (
                      <div className="flex items-center justify-between text-[11px] px-2.5 py-1.5 rounded-lg font-bold bg-emerald-50 text-emerald-900">
                        <span>🔧 {(item.comments || []).length} notas</span>
                        <span>{item.reportsCount || 1} cadetes</span>
                      </div>
                    )}
                  </div>
                )}

                {/* VISTA ESPECIAL CAPA NEGOCIOS Y CAPA CLIENTES (SOLO DELIVERYS N2+) */}
                {(item.layer === 'negocios' || item.layer === 'clientes') && (
                  <div className="space-y-2 pt-1">
                    {item.layer === 'negocios' && item.imageUrl && (
                      <button
                        type="button"
                        onClick={() =>
                          setZoomedPlacePhoto({ url: item.imageUrl, title: item.title })
                        }
                        className="block w-full overflow-hidden rounded-xl border border-surface-container active:scale-[0.99] transition-transform"
                        title="Ampliar foto del local"
                      >
                        <img
                          src={item.imageUrl}
                          alt={item.title}
                          className="h-28 w-full object-cover"
                        />
                      </button>
                    )}

                    {item.layer === 'negocios' && (item.address || (item.hours && item.hours !== 'Consultar horario')) && (
                      <div className="text-[11px] font-body-sm text-on-surface flex flex-col gap-0.5 bg-surface-container-low p-2 rounded-lg">
                        {item.address && <span>📍 {item.address}</span>}
                        {item.hours && item.hours !== 'Consultar horario' && (
                          <span className="font-bold text-[#005A7D]">🕒 {item.hours}</span>
                        )}
                      </div>
                    )}

                    {item.layer === 'negocios' && (
                      <div className={`grid ${item.phone ? 'grid-cols-2' : 'grid-cols-1'} gap-2`}>
                        {item.phone && (
                          <a
                            href={`tel:+${item.phone.replace(/\D/g, '')}`}
                            className="h-9 rounded-full bg-[#005A7D] text-white font-label-sm text-label-sm font-extrabold flex items-center justify-center gap-1 active:scale-95"
                          >
                            <span className="material-symbols-outlined text-sm">call</span>
                            Llamar
                          </a>
                        )}
                        <a
                          href={`https://maps.google.com/?q=${item.lat},${item.lng}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="h-9 rounded-full bg-surface-container text-on-surface font-label-sm text-label-sm font-extrabold flex items-center justify-center gap-1 active:scale-95"
                        >
                          <span className="material-symbols-outlined text-sm text-[#005A7D]">
                            navigation
                          </span>
                          Google Maps
                        </a>
                      </div>
                    )}

                    <div
                      className={`flex items-center justify-between text-[11px] px-2.5 py-1.5 rounded-lg font-bold ${
                        item.layer === 'negocios'
                          ? 'bg-[#E0F2FE] text-[#00344B]'
                          : 'bg-indigo-50 text-indigo-900'
                      }`}
                    >
                      {item.layer === 'negocios' ? (
                        <>
                          <span>🏪 {(item.comments || []).length} notas</span>
                          <span>{item.reportsCount || 1} cadetes</span>
                        </>
                      ) : (
                        <>
                          <span>📊 {item.reportsCount || 1} reportes</span>
                          <span>{(item.comments || []).length} notas</span>
                        </>
                      )}
                    </div>
                  </div>
                )}

                {/* Hilo de notas comunitarias para Gomerías, Negocios y Clientes (Nivel 2+) */}
                {item.isPermanent && canUseCadeteTools && (
                  <div className="space-y-2">
                    {(item.comments || []).length > 0 && (
                      <div className="space-y-1.5 bg-surface-container-low p-2.5 rounded-xl border border-surface-container">
                        {(item.comments || []).map((c) => {
                          const canDeleteNote =
                            item.storageTable === 'map_places' &&
                            user &&
                            (c.user_id === user.id || isAdmin);
                          const canReportNote =
                            item.storageTable === 'map_places' &&
                            item.isFromDb &&
                            user &&
                            c.user_id !== user.id;
                          return (
                            <div
                              key={c.id}
                              className="text-[11px] leading-snug flex items-start justify-between gap-2"
                            >
                              <div className="min-w-0 flex-1">
                                <span className="font-extrabold text-on-surface">{c.author}</span>{' '}
                                <span className="text-secondary text-[10px]">({c.date}):</span>{' '}
                                <span className="text-on-surface">{c.text}</span>
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                {canReportNote && (
                                  <button
                                    type="button"
                                    disabled={busyItemId === item.id}
                                    onClick={() => openReportPlaceModal(item, c)}
                                    title="Reportar esta nota"
                                    aria-label="Reportar esta nota"
                                    className="text-secondary hover:text-error flex items-center disabled:opacity-40"
                                  >
                                    <span className="material-symbols-outlined text-[13px]">flag</span>
                                  </button>
                                )}
                                {canDeleteNote && (
                                  <button
                                    type="button"
                                    disabled={busyItemId === item.id}
                                    onClick={() => handleDeletePlaceNote(item, c)}
                                    title="Eliminar esta nota"
                                    aria-label="Eliminar esta nota"
                                    className="text-secondary hover:text-error flex items-center disabled:opacity-40"
                                  >
                                    <span className="material-symbols-outlined text-[14px]">delete</span>
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {commentingItemId === item.id ? (
                      <div className="flex gap-1.5 pt-1">
                        <input
                          type="text"
                          maxLength={PLACE_NOTE_MAX_LENGTH}
                          value={newCommentText}
                          onChange={(e) => setNewCommentText(e.target.value)}
                          placeholder={
                            item.layer === 'gomerias'
                              ? 'Ej: Cobra $4000 el parche, abierto domingo...'
                              : item.layer === 'negocios'
                                ? 'Ej: Demora 15 min, entrada de motos por lateral...'
                                : 'Ej: Portón gris, responde rápido por chat de la app...'
                          }
                          className={`flex-1 h-9 px-3 rounded-lg bg-surface-container-low font-body-sm text-body-sm text-on-surface focus:outline-none border ${
                            item.layer === 'gomerias'
                              ? 'border-tertiary/50'
                              : item.layer === 'negocios'
                                ? 'border-[#005A7D]/40'
                                : 'border-indigo-300'
                          }`}
                        />
                        <button
                          type="button"
                          disabled={busyItemId === item.id}
                          onClick={() => handleAddClientComment(item)}
                          className={`px-3 h-9 rounded-lg text-white font-label-sm text-label-sm font-bold active:scale-95 disabled:opacity-50 ${
                            item.layer === 'gomerias'
                              ? 'bg-tertiary'
                              : item.layer === 'negocios'
                                ? 'bg-[#005A7D]'
                                : 'bg-indigo-600'
                          }`}
                        >
                          Guardar
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setCommentingItemId(item.id);
                          setNewCommentText('');
                        }}
                        className={`w-full h-9 rounded-full font-label-sm text-label-sm font-extrabold flex items-center justify-center gap-1 active:scale-95 ${
                          item.layer === 'gomerias'
                            ? 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                            : item.layer === 'negocios'
                              ? 'bg-[#E0F2FE] text-[#005A7D] hover:bg-sky-200/70'
                              : 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100'
                        }`}
                      >
                        <span className="material-symbols-outlined text-sm">add_comment</span>
                        {item.layer === 'gomerias'
                          ? '+ Sumar nota sobre esta gomería'
                          : item.layer === 'negocios'
                            ? '+ Sumar nota sobre este local'
                            : '+ Sumar experiencia a esta dirección'}
                      </button>
                    )}
                  </div>
                )}

                {/* VISTA ESPECIAL CAPA 5: SOS AUXILIO EN VIVO (SOLO DELIVERYS N2+) */}
                {item.layer === 'sos' && (
                  <div className="space-y-2 pt-1">
                    {item.helpers?.length > 0 && (
                      <div className="px-2.5 py-1.5 rounded-lg bg-tertiary-container/25 text-tertiary font-label-sm text-label-sm font-extrabold flex items-center gap-1.5">
                        <span className="material-symbols-outlined text-base">two_wheeler</span>
                        <span>En camino a ayudar: {item.helpers.join(', ')}</span>
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        disabled={busyItemId === item.id}
                        onClick={() => handleOfferSosHelp(item)}
                        className="h-9 rounded-full bg-error text-on-error font-label-sm text-label-sm font-extrabold flex items-center justify-center gap-1 active:scale-95 disabled:opacity-60"
                      >
                        <span className="material-symbols-outlined text-sm">handshake</span>
                        Voy en camino ({item.helpers?.length || 0})
                      </button>
                      <a
                        href={`https://maps.google.com/?q=${item.lat},${item.lng}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="h-9 rounded-full bg-surface-container text-on-surface font-label-sm text-label-sm font-extrabold flex items-center justify-center gap-1 active:scale-95"
                      >
                        <span className="material-symbols-outlined text-sm text-primary">
                          navigation
                        </span>
                        Ir con Maps
                      </a>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      {(() => {
                        const directWaUrl = item.phone ? buildSosDirectWhatsappUrl(item.phone, item) : '';
                        if (directWaUrl) {
                          return (
                            <a
                              href={directWaUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="min-w-[140px] flex-1 h-9 rounded-full px-3 bg-[#25D366] hover:bg-[#1ebe5d] text-white font-label-sm text-label-sm font-extrabold flex items-center justify-center gap-1.5 shadow-sm active:scale-95"
                            >
                              <span className="material-symbols-outlined text-sm">chat</span>
                              <span>WhatsApp ({item.phone})</span>
                            </a>
                          );
                        }
                        return (
                          <a
                            href={buildSosShareWhatsappUrl(item)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="min-w-[140px] flex-1 h-9 rounded-full px-3 bg-[#25D366] hover:bg-[#1ebe5d] text-white font-label-sm text-label-sm font-extrabold flex items-center justify-center gap-1.5 shadow-sm active:scale-95"
                          >
                            <span className="material-symbols-outlined text-sm">chat</span>
                            <span>Pasar por WhatsApp</span>
                          </a>
                        );
                      })()}
                      {isOwnerOrAdmin && (
                        <button
                          type="button"
                          onClick={() => handleCloseSosResolved(item)}
                          className="px-3 h-9 rounded-full bg-surface-container-highest text-on-surface font-label-sm text-label-sm font-bold flex items-center gap-1"
                        >
                          <span className="material-symbols-outlined text-sm text-tertiary">
                            check_circle
                          </span>
                          Ya me ayudaron
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* BOTONES COMUNES PARA CAPAS TEMPORALES (CONTROLES Y CALLES) */}
                {(item.layer === 'controles' || item.layer === 'calles') && (
                  <div className="flex items-center justify-between pt-1">
                    {item.layer === 'controles' || canUseCadeteTools ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busyItemId === item.id}
                          onClick={() => handleConfirmStillThere(item)}
                          className={`px-3 py-1 rounded-full font-label-sm text-label-sm font-bold flex items-center gap-1 active:scale-95 transition-all disabled:opacity-60 ${isConfirmed
                              ? 'bg-primary text-on-primary'
                              : 'bg-surface-container-low text-primary hover:bg-primary/10'
                            }`}
                        >
                          <span className="material-symbols-outlined text-sm">thumb_up</span>
                          <span>Sigue ahí ({item.confirmCount || 1})</span>
                        </button>

                        <button
                          type="button"
                          disabled={busyItemId === item.id}
                          onClick={() => handleDismissOrDelete(item)}
                          className={`px-2.5 py-1 rounded-full font-label-sm text-label-sm font-bold flex items-center gap-1 active:scale-95 disabled:opacity-60 ${isDismissed
                              ? 'bg-error-container text-on-error-container'
                              : 'bg-surface-container-low text-secondary hover:bg-surface-container'
                            }`}
                        >
                          <span className="material-symbols-outlined text-sm">
                            {isOwnerOrAdmin ? 'delete' : 'flag'}
                          </span>
                          <span>
                            {isOwnerOrAdmin
                              ? 'Borrar'
                              : `Ya se fue (${item.dismissVotes || 0}/${item.subType === 'obra' ? 3 : 2})`}
                          </span>
                        </button>
                      </div>
                    ) : (
                      <span className="font-body-sm text-[11px] text-secondary font-semibold">
                        Solo lectura • Verificá tu cuenta para aportar
                      </span>
                    )}

                    {item.verified ? (
                      <span className="font-label-sm text-[11px] text-tertiary flex items-center gap-0.5 font-bold">
                        <span className="material-symbols-outlined text-sm">verified</span> Delivery
                      </span>
                    ) : (
                      <span className="font-body-sm text-[11px] text-secondary">Vecino</span>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      </section>

      {/* MODAL 1: AGREGAR PUNTO AL MAPA (Adaptación Stitch Lab) */}
      {isReportModalOpen && (() => {
        const rutaOptions = [
          {
            key: 'controles',
            active: reportLayer === 'controles',
            icon: 'shield',
            title: 'Control de Policía',
            desc: 'Control vial, grúa o alcoholemia',
            onSelect: () => applyPresetByLayer('controles'),
          },
          {
            key: 'calles',
            active: reportLayer === 'calles',
            icon: 'construction',
            title: 'Calle Rota o Evento',
            desc: 'Obra, bache, badén o desperfecto',
            onSelect: () => applyPresetByLayer('calles'),
          },
          {
            key: 'gomerias',
            active: reportLayer === 'gomerias',
            icon: 'tire_repair',
            title: 'Repuestera o Gomería',
            desc: 'Repuestos de moto, gomería o taller',
            onSelect: () => applyPresetByLayer('gomerias'),
          },
        ];

        const trabajoOptions = [
          {
            key: 'negocios',
            active: reportLayer === 'negocios',
            icon: 'storefront',
            title: 'Registrar Negocio',
            badge: 'Local',
            desc: 'Comercio, demora o acceso para retiro',
            onSelect: () => applyPresetByLayer('negocios'),
          },
          {
            key: 'clientes',
            active: reportLayer === 'clientes',
            icon: 'history',
            title: 'Cliente Conflictivo',
            badge: 'Historial',
            desc: 'Dejar registro e historial de entregas',
            onSelect: () => applyPresetByLayer('clientes'),
          },
        ];

        const fieldCopy =
          reportLayer === 'negocios'
            ? {
                title: 'Nombre del Negocio / Local',
                detail: 'Detalle opcional (ej: demora en entrega, dónde estacionar moto...)',
              }
            : reportLayer === 'clientes'
              ? {
                  title: 'Dirección / Referencia del Cliente',
                  detail: 'Detalle del historial (ej: no responde timbre, demora en pago...)',
                }
              : reportLayer === 'gomerias'
                ? {
                    title: 'Gomería / Repuestera de Zona',
                    detail: 'Detalle opcional (ej: horario, arregla cámara, envíos...)',
                  }
                : reportLayer === 'calles'
                  ? reportSubType === 'lluvia'
                    ? {
                        title: `Badén / Anegamiento (${selectedSubzone})`,
                        detail: 'Detalle opcional (ej: agua acumulada, barro, desvío sugerido...)',
                      }
                    : {
                        title: `Calle Cortada / ${selectedSubzone}`,
                        detail: 'Detalle opcional (ej: bache profundo, obra, corte por evento...)',
                      }
                  : {
                      title: `Control Vial / ${selectedSubzone}`,
                      detail: 'Detalle opcional (ej: grúa, alcoholemia, piden papeles...)',
                    };

        const showRutaPanel = canUseCadeteTools ? reportTab === 'ruta' : true;
        const showTrabajoPanel = canUseCadeteTools && reportTab === 'trabajo';
        const isChoosingCalleSubType = reportLayer === 'calles' && !reportSubType;
        const isFormReady = Boolean(
          reportLayer &&
            (reportLayer !== 'calles' || reportSubType === 'obra' || reportSubType === 'lluvia')
        );
        const selectedReportSummary =
          reportLayer === 'controles'
            ? { icon: 'shield', label: 'Control de Policía', accentClass: 'bg-[#AC001E] text-white' }
            : reportLayer === 'calles'
              ? reportSubType === 'lluvia'
                ? { icon: 'water_drop', label: 'Lluvia / Badén (5 horas)', accentClass: 'bg-[#005A7D] text-white' }
                : { icon: 'construction', label: 'Calle Rota / Obra (30 días)', accentClass: 'bg-[#AC001E] text-white' }
              : reportLayer === 'gomerias'
                ? { icon: 'tire_repair', label: 'Repuestera o Gomería', accentClass: 'bg-[#AC001E] text-white' }
                : reportLayer === 'negocios'
                  ? { icon: 'storefront', label: 'Registrar Negocio', accentClass: 'bg-[#005A7D] text-white' }
                  : reportLayer === 'clientes'
                    ? { icon: 'history', label: 'Cliente Conflictivo', accentClass: 'bg-[#005A7D] text-white' }
                    : null;
        const isPermanentReportLayer =
          reportLayer === 'gomerias' || reportLayer === 'negocios' || reportLayer === 'clientes';
        const isPlaceWithHistory = reportLayer === 'negocios' || reportLayer === 'clientes';
        const queryLat = pickedCoords?.lat ?? selectedSubzoneCoords?.[0];
        const queryLng = pickedCoords?.lng ?? selectedSubzoneCoords?.[1];
        const duplicatePool =
          reportLayer === 'gomerias'
            ? gomeriasItems
            : reportLayer === 'negocios'
              ? negociosItems
              : clientesItems;
        const potentialDuplicates = isPermanentReportLayer
          ? findPotentialDuplicates(duplicatePool, {
              lat: queryLat,
              lng: queryLng,
              title: reportTitle,
              phone: reportLayer === 'clientes' ? '' : reportPhone,
              radiusMeters: 75,
            })
          : [];
        const canEditMergeTarget = mergeTargetItem
          ? canUserEditPlace(mergeTargetItem, { userId: user?.id, isAdmin, nowMs: clockMs }) &&
            (mergeTargetItem.storageTable === 'map_places' || !mergeTargetItem.isFromDb)
          : true;
        const showPhoneField =
          (reportLayer === 'gomerias' || reportLayer === 'negocios') &&
          (!mergeTargetItem || (canEditMergeTarget && !mergeTargetItem.phone));
        const showPhotoField =
          (reportLayer === 'negocios' || reportLayer === 'gomerias') &&
          (!mergeTargetItem || (canEditMergeTarget && !mergeTargetItem.imageUrl));

        return (
          <div className="fixed inset-0 z-[100] bg-black/55 backdrop-blur-[2px] flex items-center justify-center p-4">
            <section
              role="dialog"
              aria-modal="true"
              aria-labelledby="sheet-title"
              className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-[24px] bg-surface-container-lowest text-on-surface p-5 shadow-2xl border border-outline-variant/40 flex flex-col gap-3"
            >
              {/* Header */}
              <header className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  {Boolean(reportLayer && canUseCadeteTools) && (
                    <button
                      type="button"
                      onClick={handleReportModalStepBack}
                      aria-label="Volver al paso anterior"
                      className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-surface-container text-on-surface hover:bg-surface-container-high transition-colors shrink-0"
                    >
                      <span className="material-symbols-outlined text-xl" aria-hidden="true">
                        arrow_back
                      </span>
                    </button>
                  )}
                  <h1
                    id="sheet-title"
                    className="text-[20px] leading-[26px] tracking-[-0.25px] font-extrabold text-on-surface truncate"
                  >
                    {!canUseCadeteTools
                      ? 'Reportar Control de Policía'
                      : isChoosingCalleSubType
                        ? 'Calle Rota o Evento'
                        : 'Agregar Punto al Mapa'}
                  </h1>
                </div>
                <button
                  type="button"
                  onClick={closeReportModal}
                  aria-label="Cerrar panel"
                  className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-surface-container text-secondary hover:bg-surface-container-high transition-colors shrink-0"
                >
                  <span className="material-symbols-outlined text-xl" aria-hidden="true">
                    close
                  </span>
                </button>
              </header>

              {/* Paso 1: Elegir categoría / tipo de punto */}
              {!reportLayer && (
                <div className="flex flex-col gap-2.5">
                  {canUseCadeteTools && (
                    <div
                      role="tablist"
                      aria-label="Tipo de punto"
                      className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-surface-container"
                    >
                      <button
                        role="tab"
                        type="button"
                        aria-selected={reportTab === 'ruta'}
                        onClick={() => {
                          if (reportTab !== 'ruta') resetReportModalState('ruta');
                        }}
                        className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-2.5 px-2 font-label-md text-label-md transition-colors ${
                          reportTab === 'ruta'
                            ? 'bg-[#1E293B] text-white shadow-sm'
                            : 'bg-surface-container-lowest/70 text-secondary hover:text-on-surface'
                        }`}
                      >
                        <span className="material-symbols-outlined text-base shrink-0" aria-hidden="true">
                          two_wheeler
                        </span>
                        <span>En Ruta</span>
                      </button>
                      <button
                        role="tab"
                        type="button"
                        aria-selected={reportTab === 'trabajo'}
                        onClick={() => {
                          if (reportTab !== 'trabajo') resetReportModalState('trabajo');
                        }}
                        className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-2.5 px-2 font-label-md text-label-md transition-colors ${
                          reportTab === 'trabajo'
                            ? 'bg-[#1E293B] text-white shadow-sm'
                            : 'bg-surface-container-lowest/70 text-secondary hover:text-on-surface'
                        }`}
                      >
                        <span className="material-symbols-outlined text-base shrink-0" aria-hidden="true">
                          local_shipping
                        </span>
                        <span>Trabajo Delivery</span>
                      </button>
                    </div>
                  )}

                  {/* Panel 1: En Ruta */}
                  {showRutaPanel && (
                    <div role="tabpanel" className="flex flex-col gap-2">
                      {rutaOptions.map((opt) => (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={opt.onSelect}
                          className="w-full text-left flex items-center gap-3 rounded-2xl p-3 transition-colors bg-surface-container-lowest text-on-surface border border-outline-variant/60 hover:border-primary"
                        >
                          <span className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 bg-surface-container text-primary">
                            <span className="material-symbols-outlined text-xl" aria-hidden="true">
                              {opt.icon}
                            </span>
                          </span>
                          <div className="flex-1 min-w-0">
                            <span className="font-label-lg text-label-lg block text-on-surface">
                              {opt.title}
                            </span>
                            <p className="font-body-sm text-body-sm text-secondary">
                              {opt.desc}
                            </p>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Panel 2: Trabajo Delivery */}
                  {showTrabajoPanel && (
                    <div role="tabpanel" className="flex flex-col gap-2">
                      {trabajoOptions.map((opt) => (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={opt.onSelect}
                          className="w-full text-left flex items-center gap-3 rounded-2xl p-3 transition-colors bg-surface-container-lowest text-on-surface border border-outline-variant/60 hover:border-[#005A7D]"
                        >
                          <span className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 bg-[#E0F2FE] text-[#005A7D]">
                            <span className="material-symbols-outlined text-xl" aria-hidden="true">
                              {opt.icon}
                            </span>
                          </span>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-label-lg text-label-lg text-on-surface">
                                {opt.title}
                              </span>
                              <span className="font-label-sm text-[11px] font-semibold px-2 py-0.5 rounded-full shrink-0 bg-surface-container text-secondary">
                                {opt.badge}
                              </span>
                            </div>
                            <p className="font-body-sm text-body-sm text-secondary">
                              {opt.desc}
                            </p>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Sub-paso 1b: Si eligió Calle Rota o Evento, solo muestra Obra vs Lluvia */}
              {isChoosingCalleSubType && (
                <div className="flex flex-col gap-2">
                  <p className="font-body-sm text-body-sm text-secondary">
                    Elegí qué querés reportar en esta calle:
                  </p>
                  <button
                    type="button"
                    onClick={() => applyPresetByLayer('calles_obra')}
                    className="w-full text-left flex items-center gap-3 rounded-2xl p-3.5 transition-colors bg-surface-container-lowest text-on-surface border border-outline-variant/60 hover:border-primary"
                  >
                    <span className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 bg-red-50 text-[#AC001E]">
                      <span className="material-symbols-outlined text-xl" aria-hidden="true">
                        construction
                      </span>
                    </span>
                    <div className="flex-1 min-w-0">
                      <span className="font-label-lg text-label-lg block text-on-surface">
                        Obra / Bache / Corte
                      </span>
                      <p className="font-body-sm text-body-sm text-secondary">
                        Dura 30 días • Podés pintar el tramo en el mapa
                      </p>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => applyPresetByLayer('calles_lluvia')}
                    className="w-full text-left flex items-center gap-3 rounded-2xl p-3.5 transition-colors bg-surface-container-lowest text-on-surface border border-outline-variant/60 hover:border-[#005A7D]"
                  >
                    <span className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 bg-[#E0F2FE] text-[#005A7D]">
                      <span className="material-symbols-outlined text-xl" aria-hidden="true">
                        water_drop
                      </span>
                    </span>
                    <div className="flex-1 min-w-0">
                      <span className="font-label-lg text-label-lg block text-on-surface">
                        Lluvia / Badén
                      </span>
                      <p className="font-body-sm text-body-sm text-secondary">
                        Dura 5 horas • Agua acumulada, barro o anegamiento
                      </p>
                    </div>
                  </button>
                </div>
              )}

              {/* Paso 2: Cápsula compacta con la selección + Formulario limpio */}
              {isFormReady && (
                <>
                  {selectedReportSummary && (
                    <div
                      className={`rounded-2xl px-3.5 py-2.5 flex items-center justify-between gap-2 shadow-sm ${selectedReportSummary.accentClass}`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="material-symbols-outlined text-lg shrink-0" aria-hidden="true">
                          {selectedReportSummary.icon}
                        </span>
                        <span className="font-label-md text-label-md font-extrabold truncate">
                          {selectedReportSummary.label}
                        </span>
                      </div>
                      {canUseCadeteTools && (
                        <button
                          type="button"
                          onClick={handleBackToReportCategories}
                          className="px-2.5 py-1 rounded-full bg-white/20 hover:bg-white/30 text-white font-label-sm text-[11px] font-extrabold shrink-0 transition-colors"
                        >
                          Cambiar
                        </button>
                      )}
                    </div>
                  )}
                  {isPermanentReportLayer && mergeTargetItem && (
                    <div className="rounded-xl bg-[#E0F2FE] border border-[#005A7D]/30 p-3 flex flex-col gap-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <span className="font-label-sm text-[11px] font-extrabold text-[#00344B] uppercase block">
                            Modo historial activado
                          </span>
                          <p className="font-body-sm text-body-sm text-[#00344B] font-semibold leading-snug">
                            Sumando experiencia al historial de &quot;{mergeTargetItem.title}&quot; (sin
                            crear duplicado)
                          </p>
                        </div>
                      </div>
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => setMergeTargetItem(null)}
                          className="font-label-sm text-[11px] font-bold text-[#005A7D] underline"
                        >
                          Crear punto nuevo igual
                        </button>
                      </div>
                    </div>
                  )}

                  {isPermanentReportLayer && !mergeTargetItem && potentialDuplicates.length > 0 && (
                    <div className="rounded-xl bg-amber-50 border border-amber-300/80 p-3 flex flex-col gap-2">
                      <div className="font-label-sm text-[11px] font-extrabold text-amber-900">
                        ⚠️ Ya existe un registro parecido cerca (evitá duplicar)
                      </div>
                      <div className="flex flex-col gap-1.5">
                        {potentialDuplicates.map(({ item, distanceMeters, matchedBy }) => (
                          <div
                            key={item.id}
                            className="rounded-lg bg-white/90 border border-amber-200 px-2.5 py-2 flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0 flex-1">
                              <p className="font-label-md text-[12px] font-extrabold text-on-surface truncate">
                                {item.title}
                              </p>
                              <div className="flex items-center flex-wrap gap-1.5 text-[10px] font-bold text-amber-900/80">
                                {distanceMeters !== null && <span>a {distanceMeters} m</span>}
                                {matchedBy.includes('telefono') && <span>• mismo tel.</span>}
                                <span>• {(item.comments || []).length} notas</span>
                              </div>
                            </div>
                            {canUseCadeteTools && (
                              <button
                                type="button"
                                disabled={savingAlert}
                                onClick={() => {
                                  if (reportDesc.trim().length > 0) {
                                    mergeNoteIntoPlace(item);
                                  } else {
                                    setMergeTargetItem(item);
                                    setTimeout(() => {
                                      reportDetailInputRef.current?.focus();
                                    }, 40);
                                  }
                                }}
                                className="px-2.5 py-1.5 rounded-full bg-[#005A7D] text-white font-label-sm text-[11px] font-extrabold whitespace-nowrap active:scale-95 disabled:opacity-50"
                              >
                                {reportDesc.trim().length > 0 ? 'Sumar mi nota aquí' : 'Sumar nota aquí'}
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                      <p className="font-body-sm text-[11px] text-amber-900/80">
                        Si es otro lugar distinto, podés seguir y publicar uno nuevo.
                      </p>
                    </div>
                  )}

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!savingAlert && !compressingReportImage) handlePublishAlert();
                    }}
                    className="flex flex-col gap-2.5"
                  >
                    {!mergeTargetItem && (
                      <label className="flex flex-col gap-1">
                        <span className="font-label-md text-label-md text-on-surface">
                          {reportLayer === 'clientes'
                            ? 'Dirección, esquina o referencia *'
                            : 'Título o referencia *'}
                        </span>
                        <input
                          id="point-title-input"
                          type="text"
                          maxLength={150}
                          value={reportTitle}
                          onChange={(e) => setReportTitle(e.target.value)}
                          placeholder={fieldCopy.title}
                          className="w-full rounded-xl bg-surface-container border border-outline-variant/60 px-3.5 py-2.5 font-body-md text-body-md text-on-surface placeholder:text-secondary/70 focus:border-primary focus:ring-1 focus:ring-primary focus:outline-none"
                        />
                      </label>
                    )}

                    {!mergeTargetItem && (reportLayer === 'negocios' || reportLayer === 'clientes') && (
                      <div className="flex flex-col gap-1">
                        <span className="font-label-md text-label-md text-on-surface">
                          {reportLayer === 'negocios' ? 'Rubro del local' : 'Motivo del historial'}
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {(reportLayer === 'negocios' ? BUSINESS_TAGS : CLIENT_TAGS).map((tagOpt) => {
                            const selected = reportTag === tagOpt;
                            return (
                              <button
                                key={tagOpt}
                                type="button"
                                onClick={() => setReportTag(tagOpt)}
                                className={`px-2.5 py-1 rounded-full font-label-sm text-[11px] font-bold border transition-colors ${
                                  selected
                                    ? reportLayer === 'negocios'
                                      ? 'bg-[#005A7D] text-white border-[#005A7D]'
                                      : 'bg-indigo-600 text-white border-indigo-600'
                                    : 'bg-surface-container-low text-on-surface border-outline-variant/60'
                                }`}
                              >
                                {tagOpt}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {!mergeTargetItem && reportLayer === 'clientes' && (
                      <div className="rounded-xl bg-indigo-50 border border-indigo-200 px-3 py-2 font-body-sm text-[11px] font-semibold text-indigo-900">
                        🔒 Por privacidad, no publiques nombre completo ni teléfono personal; solo
                        dirección/esquina y modalidad.
                      </div>
                    )}

                    {!mergeTargetItem && (reportLayer === 'gomerias' || reportLayer === 'negocios') && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <label className="flex flex-col gap-1">
                          <span className="font-label-md text-label-md text-on-surface">
                            Dirección o esquina
                          </span>
                          <input
                            type="text"
                            maxLength={200}
                            value={reportAddress}
                            onChange={(e) => setReportAddress(e.target.value)}
                            placeholder="Ej: Av. Brown 1420"
                            className="w-full rounded-xl bg-surface-container border border-outline-variant/60 px-3 py-2 font-body-sm text-body-sm text-on-surface placeholder:text-secondary/70 focus:border-primary focus:ring-1 focus:ring-primary focus:outline-none"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="font-label-md text-label-md text-on-surface">
                            Horario de atención
                          </span>
                          <input
                            type="text"
                            maxLength={80}
                            value={reportHours}
                            onChange={(e) => setReportHours(e.target.value)}
                            placeholder={
                              reportLayer === 'gomerias'
                                ? 'Ej: Lun-Sáb 9 a 21 / 24h'
                                : 'Ej: 11 a 15 y 19 a 00'
                            }
                            className="w-full rounded-xl bg-surface-container border border-outline-variant/60 px-3 py-2 font-body-sm text-body-sm text-on-surface placeholder:text-secondary/70 focus:border-primary focus:ring-1 focus:ring-primary focus:outline-none"
                          />
                        </label>
                      </div>
                    )}

                    {showPhoneField && (
                      <label className="flex flex-col gap-1">
                        <span className="font-label-md text-label-md text-on-surface">
                          Número de teléfono (opcional)
                        </span>
                        <div className="relative flex items-center">
                          <span
                            aria-hidden="true"
                            className="absolute left-3 text-secondary flex items-center"
                          >
                            <span className="material-symbols-outlined text-lg">call</span>
                          </span>
                          <input
                            id="point-phone-input"
                            type="tel"
                            inputMode="tel"
                            maxLength={28}
                            value={reportPhone}
                            onChange={(e) => setReportPhone(e.target.value)}
                            placeholder="Ej: 388 412-3456"
                            className="w-full rounded-xl bg-surface-container border border-outline-variant/60 pl-9 pr-3.5 py-2.5 font-body-md text-body-md text-on-surface placeholder:text-secondary/70 focus:border-primary focus:ring-1 focus:ring-primary focus:outline-none tabular-nums"
                          />
                        </div>
                      </label>
                    )}

                    {showPhotoField && (
                      <PlacePhotoPicker
                        imageUrl={reportImage}
                        compressing={compressingReportImage}
                        onSelectFile={handleSelectReportImage}
                        onClear={() => {
                          if (reportImage) deletePlacePhotoByUrl(reportImage);
                          setReportImage('');
                        }}
                      />
                    )}

                    <label className="flex flex-col gap-1">
                      <span className="font-label-md text-label-md text-on-surface">
                        {mergeTargetItem ? 'Tu nota para el historial' : 'Detalle adicional'}
                      </span>
                      <textarea
                        ref={reportDetailInputRef}
                        id="point-detail-input"
                        rows={2}
                        maxLength={mergeTargetItem ? PLACE_NOTE_MAX_LENGTH : 1000}
                        value={reportDesc}
                        onChange={(e) => setReportDesc(e.target.value)}
                        placeholder={fieldCopy.detail}
                        className="w-full rounded-xl bg-surface-container border border-outline-variant/60 px-3.5 py-2.5 font-body-md text-body-md text-on-surface placeholder:text-secondary/70 focus:border-primary focus:ring-1 focus:ring-primary focus:outline-none resize-none"
                      />
                    </label>

                    {!mergeTargetItem &&
                      reportLayer === 'calles' &&
                      (reportSubType === 'obra' || reportSubType === 'lluvia') && (
                        <div className="rounded-xl border border-orange-300/70 bg-orange-50/75 p-2.5 flex flex-col gap-1.5">
                          <span className="font-label-sm text-[11px] font-extrabold text-orange-950 flex items-center gap-1">
                            <span className="material-symbols-outlined text-sm text-orange-600">
                              route
                            </span>
                            <span>Tramo en el mapa (opcional)</span>
                          </span>
                          {reportRoutePoints.length >= ROUTE_MIN_POINTS ? (
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <span className="font-body-sm text-[11px] font-bold text-orange-900">
                                Tramo pintado: {reportRoutePoints.length} puntos (
                                {formatRouteDistance(estimateRouteLengthMeters(reportRoutePoints))})
                              </span>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={handleStartDrawingRoute}
                                  className="px-2.5 py-1 rounded-full bg-orange-600 text-white font-label-sm text-[11px] font-bold active:scale-95"
                                >
                                  Editar tramo
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setReportRoutePoints([])}
                                  className="px-2.5 py-1 rounded-full bg-white text-secondary border border-outline-variant/60 font-label-sm text-[11px] font-bold hover:text-error"
                                >
                                  Quitar
                                </button>
                              </div>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={handleStartDrawingRoute}
                              className="w-full rounded-xl border border-dashed border-orange-500/70 bg-white/90 px-3 py-2 text-left hover:bg-orange-50 transition-colors active:scale-[0.99]"
                            >
                              <div className="flex items-center gap-1.5 font-label-md text-[12px] font-extrabold text-orange-900">
                                <span className="material-symbols-outlined text-base text-orange-600">
                                  route
                                </span>
                                <span>Pintar tramo de calle cortada (opcional)</span>
                              </div>
                              <p className="font-body-sm text-[10px] text-orange-800/85 mt-0.5">
                                Marcá de 2 a 6 esquinas en el mapa (tu pin ya es el punto 1)
                              </p>
                            </button>
                          )}
                        </div>
                      )}

                    <button
                      id="btn-confirm-report"
                      disabled={savingAlert || compressingReportImage}
                      type="submit"
                      className="mt-1 w-full inline-flex items-center justify-center gap-2 rounded-full bg-[#AC001E] hover:bg-[#D90429] text-white px-6 py-3.5 font-label-lg text-label-lg shadow-md active:scale-[0.98] transition-all disabled:opacity-60"
                    >
                      <span className="material-symbols-outlined text-xl" aria-hidden="true">
                        {mergeTargetItem ? 'add_comment' : 'send'}
                      </span>
                      <span>
                        {savingAlert
                          ? 'Guardando en Supabase...'
                          : mergeTargetItem
                            ? 'Sumar al historial (sin duplicar)'
                            : 'Publicar en esta Capa'}
                      </span>
                    </button>
                  </form>
                </>
              )}
            </section>
          </div>
        );
      })()}

      {/* MODAL 2: DESPLIEGUE SECUENCIAL DE EMERGENCIA SOS (Exclusivo Deliverys Nivel 2+) */}
      {isSosModalOpen && canUseCadeteTools && (
        <div className="fixed inset-0 z-[110] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-surface-container-lowest w-full max-w-md max-h-[90vh] overflow-y-auto rounded-[24px] p-5 shadow-2xl space-y-3 border-2 border-error">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-full bg-error text-on-error flex items-center justify-center shrink-0">
                  <span className="material-symbols-outlined text-xl animate-pulse">emergency</span>
                </div>
                <h3 className="font-headline-md text-headline-md text-on-surface font-extrabold">
                  Pedir Auxilio SOS
                </h3>
              </div>
              <button
                type="button"
                onClick={closeSosModal}
                aria-label="Cerrar SOS"
                className="w-9 h-9 rounded-full bg-surface-container flex items-center justify-center text-secondary hover:bg-surface-container-high transition-colors shrink-0"
              >
                <span className="material-symbols-outlined text-xl">close</span>
              </button>
            </div>

            {lastSentSos ? (
              <div className="space-y-3 pt-1">
                <div className="p-3.5 rounded-xl bg-error-container text-on-error-container space-y-1">
                  <div className="font-label-lg text-label-lg font-extrabold flex items-center gap-1.5">
                    <span className="material-symbols-outlined">notifications_active</span>
                    <span>¡SOS publicado en el Radar de Cadetes!</span>
                  </div>
                  <p className="font-body-sm text-body-sm">
                    Todos los compañeros conectados en la app ya ven tu ubicación en{' '}
                    <strong>{lastSentSos.zone}</strong> ({lastSentSos.lat}, {lastSentSos.lng}) y tu
                    teléfono.
                  </p>
                </div>

                {/* Puente directo a WhatsApp para que no quede como grito sordo */}
                <a
                  href={buildWhatsappSosUrl(lastSentSos)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full h-12 rounded-full bg-tertiary text-on-tertiary font-label-lg text-label-lg font-extrabold shadow-md flex items-center justify-center gap-2 active:scale-95"
                >
                  <span className="material-symbols-outlined text-xl">share</span>
                  📲 Compartir SOS al Grupo de WhatsApp
                </a>

                <button
                  type="button"
                  onClick={closeSosModal}
                  className="w-full h-11 rounded-full bg-surface-container text-on-surface font-label-md text-label-md font-bold"
                >
                  Volver al Mapa
                </button>
              </div>
            ) : (
              <>
                {/* Paso 1: Elegir categoría (sin preselección) */}
                <div
                  role="tablist"
                  aria-label="Tipo de emergencia SOS"
                  className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-surface-container"
                >
                  <button
                    role="tab"
                    type="button"
                    aria-selected={sosCategory === 'grave'}
                    onClick={() => {
                      if (sosCategory !== 'grave') {
                        setSosCategory('grave');
                        setSelectedSosOption(null);
                        setSosNote('');
                      }
                    }}
                    className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-2.5 px-2 font-label-md text-label-md transition-colors ${
                      sosCategory === 'grave'
                        ? 'bg-error text-on-error shadow-sm'
                        : 'bg-surface-container-lowest/70 text-secondary hover:text-on-surface'
                    }`}
                  >
                    <span className="material-symbols-outlined text-base shrink-0" aria-hidden="true">
                      personal_injury
                    </span>
                    <span>Urgencia Grave</span>
                  </button>
                  <button
                    role="tab"
                    type="button"
                    aria-selected={sosCategory === 'mecanico'}
                    onClick={() => {
                      if (sosCategory !== 'mecanico') {
                        setSosCategory('mecanico');
                        setSelectedSosOption(null);
                        setSosNote('');
                      }
                    }}
                    className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-2.5 px-2 font-label-md text-label-md transition-colors ${
                      sosCategory === 'mecanico'
                        ? 'bg-[#1E293B] text-white shadow-sm'
                        : 'bg-surface-container-lowest/70 text-secondary hover:text-on-surface'
                    }`}
                  >
                    <span className="material-symbols-outlined text-base shrink-0" aria-hidden="true">
                      build
                    </span>
                    <span>Auxilio Mecánico</span>
                  </button>
                </div>

                {/* Paso 2: Opciones específicas según la categoría elegida */}
                {sosCategory === 'grave' && (
                  <div role="tabpanel" className="space-y-2">
                    <div className="grid grid-cols-2 gap-2">
                      {SOS_OPTIONS.filter((o) => o.urgency === 'grave').map((opt) => {
                        const active = selectedSosOption?.id === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setSelectedSosOption(opt)}
                            className={`p-3 rounded-xl flex items-center gap-2 text-left border transition-all ${
                              active
                                ? 'bg-error text-on-error border-error font-extrabold shadow-sm'
                                : 'bg-error-container/35 text-on-surface border-error/25 font-bold hover:border-error'
                            }`}
                          >
                            <span className="material-symbols-outlined text-lg shrink-0">{opt.icon}</span>
                            <span className="font-label-sm text-label-sm leading-tight">
                              {opt.label}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <a
                        href="tel:107"
                        className="h-9 rounded-full bg-error text-on-error font-label-sm text-label-sm font-extrabold flex items-center justify-center gap-1"
                      >
                        <span className="material-symbols-outlined text-sm">call</span>
                        Llamar 107 SAME
                      </a>
                      <a
                        href="tel:911"
                        className="h-9 rounded-full bg-inverse-surface text-inverse-on-surface font-label-sm text-label-sm font-extrabold flex items-center justify-center gap-1"
                      >
                        <span className="material-symbols-outlined text-sm">local_police</span>
                        Llamar 911 Policía
                      </a>
                    </div>
                  </div>
                )}

                {sosCategory === 'mecanico' && (
                  <div role="tabpanel" className="grid grid-cols-2 gap-1.5">
                    {SOS_OPTIONS.filter((o) => o.urgency === 'mecanico').map((opt) => {
                      const active = selectedSosOption?.id === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setSelectedSosOption(opt)}
                          className={`p-2.5 rounded-xl flex items-center gap-1.5 text-left border transition-all ${
                            active
                              ? 'bg-amber-500 text-white border-amber-600 font-extrabold shadow-sm'
                              : 'bg-surface-container-low text-on-surface border-surface-container font-bold hover:border-amber-500'
                          }`}
                        >
                          <span className="material-symbols-outlined text-base shrink-0">{opt.icon}</span>
                          <span className="font-label-sm text-label-sm leading-tight">
                            {opt.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Paso 3: Confirmación mínima + envío (solo cuando ya eligió un motivo) */}
                {selectedSosOption && (
                  <div className="space-y-2.5 pt-1">
                    <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-surface-container-low border border-outline-variant/40 text-xs">
                      <span className="font-bold text-on-surface truncate">
                        {sosCoords
                          ? `📍 ${sosAddress || 'Ubicación lista'}`
                          : gpsStatus === 'locating'
                            ? '📡 Buscando ubicación...'
                            : '⚠️ Sin señal GPS'}
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        {!sosCoords && gpsStatus === 'error' && (
                          <button
                            type="button"
                            onClick={requestRealGpsLocation}
                            className="text-primary font-extrabold underline"
                          >
                            Reintentar
                          </button>
                        )}
                        {(sosCoords || gpsStatus === 'error') && (
                          <button
                            type="button"
                            onClick={handleStartManualSosPin}
                            className="text-primary font-extrabold underline"
                          >
                            {sosCoords ? 'Cambiar' : 'Marcar en mapa'}
                          </button>
                        )}
                      </div>
                    </div>

                    {!hasRegisteredPhone(profile?.whatsapp) && (
                      <input
                        type="tel"
                        inputMode="tel"
                        maxLength={28}
                        value={sosPhone}
                        onChange={(e) => setSosPhone(e.target.value)}
                        onBlur={() => setSosPhone((prev) => (prev.trim() ? formatArPhone(prev) : ''))}
                        placeholder="WhatsApp opcional (ej: 388 412-3456)"
                        className="w-full h-10 px-3.5 rounded-xl bg-surface-container border border-outline-variant/60 font-body-sm text-body-sm text-on-surface placeholder:text-secondary/70 focus:border-primary focus:ring-1 focus:ring-primary focus:outline-none"
                      />
                    )}

                    <input
                      type="text"
                      maxLength={200}
                      value={sosNote}
                      onChange={(e) => setSosNote(e.target.value)}
                      placeholder="Referencia opcional (ej: esquina YPF, necesito inflador)"
                      className="w-full h-10 px-3.5 rounded-xl bg-surface-container border border-outline-variant/60 font-body-sm text-body-sm text-on-surface placeholder:text-secondary/70 focus:border-primary focus:ring-1 focus:ring-primary focus:outline-none"
                    />

                    <button
                      type="button"
                      disabled={sendingSos}
                      onClick={handleEmitSos}
                      className="w-full h-12 rounded-full bg-error text-on-error font-label-lg text-label-lg font-black shadow-lg active:scale-95 transition-transform flex items-center justify-center gap-2 disabled:opacity-60"
                    >
                      <span className="material-symbols-outlined">emergency_share</span>
                      {sendingSos ? 'Enviando SOS...' : 'ENVIAR ALERTA SOS'}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* MODAL 3: EDITAR LUGAR PERMANENTE (Autor en primeros 15 min sin notas ajenas o Admin) */}
      {editingPlace && (
        <div className="fixed inset-0 z-[120] bg-black/55 backdrop-blur-[2px] flex items-center justify-center p-4">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-place-title"
            className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-[24px] bg-surface-container-lowest text-on-surface p-5 shadow-2xl border border-outline-variant/40 flex flex-col gap-3"
          >
            <header className="flex items-center justify-between gap-2">
              <h2
                id="edit-place-title"
                className="text-[20px] leading-[26px] font-extrabold text-on-surface"
              >
                {editingPlace.layer === 'gomerias'
                  ? 'Editar Gomería'
                  : editingPlace.layer === 'negocios'
                    ? 'Editar Negocio'
                    : 'Editar Registro de Cliente'}
              </h2>
              <button
                type="button"
                onClick={closeEditModal}
                aria-label="Cerrar edición"
                className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-surface-container text-secondary hover:bg-surface-container-high transition-colors shrink-0"
              >
                <span className="material-symbols-outlined text-xl" aria-hidden="true">
                  close
                </span>
              </button>
            </header>

            {!isAdmin && (
              <div className="rounded-xl bg-[#E0F2FE] border border-[#005A7D]/30 px-3 py-2 font-body-sm text-[11px] font-semibold text-[#00344B]">
                Tenés ~{getPlaceEditRemainingMinutes(editingPlace, clockMs)} min restantes para
                corregir este punto (si nadie sumó notas). Después solo un Administrador podrá
                editarlo.
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!savingEditPlace && !compressingEditImage) handleSavePlaceEdit();
              }}
              className="flex flex-col gap-2.5"
            >
              <label className="flex flex-col gap-1">
                <span className="font-label-md text-label-md text-on-surface">
                  {editingPlace.layer === 'clientes'
                    ? 'Dirección, esquina o referencia'
                    : 'Título o referencia'}
                </span>
                <input
                  type="text"
                  maxLength={150}
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="w-full rounded-xl bg-surface-container border border-outline-variant/60 px-3.5 py-2.5 font-body-md text-body-md text-on-surface focus:border-primary focus:ring-1 focus:ring-primary focus:outline-none"
                />
              </label>

              {(editingPlace.layer === 'negocios' || editingPlace.layer === 'clientes') && (
                <div className="flex flex-col gap-1">
                  <span className="font-label-md text-label-md text-on-surface">
                    {editingPlace.layer === 'negocios' ? 'Rubro del local' : 'Motivo del historial'}
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {(editingPlace.layer === 'negocios' ? BUSINESS_TAGS : CLIENT_TAGS).map((tagOpt) => {
                      const selected = editTag === tagOpt;
                      return (
                        <button
                          key={tagOpt}
                          type="button"
                          onClick={() => setEditTag(tagOpt)}
                          className={`px-2.5 py-1 rounded-full font-label-sm text-[11px] font-bold border transition-colors ${
                            selected
                              ? editingPlace.layer === 'negocios'
                                ? 'bg-[#005A7D] text-white border-[#005A7D]'
                                : 'bg-indigo-600 text-white border-indigo-600'
                              : 'bg-surface-container-low text-on-surface border-outline-variant/60'
                          }`}
                        >
                          {tagOpt}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {(editingPlace.layer === 'gomerias' || editingPlace.layer === 'negocios') && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <label className="flex flex-col gap-1">
                      <span className="font-label-md text-label-md text-on-surface">
                        Dirección o esquina
                      </span>
                      <input
                        type="text"
                        maxLength={200}
                        value={editAddress}
                        onChange={(e) => setEditAddress(e.target.value)}
                        className="w-full rounded-xl bg-surface-container border border-outline-variant/60 px-3 py-2 font-body-sm text-body-sm text-on-surface focus:border-primary focus:ring-1 focus:ring-primary focus:outline-none"
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="font-label-md text-label-md text-on-surface">Horario</span>
                      <input
                        type="text"
                        maxLength={80}
                        value={editHours}
                        onChange={(e) => setEditHours(e.target.value)}
                        className="w-full rounded-xl bg-surface-container border border-outline-variant/60 px-3 py-2 font-body-sm text-body-sm text-on-surface focus:border-primary focus:ring-1 focus:ring-primary focus:outline-none"
                      />
                    </label>
                  </div>

                  <label className="flex flex-col gap-1">
                    <span className="font-label-md text-label-md text-on-surface">
                      Número de teléfono
                    </span>
                    <div className="relative flex items-center">
                      <span aria-hidden="true" className="absolute left-3 text-secondary flex items-center">
                        <span className="material-symbols-outlined text-lg">call</span>
                      </span>
                      <input
                        type="tel"
                        inputMode="tel"
                        maxLength={28}
                        value={editPhone}
                        onChange={(e) => setEditPhone(e.target.value)}
                        placeholder="Ej: 388 412-3456"
                        className="w-full rounded-xl bg-surface-container border border-outline-variant/60 pl-9 pr-3.5 py-2.5 font-body-md text-body-md text-on-surface placeholder:text-secondary/70 focus:border-primary focus:ring-1 focus:ring-primary focus:outline-none tabular-nums"
                      />
                    </div>
                  </label>

                  <PlacePhotoPicker
                    imageUrl={editImage}
                    compressing={compressingEditImage}
                    onSelectFile={handleSelectEditImage}
                    onClear={() => {
                      if (editImage && editImage !== (editingPlace.imageUrl || '')) {
                        deletePlacePhotoByUrl(editImage);
                      }
                      setEditImage('');
                    }}
                  />
                </>
              )}

              <div className="rounded-xl bg-surface-container-low border border-outline-variant/50 px-3 py-2 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="font-label-sm text-[10px] font-bold uppercase text-secondary block">
                    Ubicación ({editZone})
                  </span>
                  <span className="font-mono text-[11px] text-on-surface tabular-nums">
                    {typeof editLat === 'number' ? editLat.toFixed(5) : '-'},{' '}
                    {typeof editLng === 'number' ? editLng.toFixed(5) : '-'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleStartRelocateEditPin}
                  className="px-3 py-1.5 rounded-full bg-surface-container-highest text-[#005A7D] font-label-sm text-[11px] font-extrabold flex items-center gap-1 shrink-0 active:scale-95"
                >
                  <span className="material-symbols-outlined text-sm">edit_location_alt</span>
                  <span>Ajustar en el mapa</span>
                </button>
              </div>

              <label className="flex flex-col gap-1">
                <span className="font-label-md text-label-md text-on-surface">
                  Detalle adicional
                </span>
                <textarea
                  rows={2}
                  maxLength={1000}
                  value={editDesc}
                  onChange={(e) => setEditDesc(e.target.value)}
                  className="w-full rounded-xl bg-surface-container border border-outline-variant/60 px-3.5 py-2.5 font-body-md text-body-md text-on-surface focus:border-primary focus:ring-1 focus:ring-primary focus:outline-none resize-none"
                />
              </label>

              <button
                type="submit"
                disabled={savingEditPlace || compressingEditImage}
                className="mt-1 w-full inline-flex items-center justify-center gap-2 rounded-full bg-[#005A7D] hover:opacity-95 text-white px-6 py-3 font-label-lg text-label-lg shadow-md active:scale-[0.98] transition-all disabled:opacity-60"
              >
                <span className="material-symbols-outlined text-lg" aria-hidden="true">
                  save
                </span>
                <span>{savingEditPlace ? 'Guardando...' : 'Guardar cambios'}</span>
              </button>
            </form>
          </section>
        </div>
      )}

      {/* MODAL 4: REPORTAR LUGAR O NOTA AL ADMINISTRADOR */}
      {reportingTarget && (
        <div className="fixed inset-0 z-[130] bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="report-place-title"
            className="w-full max-w-md rounded-[24px] bg-surface-container-lowest text-on-surface p-5 shadow-2xl border border-outline-variant/40 flex flex-col gap-3"
          >
            <header className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="material-symbols-outlined text-error text-xl">flag</span>
                <h2
                  id="report-place-title"
                  className="text-[18px] font-extrabold text-on-surface truncate"
                >
                  {reportingTarget.note ? 'Reportar nota' : 'Reportar lugar'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => !submittingPlaceReport && setReportingTarget(null)}
                aria-label="Cerrar reporte"
                className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-surface-container text-secondary shrink-0"
              >
                <span className="material-symbols-outlined text-lg">close</span>
              </button>
            </header>

            <div className="rounded-xl bg-surface-container-low px-3 py-2 text-[12px] text-on-surface">
              <p className="font-extrabold truncate">{reportingTarget.place?.title}</p>
              {reportingTarget.note && (
                <p className="text-secondary mt-0.5 line-clamp-2">
                  Nota: &quot;{reportingTarget.note.text}&quot;
                </p>
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="font-label-md text-label-md text-on-surface">Motivo</span>
              <div className="flex flex-col gap-1.5">
                {PLACE_REPORT_REASONS.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setReportReason(r.id)}
                    className={`w-full text-left px-3 py-2 rounded-xl text-[12px] font-bold border transition-colors ${
                      reportReason === r.id
                        ? 'bg-error-container text-on-error-container border-error/50'
                        : 'bg-surface-container-low text-on-surface border-outline-variant/50'
                    }`}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
            </div>

            <label className="flex flex-col gap-1">
              <span className="font-label-md text-label-md text-on-surface">
                Detalle adicional (opcional)
              </span>
              <textarea
                rows={2}
                maxLength={400}
                value={reportDetails}
                onChange={(e) => setReportDetails(e.target.value)}
                placeholder="Contanos brevemente qué corregir o por qué reportás..."
                className="w-full rounded-xl bg-surface-container border border-outline-variant/60 px-3 py-2 font-body-sm text-body-sm text-on-surface resize-none focus:border-primary focus:outline-none"
              />
            </label>

            <button
              type="button"
              disabled={submittingPlaceReport}
              onClick={handleSubmitPlaceReport}
              className="w-full h-11 rounded-full bg-error text-on-error font-label-md text-label-md font-extrabold flex items-center justify-center gap-1.5 active:scale-95 disabled:opacity-60"
            >
              <span className="material-symbols-outlined text-lg">send</span>
              <span>{submittingPlaceReport ? 'Enviando reporte...' : 'Enviar reporte al Admin'}</span>
            </button>
          </section>
        </div>
      )}

      {/* Lightbox para ampliar foto de un negocio */}
      {zoomedPlacePhoto && (
        <div
          onClick={() => setZoomedPlacePhoto(null)}
          className="fixed inset-0 z-[140] bg-black/85 backdrop-blur-sm flex flex-col items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative w-full max-w-md flex flex-col items-center gap-3"
          >
            <div className="w-full flex items-center justify-between gap-2 text-white">
              <span className="font-label-lg text-label-lg font-extrabold truncate">
                {zoomedPlacePhoto.title}
              </span>
              <button
                type="button"
                onClick={() => setZoomedPlacePhoto(null)}
                aria-label="Cerrar foto"
                className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center shrink-0"
              >
                <span className="material-symbols-outlined text-xl">close</span>
              </button>
            </div>
            <img
              src={zoomedPlacePhoto.url}
              alt={zoomedPlacePhoto.title}
              className="w-full max-h-[75vh] object-contain rounded-2xl shadow-2xl bg-black/40"
            />
          </div>
        </div>
      )}

      {/* Toast Feedback en Mapa */}
      {toastMessage && (
        <div className="fixed top-20 left-1/2 -translate-x-1/2 z-[150] w-[92%] max-w-sm bg-on-surface text-surface px-4 py-2.5 rounded-2xl shadow-xl font-body-sm text-body-sm font-semibold flex items-center justify-between gap-2">
          <span>{toastMessage}</span>
          <button
            type="button"
            onClick={() => setToastMessage(null)}
            className="text-surface/70 hover:text-surface flex-shrink-0"
          >
            <span className="material-symbols-outlined text-base">close</span>
          </button>
        </div>
      )}
    </div>
  );
}
