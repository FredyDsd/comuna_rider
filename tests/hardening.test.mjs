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
  for (const sqlPath of ['supabase/schema.sql', 'supabase/migration_hardening.sql']) {
    const sql = readRepoFile(sqlPath);
    assert.match(sql, /create or replace function public\.current_user_is_admin\(\)/i);
    assert.match(sql, /create or replace function public\.current_user_is_super_admin\(\)/i);
    assert.match(sql, /create or replace function public\.current_user_is_cadete\(\)/i);
    assert.match(sql, /create or replace function public\.get_shift_contacts\(/i);
    assert.match(sql, /create or replace function public\.enforce_profile_security\(\)/i);
    assert.match(sql, /create or replace function public\.enforce_alert_update_security\(\)/i);
    assert.match(sql, /create table if not exists public\.client_error_logs/i);
    assert.doesNotMatch(sql, /create policy "Perfiles visibles para todos"\s+on public\.profiles for select\s+using \(true\)/i);
    assert.doesNotMatch(sql, /create policy "Turnos visibles para todos"\s+on public\.shifts for select\s+using \(true\)/i);
    assert.doesNotMatch(sql, /create policy "Directorio y mercado visible para todos"\s+on public\.directory_items for select\s+using \(true\)/i);
  }
});
