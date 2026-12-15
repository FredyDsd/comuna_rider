import { calculateDistanceMeters } from './placeMatchUtils.js';

export const ROUTE_MIN_POINTS = 2;
export const ROUTE_MAX_POINTS = 6;

// Límites geográficos alineados con chk_alerts_jujuy_coords en supabase/schema.sql
export const JUJUY_ROUTE_BOUNDS = {
  minLat: -24.6,
  maxLat: -23.8,
  minLng: -65.7,
  maxLng: -64.8,
};

/**
 * Normaliza un punto geográfico ([lat, lng] o { lat, lng }) dentro del área operativa de Jujuy.
 * Devuelve [lat, lng] redondeado a 5 decimales o null si es inválido.
 */
export function normalizeRoutePoint(pt) {
  let rawLat;
  let rawLng;
  if (Array.isArray(pt) && pt.length >= 2) {
    rawLat = Number(pt[0]);
    rawLng = Number(pt[1]);
  } else if (pt && typeof pt === 'object') {
    rawLat = Number(pt.lat);
    rawLng = Number(pt.lng);
  } else {
    return null;
  }

  if (!Number.isFinite(rawLat) || !Number.isFinite(rawLng)) {
    return null;
  }

  if (
    rawLat < JUJUY_ROUTE_BOUNDS.minLat ||
    rawLat > JUJUY_ROUTE_BOUNDS.maxLat ||
    rawLng < JUJUY_ROUTE_BOUNDS.minLng ||
    rawLng > JUJUY_ROUTE_BOUNDS.maxLng
  ) {
    return null;
  }

  return [Number(rawLat.toFixed(5)), Number(rawLng.toFixed(5))];
}

/**
 * Sanitiza un arreglo de puntos de tramo (2 a 6 puntos dentro de Jujuy, sin duplicados consecutivos).
 * Devuelve [] si hay menos de ROUTE_MIN_POINTS puntos válidos.
 */
export function sanitizeRoutePoints(rawPoints) {
  if (!Array.isArray(rawPoints)) return [];

  const cleaned = [];
  for (const rawPt of rawPoints) {
    const pt = normalizeRoutePoint(rawPt);
    if (!pt) continue;
    const prev = cleaned[cleaned.length - 1];
    if (prev && prev[0] === pt[0] && prev[1] === pt[1]) continue;
    cleaned.push(pt);
    if (cleaned.length >= ROUTE_MAX_POINTS) break;
  }

  return cleaned.length >= ROUTE_MIN_POINTS ? cleaned : [];
}

/**
 * Estima la longitud total del tramo en metros sumando segmentos consecutivos.
 */
export function estimateRouteLengthMeters(points) {
  const valid = sanitizeRoutePoints(points);
  if (valid.length < ROUTE_MIN_POINTS) return 0;

  let total = 0;
  for (let i = 1; i < valid.length; i += 1) {
    const seg = calculateDistanceMeters(valid[i - 1][0], valid[i - 1][1], valid[i][0], valid[i][1]);
    if (Number.isFinite(seg)) {
      total += seg;
    }
  }
  return Math.round(total);
}

/**
 * Formatea una distancia en metros a texto compacto (~180 m / ~1.4 km).
 */
export function formatRouteDistance(meters) {
  if (!Number.isFinite(meters) || meters <= 0) return '';
  if (meters < 1000) return `~${Math.round(meters)} m`;
  return `~${(meters / 1000).toFixed(1)} km`;
}

/**
 * Calcula el punto medio a lo largo del recorrido del tramo (50% de su longitud total),
 * interpolando linealmente sobre el segmento correspondiente para que el ícono quede sobre la línea.
 */
export function getRouteMidpoint(points) {
  const valid = sanitizeRoutePoints(points);
  if (valid.length < ROUTE_MIN_POINTS) return null;

  const segments = [];
  let total = 0;
  for (let i = 1; i < valid.length; i += 1) {
    const segLen = calculateDistanceMeters(
      valid[i - 1][0],
      valid[i - 1][1],
      valid[i][0],
      valid[i][1]
    );
    const safeLen = Number.isFinite(segLen) ? segLen : 0;
    segments.push({ from: valid[i - 1], to: valid[i], len: safeLen });
    total += safeLen;
  }

  if (total <= 0) {
    return valid[0];
  }

  const target = total / 2;
  let accumulated = 0;
  for (const seg of segments) {
    if (accumulated + seg.len >= target) {
      const ratio = seg.len > 0 ? (target - accumulated) / seg.len : 0;
      const lat = seg.from[0] + (seg.to[0] - seg.from[0]) * ratio;
      const lng = seg.from[1] + (seg.to[1] - seg.from[1]) * ratio;
      return [Number(lat.toFixed(5)), Number(lng.toFixed(5))];
    }
    accumulated += seg.len;
  }

  return valid[valid.length - 1];
}
