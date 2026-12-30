// Moves the built Worker to where wrangler.toml expects it. adapter-cloudflare
// writes it for the `cf` CLI under .cloudflare/output, and `wrangler deploy`
// (though not its --dry-run) refuses to run while that directory exists.

import { cpSync, rmSync } from 'node:fs';

const OUTPUT = '.cloudflare/output';
const DEST = '.svelte-kit/cloudflare';

rmSync(DEST, { recursive: true, force: true });
for (const part of ['bundle', 'assets']) {
	cpSync(`${OUTPUT}/v1/workers/default/${part}`, `${DEST}/${part}`, { recursive: true });
}
rmSync(OUTPUT, { recursive: true, force: true });
