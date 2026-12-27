interface PagesEnv {
  API_ORIGIN?: string;
}

interface PagesFunctionContext {
  request: Request;
  env: PagesEnv;
}

/**
 * Cloudflare Pages Function reverse proxy: routes https://kalrion.in/api/*
 * directly to Google Cloud Run (env.API_ORIGIN) so HttpOnly; SameSite=Lax
 * session cookies remain strictly first-party with zero CORS complexity.
 */
export async function onRequest(context: PagesFunctionContext): Promise<Response> {
  const apiOrigin = context.env.API_ORIGIN?.trim().replace(/\/+$/, '');
  if (!apiOrigin) {
    return new Response(
      JSON.stringify({
        error: {
          code: 'API_NOT_CONFIGURED',
          message: 'Backend API origin is not configured yet.'
        }
      }),
      {
        status: 503,
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store'
        }
      }
    );
  }

  const incomingUrl = new URL(context.request.url);
  const targetUrl = `${apiOrigin}${incomingUrl.pathname}${incomingUrl.search}`;

  const headers = new Headers(context.request.headers);
  headers.set('x-forwarded-host', incomingUrl.host);
  headers.set('x-forwarded-proto', incomingUrl.protocol.replace(':', ''));
  const clientIp = context.request.headers.get('cf-connecting-ip');
  if (clientIp) {
    headers.set('x-forwarded-for', clientIp);
  }
  headers.delete('host');

  const method = context.request.method.toUpperCase();
  const hasBody = method !== 'GET' && method !== 'HEAD';

  try {
    const upstream = await fetch(targetUrl, {
      method,
      headers,
      body: hasBody ? context.request.body : undefined,
      redirect: 'manual'
    });

    const responseHeaders = new Headers(upstream.headers);
    responseHeaders.set('cache-control', 'no-store');

    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: responseHeaders
    });
  } catch {
    return new Response(
      JSON.stringify({
        error: {
          code: 'UPSTREAM_UNAVAILABLE',
          message: 'Unable to reach Kalrion API. Please try again shortly.'
        }
      }),
      {
        status: 502,
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store'
        }
      }
    );
  }
}
