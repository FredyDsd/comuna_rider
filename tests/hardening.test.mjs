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
import { parseSosAlertRow, buildUpdatedSosExtra } from '../src/lib/sosUtils.js';
import { toFriendlyErrorMessage, fetchWithTimeout } from '../src/lib/errorUtils.js';
import {
  calculateDistanceMeters,
  normalizePhoneDigits,
  findPotentialDuplicates,
  isMissingRelationError,
  getPlaceEditRemainingMinutes,
  canUserEditPlace,
  canUserDeletePlace,
} from '../src/lib/placeMatchUtils.js';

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

  for (const mapSqlPath of ['supabase/schema.sql', 'supabase/migration_map_places.sql']) {
    const mapSql = readRepoFile(mapSqlPath);
    assert.match(mapSql, /create table if not exists public\.map_places/i);
    assert.match(mapSql, /create table if not exists public\.map_place_notes/i);
    assert.match(mapSql, /\bimage_url\s+text\b/i);
    assert.match(mapSql, /chk_map_places_image_safe/i);
    assert.match(mapSql, /create or replace function public\.enforce_map_place_update_security\(\)/i);
    assert.match(mapSql, /create or replace function public\.sync_map_place_on_note_insert\(\)/i);
    assert.match(mapSql, /place_type in \('negocio', 'cliente'\)\s+and public\.current_user_is_cadete\(\)/i);
    assert.match(mapSql, /interval '15 minutes'/i);
    assert.match(mapSql, /Autor edita dentro de 15 min o admin edita/);
    assert.match(mapSql, /Autor borra negocio en 15 min o admin borra/);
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
  assert.match(sw, /comuna-rider-jujuy-v2/);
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

  // Detección de tabla faltante o esquema sin migrar
  assert.equal(isMissingRelationError({ code: '42P01' }), true);
  assert.equal(isMissingRelationError({ code: 'PGRST205' }), true);
  assert.equal(
    isMissingRelationError({ message: "Could not find the table 'public.map_places' in the schema cache" }),
    true
  );
  assert.equal(isMissingRelationError({ code: '42501', message: 'permission denied' }), false);
  assert.equal(isMissingRelationError(null), false);

  // Ventana de 15 minutos para editar/borrar negocios por el autor; luego solo Admin
  const baseMs = 1_700_000_000_000;
  const negocioItem = {
    id: 'neg-1',
    layer: 'negocios',
    user_id: 'rider-1',
    createdAtMs: baseMs,
  };
  assert.equal(getPlaceEditRemainingMinutes(negocioItem, baseMs + 5 * 60 * 1000), 10);
  assert.equal(getPlaceEditRemainingMinutes(negocioItem, baseMs + 16 * 60 * 1000), 0);

  assert.equal(
    canUserEditPlace(negocioItem, {
      userId: 'rider-1',
      isAdmin: false,
      nowMs: baseMs + 5 * 60 * 1000,
    }),
    true
  );
  assert.equal(
    canUserDeletePlace(negocioItem, {
      userId: 'rider-1',
      isAdmin: false,
      nowMs: baseMs + 16 * 60 * 1000,
    }),
    false
  );
  assert.equal(
    canUserEditPlace(negocioItem, {
      userId: 'rider-2',
      isAdmin: false,
      nowMs: baseMs + 2 * 60 * 1000,
    }),
    false
  );
  assert.equal(
    canUserEditPlace(negocioItem, {
      userId: 'admin-1',
      isAdmin: true,
      nowMs: baseMs + 60 * 60 * 1000,
    }),
    true
  );
});


