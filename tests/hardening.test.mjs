import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  decodeHtmlEntities,
  classifyNewsCategory,
  parseRssItems,
  isSafePublicHttpUrl,
} from '../api/noticias.js';
import {
  parseSosAlertRow,
  buildUpdatedSosExtra,
  extractPhoneFromSosRow,
  buildSosDirectWhatsappUrl,
} from '../src/lib/sosUtils.js';
import { classifyNotifiableAlert } from '../src/lib/browserNotifications.js';
import { toFriendlyErrorMessage, fetchWithTimeout } from '../src/lib/errorUtils.js';
import {
  calculateDistanceMeters,
  normalizePhoneDigits,
  findPotentialDuplicates,
  isMissingRelationError,
  hasThirdPartyNotes,
  getPlaceEditRemainingMinutes,
  canUserEditPlace,
  canUserDeletePlace,
} from '../src/lib/placeMatchUtils.js';
import {
  isPlacePhotoStorageUrl,
  extractPlacePhotoPath,
} from '../src/lib/placePhotoStorage.js';
import {
  isNightTime,
  getWelcomeSplashAsset,
  hasOAuthCallbackParams,
  isGateVerified,
  markGateVerified,
} from '../src/lib/welcomeGateUtils.js';
import { verifyTurnstileToken } from '../api/verify-turnstile.js';
import {
  normalizeRoutePoint,
  sanitizeRoutePoints,
  estimateRouteLengthMeters,
  formatRouteDistance,
  getRouteMidpoint,
} from '../src/lib/routePointsUtils.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readRepoFile = (relPath) => fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');

test('api/noticias: decodifica entidades HTML y limpia CDATA', () => {
  const input = '<![CDATA[Suba de nafta &amp; gasoil en Jujuy &#8211; &quot;YPF&quot;]]>';
  assert.equal(decodeHtmlEntities(input), 'Suba de nafta & gasoil en Jujuy – "YPF"');
});

test('api/noticias: clasifica correctamente plataformas, Jujuy y nafta', () => {
  assert.equal(
    classifyNewsCategory('Paro de repartidores de PedidosYa en el centro', 'Infobae', 'jujuy'),
    'plataformas'
  );
  assert.equal(
    classifyNewsCategory('Corte de tránsito en San Salvador de Jujuy', 'TodoJujuy', 'plataformas'),
    'jujuy'
  );
  assert.equal(
    classifyNewsCategory('Aumentó la nafta en surtidores de YPF', 'Ámbito', 'plataformas'),
    'nafta'
  );
});

test('api/noticias: filtra spam bursátil al parsear RSS y conserva noticias recientes', () => {
  const nowRfc = new Date().toUTCString();
  const xml = `
    <rss><channel>
      <item>
        <title>Precio de acciones YPFD.BA hoy - Yahoo Finanzas</title>
        <link>https://finance.yahoo.com/quote/YPFD.BA</link>
        <pubDate>${nowRfc}</pubDate>
        <source url="https://finance.yahoo.com">Yahoo</source>
      </item>
      <item>
        <title>Repartidores de Jujuy reclaman mejoras - El Tribuno de Jujuy</title>
        <link>https://www.eltribuno.com/jujuy/nota/repartidores</link>
        <pubDate>${nowRfc}</pubDate>
        <source url="https://www.eltribuno.com">El Tribuno de Jujuy</source>
      </item>
    </channel></rss>
  `;
  const items = parseRssItems(xml, 'jujuy');
  assert.equal(items.length, 1);
  assert.equal(items[0].title, 'Repartidores de Jujuy reclaman mejoras');
  assert.equal(items[0].domain, 'eltribuno.com');
});

test('api/noticias: isSafePublicHttpUrl bloquea localhost, IPs privadas y esquemas inseguros', () => {
  assert.equal(isSafePublicHttpUrl('https://www.eltribuno.com/nota'), true);
  assert.equal(isSafePublicHttpUrl('http://todojujuy.com/noticia'), true);
  assert.equal(isSafePublicHttpUrl('http://localhost:3000/secret'), false);
  assert.equal(isSafePublicHttpUrl('http://127.0.0.1/admin'), false);
  assert.equal(isSafePublicHttpUrl('http://169.254.169.254/latest/meta-data/'), false);
  assert.equal(isSafePublicHttpUrl('http://10.0.0.1/internal'), false);
  assert.equal(isSafePublicHttpUrl('http://192.168.1.1/router'), false);
  assert.equal(isSafePublicHttpUrl('http://172.16.0.10/'), false);
  assert.equal(isSafePublicHttpUrl('file:///etc/passwd'), false);
  assert.equal(isSafePublicHttpUrl('javascript:alert(1)'), false);
});

test('SQL schema y migración endurecen RLS, triggers anti-escalada e índices', () => {
  for (const sqlPath of [
    'supabase/schema.sql',
    'supabase/migration_hardening.sql',
    'supabase/hotfix_signup.sql',
  ]) {
    const sql = readRepoFile(sqlPath);
    assert.match(sql, /create or replace function public\.enforce_profile_security\(\)/i);
    assert.match(sql, /supabase_auth_admin/i);
  }
  for (const sqlPath of ['supabase/schema.sql', 'supabase/migration_hardening.sql']) {
    const sql = readRepoFile(sqlPath);
    assert.match(sql, /create or replace function public\.current_user_is_admin\(\)/i);
    assert.match(sql, /create or replace function public\.current_user_is_super_admin\(\)/i);
    assert.match(sql, /create or replace function public\.current_user_is_cadete\(\)/i);
    assert.match(sql, /create or replace function public\.get_shift_contacts\(/i);
    assert.match(sql, /create or replace function public\.enforce_alert_update_security\(\)/i);
    assert.match(sql, /create table if not exists public\.client_error_logs/i);
    assert.doesNotMatch(sql, /create policy "Perfiles visibles para todos"\s+on public\.profiles for select\s+using \(true\)/i);
    assert.doesNotMatch(sql, /create policy "Turnos visibles para todos"\s+on public\.shifts for select\s+using \(true\)/i);
    assert.doesNotMatch(sql, /create policy "Directorio y mercado visible para todos"\s+on public\.directory_items for select\s+using \(true\)/i);
  }

  for (const mapSqlPath of ['supabase/schema.sql', 'supabase/migration_map_places_v2.sql']) {
    const mapSql = readRepoFile(mapSqlPath);
    assert.match(mapSql, /map_places/i);
    assert.match(mapSql, /create table if not exists public\.map_place_reports/i);
    assert.match(mapSql, /chk_map_places_image_safe/i);
    assert.match(mapSql, /create or replace function public\.enforce_map_place_insert_security\(\)/i);
    assert.match(mapSql, /create or replace function public\.enforce_map_place_update_security\(\)/i);
    assert.match(mapSql, /create or replace function public\.enforce_map_place_note_insert_security\(\)/i);
    assert.match(mapSql, /create or replace function public\.enforce_map_place_report_insert_security\(\)/i);
    assert.match(mapSql, /create or replace function public\.map_place_has_third_party_notes\(/i);
    assert.match(mapSql, /create or replace function public\.recalculate_map_place_stats\(/i);
    assert.match(mapSql, /create or replace function public\.sync_map_place_on_note_insert\(\)/i);
    assert.match(mapSql, /create or replace function public\.sync_map_place_on_note_delete\(\)/i);
    assert.match(mapSql, /app\.map_places_sync/i);
    assert.match(mapSql, /pg_trigger_depth\(\)/i);
    assert.match(mapSql, /on delete set null/i);
    assert.match(mapSql, /map-place-photos/i);
    assert.match(mapSql, /interval '15 minutes'/i);
    assert.match(mapSql, /Autor edita en 15 min sin notas ajenas o admin edita/);
    assert.match(mapSql, /Autor borra en 15 min sin notas ajenas o admin borra/);
  }
});

test('sosUtils: buildUpdatedSosExtra preserva dirección, GPS real y helpers al sumar ayuda', () => {
  const row = {
    id: 'sos-1',
    user_id: 'u-1',
    category: 'sos',
    type: 'sos',
    title: 'Pinchadura',
    description: 'Auxilio',
    zone: 'Centro',
    lat: -24.185,
    lng: -65.299,
    confirm_count: 1,
    created_at: new Date().toISOString(),
    extra: JSON.stringify({
      subType: 'sos',
      urgency: 'mecanico',
      phone: '+54 9 388 4000111',
      eventTime: '18:30 hs',
      address: 'Av. Almirante Brown 1100, San Pedrito',
      isRealGps: true,
      accuracy: 18,
      helpers: ['Nico'],
      expiresAt: Date.now() + 60000,
    }),
  };

  const parsed = parseSosAlertRow(row);
  assert.ok(parsed);
  const updated = buildUpdatedSosExtra(parsed, { helpers: [...parsed.helpers, 'Franco'] });
  assert.equal(updated.address, 'Av. Almirante Brown 1100, San Pedrito');
  assert.equal(updated.isRealGps, true);
  assert.equal(updated.accuracy, 18);
  assert.deepEqual(updated.helpers, ['Nico', 'Franco']);
});

test('errorUtils: traduce errores comunes al español y fetchWithTimeout aborta por timeout', async () => {
  assert.equal(
    toFriendlyErrorMessage(new Error('Invalid login credentials')),
    'Correo o contraseña incorrectos.'
  );
  assert.equal(
    toFriendlyErrorMessage(new Error('Failed to fetch')),
    'Sin conexión o señal muy débil. Verificá tus datos e intentá otra vez.'
  );
  assert.equal(
    toFriendlyErrorMessage(new Error('new row violates row-level security policy')),
    'No tenés permisos suficientes para realizar esta acción.'
  );

  await assert.rejects(
    () => fetchWithTimeout('http://10.255.255.1', {}, 25),
    (err) => err?.name === 'AbortError'
  );
});

test('Frontend endurecido: sin alert() nativos, sin teléfono ficticio fallback en Feria ni badge fijo', () => {
  for (const page of [
    'src/pages/MapaPage.jsx',
    'src/pages/TurnosPage.jsx',
    'src/pages/DirectorioPage.jsx',
    'src/pages/NoticiasPage.jsx',
    'src/pages/PerfilPage.jsx',
  ]) {
    const src = readRepoFile(page);
    assert.doesNotMatch(src, /(^|[^\w.])alert\(/m, `Se encontró alert() en ${page}`);
  }

  const feriaSrc = readRepoFile('src/pages/DirectorioPage.jsx');
  assert.doesNotMatch(feriaSrc, /profile\?\.whatsapp\s*\|\|\s*['"]5493884123456['"]/);
  assert.doesNotMatch(feriaSrc, /Vendedor Confiable/);

  const noticiasSrc = readRepoFile('src/pages/NoticiasPage.jsx');
  assert.doesNotMatch(noticiasSrc, /\/api\/noticias\?t=/);

  const navSrc = readRepoFile('src/components/BottomNav.jsx');
  assert.doesNotMatch(navSrc, /badge:\s*'3'/);
});

test('PWA, iOS, ErrorBoundary y code-splitting configurados correctamente', () => {
  for (const iconPath of [
    'public/apple-touch-icon.png',
    'public/icon-192.png',
    'public/icon-512.png',
  ]) {
    const buf = fs.readFileSync(path.join(ROOT_DIR, iconPath));
    assert.deepEqual([...buf.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47], `${iconPath} no es PNG válido`);
  }

  const sw = readRepoFile('public/sw.js');
  assert.match(sw, /comuna-rider-jujuy-v[23]/);
  assert.match(sw, /startsWith\('\/api\/'\)/);
  assert.match(sw, /response\.ok/);

  const vercel = JSON.parse(readRepoFile('vercel.json'));
  assert.ok(Array.isArray(vercel.headers) && vercel.headers.length >= 2);
  assert.match(vercel.rewrites[0].source, /api\/\|assets/);

  const html = readRepoFile('index.html');
  assert.match(html, /apple-touch-icon\.png/);

  const app = readRepoFile('src/App.jsx');
  assert.match(app, /lazy\(\(\)\s*=>\s*import\('\.\/pages\/MapaPage'\)\)/);

  const main = readRepoFile('src/main.jsx');
  assert.match(main, /ErrorBoundary/);
  assert.match(main, /vite:preloadError/);
});

test('placeMatchUtils: detecta duplicados por cercanía, teléfono y nombre sin tildes', () => {
  const existing = [
    {
      id: 'neg-1',
      title: 'Rotisería Don José',
      phone: '+54 9 388 412-3456',
      lat: -24.1858,
      lng: -65.2995,
    },
    {
      id: 'neg-2',
      title: 'Farmacia Central',
      phone: '3885001122',
      lat: -24.2365,
      lng: -65.261,
    },
  ];

  // Distancia Haversine muy cercana (~22m)
  const dist = calculateDistanceMeters(-24.1858, -65.2995, -24.186, -65.2995);
  assert.ok(dist > 15 && dist < 35);

  // Equivalencia de formatos telefónicos argentinos
  assert.equal(normalizePhoneDigits('+54 9 388 412-3456'), '3884123456');
  assert.equal(normalizePhoneDigits('03884123456'), '3884123456');
  assert.equal(normalizePhoneDigits('388 412-3456'), '3884123456');

  // Coincidencia por cercanía <= 75m aunque no coincida el título
  const nearby = findPotentialDuplicates(existing, {
    lat: -24.186,
    lng: -65.2995,
    title: 'Local Nuevo',
    radiusMeters: 75,
  });
  assert.equal(nearby.length, 1);
  assert.equal(nearby[0].item.id, 'neg-1');
  assert.ok(nearby[0].matchedBy.includes('cerca'));

  // Coincidencia por teléfono equivalente aunque esté lejos
  const byPhone = findPotentialDuplicates(existing, {
    lat: -24.21,
    lng: -65.28,
    phone: '0388-4123456',
  });
  assert.equal(byPhone.length, 1);
  assert.equal(byPhone[0].item.id, 'neg-1');
  assert.ok(byPhone[0].matchedBy.includes('telefono'));

  // Coincidencia por nombre sin tildes
  const byName = findPotentialDuplicates(existing, {
    lat: -24.21,
    lng: -65.28,
    title: 'rotiseria don jose',
  });
  assert.equal(byName.length, 1);
  assert.equal(byName[0].item.id, 'neg-1');
  assert.ok(byName[0].matchedBy.includes('nombre'));

  // Lugar lejano y distinto no coincide
  const none = findPotentialDuplicates(existing, {
    lat: -24.21,
    lng: -65.28,
    title: 'Kiosco del Parque',
    phone: '3884999999',
  });
  assert.equal(none.length, 0);

  // Detección de tabla faltante o esquema sin migrar (sin falsos positivos de RLS/CHECK)
  assert.equal(isMissingRelationError({ code: '42P01' }), true);
  assert.equal(isMissingRelationError({ code: 'PGRST205' }), true);
  assert.equal(
    isMissingRelationError({ message: "Could not find the table 'public.map_places' in the schema cache" }),
    true
  );
  assert.equal(
    isMissingRelationError({
      code: '42501',
      message: 'new row violates row-level security policy for table "map_places"',
    }),
    false
  );
  assert.equal(
    isMissingRelationError({
      code: '23514',
      message: 'new row for relation "map_places" violates check constraint "chk_map_places_title_len"',
    }),
    false
  );
  assert.equal(isMissingRelationError({ code: '42501', message: 'permission denied' }), false);
  assert.equal(isMissingRelationError(null), false);

  // Ventana de 15 minutos en los 3 tipos permanentes siempre que no existan notas de terceros
  const baseMs = 1_700_000_000_000;
  for (const layer of ['gomerias', 'negocios', 'clientes']) {
    const placeItem = {
      id: `place-${layer}`,
      layer,
      user_id: 'rider-1',
      createdAtMs: baseMs,
      comments: [{ id: 'n-own', user_id: 'rider-1', text: 'Nota propia' }],
    };

    assert.equal(hasThirdPartyNotes(placeItem), false);
    assert.equal(getPlaceEditRemainingMinutes(placeItem, baseMs + 5 * 60 * 1000), 10);
    assert.equal(getPlaceEditRemainingMinutes(placeItem, baseMs + 16 * 60 * 1000), 0);

    assert.equal(
      canUserEditPlace(placeItem, {
        userId: 'rider-1',
        isAdmin: false,
        nowMs: baseMs + 5 * 60 * 1000,
      }),
      true
    );
    assert.equal(
      canUserDeletePlace(placeItem, {
        userId: 'rider-1',
        isAdmin: false,
        nowMs: baseMs + 16 * 60 * 1000,
      }),
      false
    );
    assert.equal(
      canUserEditPlace(placeItem, {
        userId: 'rider-2',
        isAdmin: false,
        nowMs: baseMs + 2 * 60 * 1000,
      }),
      false
    );

    const withOtherNote = {
      ...placeItem,
      comments: [...placeItem.comments, { id: 'n-other', user_id: 'rider-2', text: 'Nota ajena' }],
    };
    assert.equal(hasThirdPartyNotes(withOtherNote), true);
    assert.equal(
      canUserEditPlace(withOtherNote, {
        userId: 'rider-1',
        isAdmin: false,
        nowMs: baseMs + 2 * 60 * 1000,
      }),
      false
    );
    assert.equal(
      canUserDeletePlace(withOtherNote, {
        userId: 'rider-1',
        isAdmin: false,
        nowMs: baseMs + 2 * 60 * 1000,
      }),
      false
    );
    assert.equal(
      canUserEditPlace(withOtherNote, {
        userId: 'admin-1',
        isAdmin: true,
        nowMs: baseMs + 60 * 60 * 1000,
      }),
      true
    );
  }
});

test('placePhotoStorage: valida URLs del bucket map-place-photos y rechaza orígenes externos', () => {
  const validUrl =
    'https://rxxuekukdkqbdjhvrjla.supabase.co/storage/v1/object/public/map-place-photos/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222.jpg';
  assert.equal(isPlacePhotoStorageUrl(validUrl), true);
  assert.equal(
    extractPlacePhotoPath(validUrl),
    '11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222.jpg'
  );

  assert.equal(isPlacePhotoStorageUrl('https://evil.example.com/foto.jpg'), false);
  assert.equal(isPlacePhotoStorageUrl('data:image/jpeg;base64,/9j/4AAQ'), false);
  assert.equal(extractPlacePhotoPath('https://evil.example.com/foto.jpg'), null);
});

test('welcomeGate: imágenes WebP optimizadas y selección adaptativa día/noche + OAuth', () => {
  for (const webpPath of ['public/login-dia.webp', 'public/login-noche.webp']) {
    const buf = fs.readFileSync(path.join(ROOT_DIR, webpPath));
    assert.equal(buf.subarray(0, 4).toString('ascii'), 'RIFF', `${webpPath} sin cabecera RIFF`);
    assert.equal(buf.subarray(8, 12).toString('ascii'), 'WEBP', `${webpPath} sin firma WEBP`);
  }

  for (const hour of [6, 14, 19]) {
    const date = new Date(2026, 11, 11, hour, hour === 19 ? 59 : 0, 0);
    assert.equal(isNightTime(date), false);
    const asset = getWelcomeSplashAsset(date);
    assert.equal(asset.theme, 'dia');
    assert.equal(asset.imageSrc, '/login-dia.webp');
  }

  for (const hour of [20, 23, 0, 5]) {
    const date = new Date(2026, 11, 11, hour, hour === 5 ? 59 : 45, 0);
    assert.equal(isNightTime(date), true);
    const asset = getWelcomeSplashAsset(date);
    assert.equal(asset.theme, 'noche');
    assert.equal(asset.imageSrc, '/login-noche.webp');
  }

  assert.equal(hasOAuthCallbackParams({ search: '', hash: '#access_token=abc&token_type=bearer' }), true);
  assert.equal(hasOAuthCallbackParams({ search: '?code=oauth-123', hash: '' }), true);
  assert.equal(hasOAuthCallbackParams({ search: '?error_description=denied', hash: '' }), true);
  assert.equal(hasOAuthCallbackParams({ search: '?tab=mapa', hash: '#top' }), false);
  assert.equal(hasOAuthCallbackParams(null), false);

  const mem = new Map();
  const mockStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, v),
  };
  assert.equal(isGateVerified(mockStorage), false);
  assert.equal(markGateVerified(mockStorage), true);
  assert.equal(isGateVerified(mockStorage), true);
});

test('api/verify-turnstile: valida token con Cloudflare, rechaza inválidos y falla cerrado en producción', async () => {
  const missingRes = await verifyTurnstileToken({ token: '   ', isProduction: false });
  assert.equal(missingRes.ok, false);
  assert.equal(missingRes.status, 400);

  const noSecretProd = await verifyTurnstileToken({
    token: 'tok-valid',
    secretKey: '',
    isProduction: true,
  });
  assert.equal(noSecretProd.ok, false);
  assert.equal(noSecretProd.status, 503);

  let capturedBody = '';
  const okRes = await verifyTurnstileToken({
    token: 'tok-valid',
    remoteIp: '190.1.2.3',
    secretKey: 'secret-test',
    isProduction: true,
    fetchImpl: async (_url, opts) => {
      capturedBody = opts.body;
      return {
        ok: true,
        json: async () => ({ success: true }),
      };
    },
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.status, 200);
  assert.match(capturedBody, /secret=secret-test/);
  assert.match(capturedBody, /response=tok-valid/);
  assert.match(capturedBody, /remoteip=190\.1\.2\.3/);

  const rejectRes = await verifyTurnstileToken({
    token: 'tok-bad',
    secretKey: 'secret-test',
    isProduction: true,
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ success: false, 'error-codes': ['invalid-input-response'] }),
    }),
  });
  assert.equal(rejectRes.ok, false);
  assert.equal(rejectRes.status, 403);
  assert.deepEqual(rejectRes.codes, ['invalid-input-response']);
});

test('sosUtils y MapaPage: extrae WhatsApp de extra o descripción y arma wa.me directo', () => {
  assert.equal(
    extractPhoneFromSosRow(
      { description: 'Pinché rueda • WhatsApp: +54 9 388123456' },
      { phone: '+54 9 388 412-3456' }
    ),
    '+54 9 388 412-3456'
  );
  assert.equal(
    extractPhoneFromSosRow({
      description: 'Choqué / Caí de la moto. GPS real: -24.18651, -65.30912 • Hora: 03:56 p. m. hs • WhatsApp: +54 9 388123456',
    }),
    '+54 9 388123456'
  );
  assert.equal(extractPhoneFromSosRow({ description: 'Sin teléfono cargado' }), '');

  const waUrl = buildSosDirectWhatsappUrl('+54 9 388 123-456');
  assert.match(waUrl, /^https:\/\/wa\.me\/549388123456\?text=/);
  assert.equal(buildSosDirectWhatsappUrl(''), '');

  const mapaSrc = readRepoFile('src/pages/MapaPage.jsx');
  assert.match(mapaSrc, /phone:\s*extractPhoneFromSosRow\(row,\s*parsed\)/);
  assert.match(mapaSrc, /buildSosDirectWhatsappUrl\(item\.phone,\s*item\)/);
});

test('browserNotifications: clasifica controles (N1/N2+) y SOS (solo N2+) e ignora alertas propias u otras', () => {
  const controlRow = {
    id: 'ctrl-1',
    user_id: 'user-other',
    category: 'gruas',
    title: 'Control Rotonda Chango Más',
    zone: 'Centro y Barrios',
    lat: -24.1985,
    lng: -65.2912,
  };
  const controlN1 = classifyNotifiableAlert(controlRow, {
    canUseCadeteTools: false,
    currentUserId: 'user-me',
  });
  assert.equal(controlN1?.kind, 'controles');
  assert.match(controlN1?.url || '', /\/\?layer=controles&lat=-24\.1985&lng=-65\.2912/);

  const sosRow = {
    id: 'sos-1',
    user_id: 'user-other',
    category: 'sos',
    title: 'ACCIDENTE / CAÍDA EN RUTA',
    zone: 'Centro',
    lat: -24.18651,
    lng: -65.30912,
  };
  assert.equal(
    classifyNotifiableAlert(sosRow, { canUseCadeteTools: false, currentUserId: 'user-me' }),
    null
  );
  const sosN2 = classifyNotifiableAlert(sosRow, {
    canUseCadeteTools: true,
    currentUserId: 'user-me',
  });
  assert.equal(sosN2?.kind, 'sos');
  assert.equal(sosN2?.requireInteraction, true);
  assert.match(sosN2?.url || '', /\/\?layer=sos&lat=-24\.18651&lng=-65\.30912/);

  // Ignora alertas propias
  assert.equal(
    classifyNotifiableAlert(controlRow, { canUseCadeteTools: true, currentUserId: 'user-other' }),
    null
  );

  // Ignora lluvia, feria_report y admin_announcement
  assert.equal(
    classifyNotifiableAlert(
      { id: 'lluvia-1', user_id: 'u2', category: 'lluvia', title: 'Badén' },
      { canUseCadeteTools: true, currentUserId: 'u1' }
    ),
    null
  );
  assert.equal(
    classifyNotifiableAlert(
      {
        id: 'feria-1',
        user_id: 'u2',
        category: 'gruas',
        badge: '🚩 Reporte Feria',
        extra: '{"subType":"feria_report"}',
      },
      { canUseCadeteTools: true, currentUserId: 'u1' }
    ),
    null
  );
  assert.equal(
    classifyNotifiableAlert(
      {
        id: 'adm-1',
        user_id: 'u2',
        category: 'gruas',
        badge: '📢 Aviso Admin',
        extra: '{"subType":"admin_announcement"}',
      },
      { canUseCadeteTools: true, currentUserId: 'u1' }
    ),
    null
  );
});

test('public/sw.js: maneja notificationclick para abrir o enfocar la app', () => {
  const swSrc = readRepoFile('public/sw.js');
  assert.match(swSrc, /addEventListener\(\s*['"]notificationclick['"]/);
  assert.match(swSrc, /clients\s*\.matchAll/);
});

test('routePointsUtils y mapa: valida tramos de 2 a 6 puntos en Jujuy y persistencia en alerts.extra', () => {
  assert.equal(normalizeRoutePoint([-24.1858123, -65.2995123])[0], -24.18581);
  assert.equal(normalizeRoutePoint({ lat: -24.19, lng: -65.3 })[1], -65.3);
  assert.equal(normalizeRoutePoint([0, 0]), null);
  assert.equal(normalizeRoutePoint(['abc', -65.3]), null);

  // Rechaza < 2 puntos o duplicados consecutivos equivalentes
  assert.deepEqual(sanitizeRoutePoints([]), []);
  assert.deepEqual(sanitizeRoutePoints([[-24.1858, -65.2995]]), []);
  assert.deepEqual(
    sanitizeRoutePoints([
      [-24.1858, -65.2995],
      [-24.1858, -65.2995],
    ]),
    []
  );

  // Filtra puntos fuera de Jujuy, deduplica consecutivos y recorta a máx 6 puntos
  const sanitized = sanitizeRoutePoints([
    [-24.1858, -65.2995],
    [-24.1858, -65.2995],
    [10, 10],
    [-24.187, -65.298],
    [-24.188, -65.296],
    [-24.189, -65.295],
    [-24.19, -65.294],
    [-24.191, -65.293],
    [-24.192, -65.292],
  ]);
  assert.equal(sanitized.length, 6);
  assert.deepEqual(sanitized[0], [-24.1858, -65.2995]);
  assert.deepEqual(sanitized[5], [-24.191, -65.293]);

  const meters = estimateRouteLengthMeters([
    [-24.1858, -65.2995],
    [-24.1878, -65.2995],
  ]);
  assert.ok(meters > 180 && meters < 260);
  assert.equal(formatRouteDistance(meters), `~${meters} m`);
  assert.equal(formatRouteDistance(1460), '~1.5 km');
  assert.equal(formatRouteDistance(0), '');

  assert.equal(getRouteMidpoint([[-24.1858, -65.2995]]), null);
  assert.deepEqual(
    getRouteMidpoint([
      [-24.18, -65.3],
      [-24.19, -65.3],
    ]),
    [-24.185, -65.3]
  );
  // Tramo en L: primer segmento largo (-24.18 -> -24.19) y segundo corto (-65.30 -> -65.299)
  const lMid = getRouteMidpoint([
    [-24.18, -65.3],
    [-24.19, -65.3],
    [-24.19, -65.299],
  ]);
  assert.ok(lMid && lMid[1] === -65.3 && lMid[0] < -24.185 && lMid[0] > -24.19);

  const mapaSrc = readRepoFile('src/pages/MapaPage.jsx');
  assert.match(mapaSrc, /routePoints:\s*validRoutePoints/);
  assert.match(mapaSrc, /routePoints:\s*row\.category === 'lluvia'\s*\?\s*sanitizeRoutePoints\(parsed\.routePoints\)\s*:\s*\[\]/);

  const jujuyMapSrc = readRepoFile('src/components/JujuyMap.jsx');
  assert.match(jujuyMapSrc, /L\.polyline\(/);
});

test('Ciudadano Nivel 1: restringido a ver Calles/Gomerías en solo lectura y operar únicamente en Controles', () => {
  const mapaSrc = readRepoFile('src/pages/MapaPage.jsx');
  assert.match(mapaSrc, /Reportar Control/);
  assert.match(mapaSrc, /if \(!canUseCadeteTools && reportLayer !== 'controles'\)/);
  assert.match(mapaSrc, /if \(item\.layer !== 'controles' && !canUseCadeteTools\)/);
  assert.match(mapaSrc, /Solo lectura • Verificá tu cuenta para aportar/);

  for (const sqlPath of [
    'supabase/schema.sql',
    'supabase/migration_ciudadano_controles_only.sql',
  ]) {
    const sql = readRepoFile(sqlPath);
    assert.match(sql, /Solo cadetes verificados pueden registrar lugares permanentes en el mapa\./);
    assert.match(sql, /\(category in \('lluvia', 'sos', 'cuponeros', 'gomeria'\) or type = 'sos' or coalesce\(badge, ''\) = '🚩 Reporte Feria'\)\s*and public\.current_user_is_cadete\(\)/);
    assert.match(sql, /bucket_id = 'map-place-photos'[\s\S]*?public\.current_user_is_cadete\(\)/);
  }
});



