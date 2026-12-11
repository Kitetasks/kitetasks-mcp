// Responses for the pages a person sees. None is ever cached: each carries a one-time handle,
// an outcome for one person, or an error about one attempt.

export const html = (body: string, status: number, headers = new Headers()) => {
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Cache-Control', 'no-store');
  return new Response(body, { status, headers });
};

export const redirect = (location: string, headers: Headers) => {
  headers.set('Location', location);
  return new Response(null, { status: 302, headers });
};
