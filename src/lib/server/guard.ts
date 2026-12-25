// Which routes the auth hook lets through while signed out.

/** API routes reachable while signed out; each enforces its own methods. */
const PUBLIC_API_PATHS = new Set([
	'/api/auth/status',
	'/api/auth/setup',
	'/api/auth/login',
	'/api/auth/logout',
	'/api/auth/register'
]);

/** Pages that need a signed-in household member, besides `/`. */
const APP_PAGES = ['/calendar', '/pick', '/recap', '/settings'];

export const isApi = (pathname: string) => pathname === '/api' || pathname.startsWith('/api/');

export function isPublicApi(method: string, pathname: string): boolean {
	if (PUBLIC_API_PATHS.has(pathname)) return true;
	// GET /api/invites/<code> checks an invite without consuming it.
	return method === 'GET' && /^\/api\/invites\/[^/]+$/.test(pathname);
}

export function isAppPage(pathname: string): boolean {
	return (
		pathname === '/' ||
		APP_PAGES.some((page) => pathname === page || pathname.startsWith(`${page}/`))
	);
}
