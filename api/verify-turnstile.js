// Vercel Serverless Function: POST /api/verify-turnstile
// Valida el token generado por Cloudflare Turnstile contra la API oficial siteverify.

const TURNSTILE_SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const TEST_TURNSTILE_SECRET_KEY = '1x0000000000000000000000000000000AA';
const MAX_BODY_BYTES = 16 * 1024;

export async function verifyTurnstileToken({
  token,
  remoteIp = '',
  secretKey,
  isProduction,
  fetchImpl = fetch,
  timeoutMs = 6000,
} = {}) {
  if (typeof token !== 'string' || !token.trim() || token.trim().length > 4096) {
    return {
      ok: false,
      status: 400,
      error: 'Token de verificación inválido.',
    };
  }

  const prod =
    typeof isProduction === 'boolean'
      ? isProduction
      : process.env.VERCEL_ENV === 'production' || process.env.NODE_ENV === 'production';

  const resolvedSecret = String(secretKey ?? process.env.TURNSTILE_SECRET_KEY ?? '').trim();

  if (!resolvedSecret) {
    if (prod) {
      return {
        ok: false,
        status: 503,
        error: 'La verificación de seguridad no está configurada en el servidor.',
      };
    }
  }

  const finalSecret = resolvedSecret || TEST_TURNSTILE_SECRET_KEY;
  const params = new URLSearchParams({
    secret: finalSecret,
    response: token.trim(),
  });
  if (remoteIp && typeof remoteIp === 'string') {
    params.set('remoteip', remoteIp.trim());
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(TURNSTILE_SITEVERIFY_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
      },
      body: params.toString(),
      signal: controller.signal,
    });

    const data = await response.json().catch(() => null);
    if (response.ok && data?.success === true) {
      return { ok: true, status: 200 };
    }

    return {
      ok: false,
      status: 403,
      error: 'No se pudo validar Cloudflare Turnstile. Intentá nuevamente.',
      codes: Array.isArray(data?.['error-codes']) ? data['error-codes'] : [],
    };
  } catch {
    return {
      ok: false,
      status: 502,
      error: 'No se pudo conectar con Cloudflare Turnstile. Verificá tu conexión.',
    };
  } finally {
    clearTimeout(timer);
  }
}

async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') {
    return req.body;
  }
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body);
    } catch {
      return null;
    }
  }

  let total = 0;
  const chunks = [];
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BODY_BYTES) {
      return null;
    }
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return null;
  }
}

function getClientIp(req) {
  const xff = req.headers?.['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  const realIp = req.headers?.['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim()) {
    return realIp.trim();
  }
  return req.socket?.remoteAddress || '';
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, error: 'Método no permitido' });
    return;
  }

  const body = await readJsonBody(req);
  if (!body || typeof body !== 'object') {
    res.status(400).json({ ok: false, error: 'Cuerpo de solicitud inválido.' });
    return;
  }

  const result = await verifyTurnstileToken({
    token: body.token,
    remoteIp: getClientIp(req),
  });

  res.status(result.status).json(result);
}
