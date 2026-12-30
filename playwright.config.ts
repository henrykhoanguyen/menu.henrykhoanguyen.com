import { defineConfig, devices } from '@playwright/test';

export const AUTH_STATE = 'tests/e2e/.auth/member.json';

const MOBILE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 800 };

const desktopChrome = devices['Desktop Chrome'];

// CI builds once before the E2E step; PLAYWRIGHT_SKIP_BUILD=1 serves that build.
const skipBuild = process.env.PLAYWRIGHT_SKIP_BUILD === '1';

export default defineConfig({
	testDir: 'tests/e2e',
	forbidOnly: !!process.env.CI,
	retries: process.env.CI ? 1 : 0,
	workers: process.env.CI ? 2 : undefined,
	timeout: process.env.CI ? 60_000 : 30_000,
	expect: {
		timeout: process.env.CI ? 10_000 : 5_000
	},
	reporter: process.env.CI ? 'list' : 'html',
	use: {
		baseURL: 'http://localhost:4173',
		trace: 'on-first-retry'
	},
	projects: [
		// Signs in (or sets up the household on a fresh database) once.
		{ name: 'setup', testMatch: /auth\.setup\.ts/ },
		// Every flow runs on a phone; the desktop browser only covers the audit,
		// where layout differences matter most.
		{
			name: 'mobile',
			testIgnore: /household\.spec\.ts/,
			use: {
				...desktopChrome,
				viewport: MOBILE,
				isMobile: true,
				hasTouch: true,
				storageState: AUTH_STATE
			},
			dependencies: ['setup']
		},
		{
			name: 'desktop',
			testMatch: /audit\.spec\.ts/,
			use: { ...desktopChrome, viewport: DESKTOP, storageState: AUTH_STATE },
			dependencies: ['setup']
		},
		// Household-wide settings (week start, name) are shared by every test, so
		// the specs that change them run one at a time.
		{
			name: 'household',
			testMatch: /household\.spec\.ts/,
			use: {
				...desktopChrome,
				viewport: MOBILE,
				isMobile: true,
				hasTouch: true,
				storageState: AUTH_STATE
			},
			dependencies: ['setup'],
			fullyParallel: false
		}
	],
	webServer: {
		// The preview is `wrangler dev` on the built Worker, with its local D1 state
		// in .wrangler/, so apply the migrations there first.
		command: skipBuild
			? 'npm run db:migrate:local && npm run preview -- --port 4173'
			: 'npm run build && npm run db:migrate:local && npm run preview -- --port 4173',
		port: 4173,
		reuseExistingServer: !process.env.CI,
		timeout: 180_000
	}
});
