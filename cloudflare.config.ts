// adapter-cloudflare reads this file rather than wrangler.toml. It is derived
// from wrangler.toml, which stays the one place the Worker is configured:
// `wrangler deploy`, `wrangler dev` and the D1 migrations all use that.

import { unstable_readConfig } from 'wrangler';

const config = unstable_readConfig({ config: 'wrangler.toml' });

export default {
	worker: {
		name: config.name,
		compatibilityDate: config.compatibility_date,
		compatibilityFlags: config.compatibility_flags,
		workersDev: config.workers_dev,
		previewUrls: config.preview_urls,
		env: Object.fromEntries([
			...config.d1_databases.map((db) => [
				db.binding,
				{ type: 'd1', name: db.database_name, id: db.database_id }
			]),
			...config.r2_buckets.map((r2) => [r2.binding, { type: 'r2', name: r2.bucket_name }])
		])
	}
};
