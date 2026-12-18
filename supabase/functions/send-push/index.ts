import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';
// @ts-types="./logic.d.ts"
import {
  buildFcmMessage,
  classifyPushWebhookPayload,
  getArgentinaHour,
  isDeadFcmTokenError,
  shouldReceivePushNow,
  timingSafeStringEqual,
} from './logic.js';
import type { NotificationPrefs } from './logic.d.ts';

const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const BATCH_CONCURRENCY = 25;
const TOKEN_PAGE_SIZE = 1000;
const PREF_CHUNK_SIZE = 200;

interface PushTokenRow {
  fcm_token: string;
  user_id: string;
  app_version_code?: number | null;
}

interface NotificationPrefRow extends NotificationPrefs {
  user_id: string;
}

interface CachedOAuthToken {
  accessToken: string;
  expiresAtMs: number;
  projectId: string;
  clientEmail: string;
}

interface FirebaseServiceAccount {
  project_id?: string;
  client_email?: string;
  private_key?: string;
  token_uri?: string;
}

let cachedOAuthToken: CachedOAuthToken = {
  accessToken: '',
  expiresAtMs: 0,
  projectId: '',
  clientEmail: '',
};

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function base64UrlEncode(input: string | ArrayBuffer | Uint8Array): string {
  const bytes =
    typeof input === 'string'
      ? new TextEncoder().encode(input)
      : input instanceof Uint8Array
      ? input
      : new Uint8Array(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function decodePemPrivateKey(pem: string): Uint8Array<ArrayBuffer> {
  const normalized = String(pem || '').replace(/\\n/g, '\n');
  const body = normalized
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  const binary = atob(body);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function getFirebaseAccessToken(
  serviceAccountRaw: string
): Promise<{ accessToken: string; projectId: string }> {
  if (!serviceAccountRaw) {
    throw new Error('Falta configurar FIREBASE_SERVICE_ACCOUNT_JSON.');
  }

  const sa = JSON.parse(serviceAccountRaw) as FirebaseServiceAccount;
  const projectId = String(sa.project_id || '').trim();
  const clientEmail = String(sa.client_email || '').trim();
  const privateKeyPem = String(sa.private_key || '').trim();
  const tokenUri = String(sa.token_uri || 'https://oauth2.googleapis.com/token').trim();

  if (!projectId || !clientEmail || !privateKeyPem) {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON incompleto.');
  }

  if (
    cachedOAuthToken.accessToken &&
    cachedOAuthToken.projectId === projectId &&
    cachedOAuthToken.clientEmail === clientEmail &&
    Date.now() < cachedOAuthToken.expiresAtMs - 60_000
  ) {
    return {
      accessToken: cachedOAuthToken.accessToken,
      projectId,
    };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const headerB64 = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claimsB64 = base64UrlEncode(
    JSON.stringify({
      iss: clientEmail,
      scope: FCM_SCOPE,
      aud: tokenUri,
      iat: nowSec,
      exp: nowSec + 3600,
    })
  );
  const signingInput = `${headerB64}.${claimsB64}`;

  const cryptoKey = await crypto.subtle.importKey(
    'pkcs8',
    decodePemPrivateKey(privateKeyPem),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );

  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    new TextEncoder().encode(signingInput)
  );
  const jwt = `${signingInput}.${base64UrlEncode(signature)}`;

  const tokenRes = await fetch(tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt,
    }).toString(),
  });

  if (!tokenRes.ok) {
    const errText = await tokenRes.text().catch(() => '');
    throw new Error(`Error OAuth2 Firebase (${tokenRes.status}): ${errText.slice(0, 200)}`);
  }

  const tokenData = (await tokenRes.json()) as {
    access_token?: string;
    expires_in?: number;
  };
  const accessToken = String(tokenData.access_token || '');
  const expiresInSec = Number(tokenData.expires_in || 3600);
  if (!accessToken) {
    throw new Error('Firebase OAuth2 no devolvió access_token.');
  }

  cachedOAuthToken = {
    accessToken,
    expiresAtMs: Date.now() + expiresInSec * 1000,
    projectId,
    clientEmail,
  };

  return { accessToken, projectId };
}

async function fetchActiveTokensForRoles(
  supabase: SupabaseClient,
  allowedRoles: readonly string[]
): Promise<PushTokenRow[]> {
  const rows: PushTokenRow[] = [];
  let from = 0;

  while (true) {
    const { data, error } = await supabase
      .from('push_tokens')
      .select('fcm_token, user_id, app_version_code, profiles!inner(id, role, is_banned)')
      .eq('is_active', true)
      .eq('profiles.is_banned', false)
      .in('profiles.role', [...allowedRoles])
      .range(from, from + TOKEN_PAGE_SIZE - 1);

    if (error) {
      throw new Error(`Error consultando push_tokens: ${error.message}`);
    }

    const pageRows = (data || []) as PushTokenRow[];
    if (pageRows.length === 0) break;
    rows.push(...pageRows);
    if (pageRows.length < TOKEN_PAGE_SIZE) break;
    from += TOKEN_PAGE_SIZE;
  }

  return rows;
}

async function fetchNotificationPrefsMap(
  supabase: SupabaseClient,
  userIds: string[]
): Promise<Map<string, NotificationPrefRow>> {
  const prefsMap = new Map<string, NotificationPrefRow>();
  for (let i = 0; i < userIds.length; i += PREF_CHUNK_SIZE) {
    const chunk = userIds.slice(i, i + PREF_CHUNK_SIZE);
    const { data, error } = await supabase
      .from('notification_preferences')
      .select(
        'user_id, sos_enabled, controles_enabled, announcements_enabled, shifts_enabled, feria_enabled, quiet_hours_enabled, active_from_hour, active_to_hour, sos_ignore_quiet_hours'
      )
      .in('user_id', chunk);

    if (error) {
      throw new Error(`Error consultando notification_preferences: ${error.message}`);
    }

    for (const row of (data || []) as NotificationPrefRow[]) {
      prefsMap.set(row.user_id, row);
    }
  }
  return prefsMap;
}

async function removeDeadTokens(
  supabase: SupabaseClient,
  deadTokens: string[]
): Promise<void> {
  for (let i = 0; i < deadTokens.length; i += PREF_CHUNK_SIZE) {
    const chunk = deadTokens.slice(i, i + PREF_CHUNK_SIZE);
    await supabase.from('push_tokens').delete().in('fcm_token', chunk);
  }
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Método no permitido' }, 405);
  }

  const expectedSecret = Deno.env.get('PUSH_WEBHOOK_SECRET') || '';
  const providedSecret = req.headers.get('x-push-webhook-secret') || '';

  if (!expectedSecret || !timingSafeStringEqual(providedSecret, expectedSecret)) {
    return jsonResponse({ error: 'No autorizado' }, 401);
  }

  let payload: unknown = null;
  try {
    payload = await req.json();
  } catch {
    return jsonResponse({ error: 'JSON inválido' }, 400);
  }

  const classified = classifyPushWebhookPayload(payload);
  if (!classified) {
    return jsonResponse({ ignored: true });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse({ error: 'Falta configuración interna de Supabase.' }, 500);
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const dedupeKey = `${classified.eventType}:${classified.eventId}`;
  const { error: dedupeError } = await supabase.from('push_dispatch_log').insert({
    dedupe_key: dedupeKey,
    event_type: classified.eventType,
    sent_count: 0,
    failed_count: 0,
  });

  if (dedupeError) {
    if (dedupeError.code === '23505') {
      return jsonResponse({ duplicate: true, dedupeKey });
    }
    return jsonResponse(
      { error: `Error registrando idempotencia: ${dedupeError.message}` },
      500
    );
  }

  try {
    const tokenRows = await fetchActiveTokensForRoles(supabase, classified.allowedRoles);
    const nonAuthorRows = tokenRows.filter(
      (row) => row?.fcm_token && (!classified.authorUserId || row.user_id !== classified.authorUserId)
    );

    if (nonAuthorRows.length === 0) {
      return jsonResponse({
        ok: true,
        dedupeKey,
        eventType: classified.eventType,
        sent: 0,
        failed: 0,
        pruned: 0,
      });
    }

    const uniqueUserIds = [...new Set(nonAuthorRows.map((row) => row.user_id))];
    const prefsMap = await fetchNotificationPrefsMap(supabase, uniqueUserIds);
    const currentHourAR = getArgentinaHour(new Date());

    const targetRecipients = nonAuthorRows
      .filter((row) =>
        shouldReceivePushNow(classified.eventType, prefsMap.get(row.user_id), currentHourAR)
      )
      .map((row) => ({
        token: row.fcm_token,
        appVersionCode: Number(row.app_version_code || 1),
      }));

    if (targetRecipients.length === 0) {
      return jsonResponse({
        ok: true,
        dedupeKey,
        eventType: classified.eventType,
        sent: 0,
        failed: 0,
        pruned: 0,
      });
    }

    const { accessToken, projectId } = await getFirebaseAccessToken(
      Deno.env.get('FIREBASE_SERVICE_ACCOUNT_JSON') || ''
    );
    const fcmEndpoint = `https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`;

    let sentCount = 0;
    let failedCount = 0;
    const deadTokens: string[] = [];

    for (let i = 0; i < targetRecipients.length; i += BATCH_CONCURRENCY) {
      const batch = targetRecipients.slice(i, i + BATCH_CONCURRENCY);
      const results = await Promise.all(
        batch.map(async (entry): Promise<{ ok: boolean; dead?: boolean; token?: string }> => {
          try {
            const res = await fetch(fcmEndpoint, {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${accessToken}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify(
                buildFcmMessage(entry.token, classified, entry.appVersionCode)
              ),
            });

            if (res.ok) {
              return { ok: true };
            }

            const bodyText = await res.text().catch(() => '');
            return {
              ok: false,
              dead: isDeadFcmTokenError(res.status, bodyText),
              token: entry.token,
            };
          } catch {
            return { ok: false, dead: false, token: entry.token };
          }
        })
      );

      for (const r of results) {
        if (r.ok) {
          sentCount += 1;
        } else {
          failedCount += 1;
          if (r.dead && r.token) {
            deadTokens.push(r.token);
          }
        }
      }
    }

    if (deadTokens.length > 0) {
      await removeDeadTokens(supabase, deadTokens);
    }

    await supabase
      .from('push_dispatch_log')
      .update({ sent_count: sentCount, failed_count: failedCount })
      .eq('dedupe_key', dedupeKey);

    return jsonResponse({
      ok: true,
      dedupeKey,
      eventType: classified.eventType,
      sent: sentCount,
      failed: failedCount,
      pruned: deadTokens.length,
    });
  } catch (err) {
    console.error('[send-push] Error enviando push:', err);
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Error enviando notificaciones push.' },
      500
    );
  }
});
