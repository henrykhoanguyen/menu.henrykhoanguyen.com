import { expect, test as setup } from '@playwright/test';
import { AUTH_STATE } from '../../playwright.config';
import { E2E_OWNER } from './fixtures';

setup('sign in as the household owner', async ({ request }) => {
	const status = await (await request.get('/api/auth/status')).json();
	const res = status.needsSetup
		? await request.post('/api/auth/setup', { data: E2E_OWNER })
		: await request.post('/api/auth/login', {
				data: { email: E2E_OWNER.email, password: E2E_OWNER.password }
			});
	expect(
		res.ok(),
		'The local D1 already has a different owner. Delete .wrangler/state and rerun.'
	).toBe(true);
	await request.storageState({ path: AUTH_STATE });
});
