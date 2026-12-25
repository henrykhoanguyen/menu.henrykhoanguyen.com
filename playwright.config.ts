import { defineConfig, devices } from '@playwright/test';

export const AUTH_STATE = 'tests/e2e/.auth/member.json';

export default defineConfig({
	testDir: 'tests/e2e',
	forbidOnly: !!process.env.CI,
	retries: process.env.CI ? 1 : 0,
	reporter: process.env.CI ? 'list' : 'html',
	use: {
		baseURL: 'http://localhost:4173',
		trace: 'on-first-retry'
	},
	projects: [
		// Signs in (or sets up the household on a fresh database) once.
		{ name: 'setup', testMatch: /auth\.setup\.ts/ },
		{
			name: 'chromium',
			use: { ...devices['Desktop Chrome'], storageState: AUTH_STATE },
			dependencies: ['setup']
		}
	],
	webServer: {
		// `vite preview` emulates the D1 binding with local state in .wrangler/,
		// so apply the migrations there first.
		command: 'npm run build && npm run db:migrate:local && npm run preview -- --port 4173',
		port: 4173,
		reuseExistingServer: !process.env.CI,
		timeout: 180_000
	}
});
