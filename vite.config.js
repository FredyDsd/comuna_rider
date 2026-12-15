import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { fetchRiderNews } from './api/noticias.js';
import { verifyTurnstileToken } from './api/verify-turnstile.js';
import { interpretControlsRequest } from './api/interpretar-controles.js';

const SUPABASE_URL_REGEX = /^https:\/\/[a-z0-9-]+\.supabase\.co$/i;

function validateEnvPlugin(mode) {
  return {
    name: 'validate-comuna-env',
    buildStart() {
      const env = { ...loadEnv(mode, process.cwd(), 'VITE_'), ...process.env };
      const url = (env.VITE_SUPABASE_URL || '').trim();
      const key = (
        env.VITE_SUPABASE_ANON_KEY ||
        env.VITE_SUPABASE_PUBLISHABLE_KEY ||
        env.VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY ||
        ''
      ).trim();

      if (url && (!SUPABASE_URL_REGEX.test(url) || url.includes('TU_PROYECTO'))) {
        this.error(
          `[Comuna Rider] VITE_SUPABASE_URL inválida ("${url}"). Debe tener formato https://<proyecto>.supabase.co`
        );
      }
      if (key && key === 'tu_anon_key_aqui') {
        this.error('[Comuna Rider] VITE_SUPABASE_ANON_KEY tiene el valor placeholder de ejemplo.');
      }
      if (!url || !key) {
        console.warn(
          '[Comuna Rider] Aviso de build: VITE_SUPABASE_URL o VITE_SUPABASE_ANON_KEY no definidas en el entorno de build.'
        );
      }
    },
  };
}

function localNoticiasApiPlugin() {
  return {
    name: 'local-noticias-api',
    configureServer(server) {
      server.middlewares.use('/api/noticias', async (req, res) => {
        try {
          const data = await fetchRiderNews();
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify(data));
        } catch (err) {
          res.statusCode = 502;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(
            JSON.stringify({
              items: [],
              error: err?.message || 'Error cargando noticias en desarrollo',
              updatedAt: new Date().toISOString(),
            })
          );
        }
      });
    },
  };
}

function localTurnstileApiPlugin(mode) {
  return {
    name: 'local-turnstile-api',
    configureServer(server) {
      server.middlewares.use('/api/verify-turnstile', async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Content-Type', 'application/json; charset=utf-8');

        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end(JSON.stringify({ ok: false, error: 'Método no permitido' }));
          return;
        }

        try {
          const chunks = [];
          let total = 0;
          for await (const chunk of req) {
            total += chunk.length;
            if (total > 16 * 1024) {
              res.statusCode = 400;
              res.end(JSON.stringify({ ok: false, error: 'Cuerpo demasiado grande.' }));
              return;
            }
            chunks.push(chunk);
          }

          const rawBody = chunks.length > 0 ? Buffer.concat(chunks).toString('utf8') : '{}';
          const parsedBody = JSON.parse(rawBody);
          const env = loadEnv(mode, process.cwd(), '');
          const xff = req.headers['x-forwarded-for'];
          const remoteIp =
            typeof xff === 'string' && xff.trim()
              ? xff.split(',')[0].trim()
              : req.socket?.remoteAddress || '';

          const result = await verifyTurnstileToken({
            token: parsedBody?.token,
            remoteIp,
            secretKey: env.TURNSTILE_SECRET_KEY,
            isProduction: false,
          });

          res.statusCode = result.status;
          res.end(JSON.stringify(result));
        } catch {
          res.statusCode = 400;
          res.end(JSON.stringify({ ok: false, error: 'Cuerpo de solicitud inválido.' }));
        }
      });
    },
  };
}

function localInterpretarControlesApiPlugin(mode) {
  return {
    name: 'local-interpretar-controles-api',
    configureServer(server) {
      server.middlewares.use('/api/interpretar-controles', async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Content-Type', 'application/json; charset=utf-8');

        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end(JSON.stringify({ error: 'Método no permitido' }));
          return;
        }

        try {
          const chunks = [];
          let total = 0;
          for await (const chunk of req) {
            total += chunk.length;
            if (total > 16 * 1024) {
              res.statusCode = 400;
              res.end(JSON.stringify({ error: 'Cuerpo demasiado grande.' }));
              return;
            }
            chunks.push(chunk);
          }

          const rawBody = chunks.length > 0 ? Buffer.concat(chunks).toString('utf8') : '{}';
          const parsedBody = JSON.parse(rawBody);
          const env = loadEnv(mode, process.cwd(), '');
          const authHeader = req.headers?.authorization || '';
          const accessToken =
            typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')
              ? authHeader.slice(7).trim()
              : '';

          const result = await interpretControlsRequest({
            rawText: parsedBody?.rawText,
            accessToken,
            env: { ...env, ...process.env },
          });

          res.statusCode = result.status;
          res.end(JSON.stringify(result.body));
        } catch {
          res.statusCode = 400;
          res.end(JSON.stringify({ error: 'Cuerpo de solicitud inválido.' }));
        }
      });
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    validateEnvPlugin(mode),
    localNoticiasApiPlugin(),
    localTurnstileApiPlugin(mode),
    localInterpretarControlesApiPlugin(mode),
  ],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'vendor-supabase',
              test: /@supabase/,
            },
            {
              name: 'vendor-react',
              test: /node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/,
            },
          ],
        },
      },
    },
  },
}));
