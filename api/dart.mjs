const ALLOWED_ENDPOINTS = new Set(['list.json', 'estkRs.json']);
const UPSTREAM_TIMEOUT_MS = 25000;

export async function GET(request) {
  const proxySecret = (process.env.DART_PROXY_SECRET || '').trim();
  const reqSecret = (request.headers.get('x-proxy-secret') || '').trim();

  if (!proxySecret || reqSecret !== proxySecret) {
    return Response.json(
      { status: '901', message: 'Unauthorized proxy request' },
      { status: 401 }
    );
  }

  const dartApiKey = (process.env.OPENDART_API_KEY || '').trim();
  if (!dartApiKey) {
    return Response.json(
      { status: '902', message: 'OPENDART_API_KEY is not configured' },
      { status: 500 }
    );
  }

  const incomingUrl = new URL(request.url);
  const endpoint = (incomingUrl.searchParams.get('endpoint') || '').trim();

  if (!ALLOWED_ENDPOINTS.has(endpoint)) {
    return Response.json(
      { status: '903', message: 'Unsupported endpoint' },
      { status: 400 }
    );
  }

  const targetUrl = new URL(`https://opendart.fss.or.kr/api/${endpoint}`);
  targetUrl.searchParams.set('crtfc_key', dartApiKey);

  for (const [key, value] of incomingUrl.searchParams.entries()) {
    if (key === 'endpoint' || key === 'crtfc_key') continue;
    targetUrl.searchParams.set(key, value);
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);

  try {
    const upstream = await fetch(targetUrl.toString(), {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    const text = await upstream.text();

    return new Response(text, {
      status: upstream.status,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    const isTimeout = err && err.name === 'AbortError';
    return Response.json(
      {
        status: isTimeout ? '998' : '999',
        message: isTimeout
          ? 'Upstream OPENDART request timed out'
          : 'Upstream OPENDART fetch failed',
      },
      { status: isTimeout ? 504 : 502 }
    );
  } finally {
    clearTimeout(timeoutId);
  }
}
