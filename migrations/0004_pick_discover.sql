-- Pick discovery: likes, promotions to the menu, and shopping list checkoffs.
--
-- post_id names an entry in the curated catalog (DISCOVER_POSTS in
-- src/lib/discover.ts), which lives in code, so it has no FK. item_key is an
-- ingredient as cleanTag() stores it.

CREATE TABLE pick_likes (
	household_id TEXT NOT NULL REFERENCES households (id) ON DELETE CASCADE,
	post_id TEXT NOT NULL,
	user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
	created_at TEXT NOT NULL,
	PRIMARY KEY (household_id, post_id, user_id)
);

CREATE INDEX pick_likes_household_post ON pick_likes (household_id, post_id);

-- One dish per post and household. Deleting the dish lets the post be promoted again.
CREATE TABLE pick_promotions (
	household_id TEXT NOT NULL REFERENCES households (id) ON DELETE CASCADE,
	post_id TEXT NOT NULL,
	dish_id TEXT NOT NULL REFERENCES dishes (id) ON DELETE CASCADE,
	promoted_by TEXT REFERENCES users (id) ON DELETE SET NULL,
	created_at TEXT NOT NULL,
	PRIMARY KEY (household_id, post_id)
);

CREATE TABLE pick_shop_checks (
	household_id TEXT NOT NULL REFERENCES households (id) ON DELETE CASCADE,
	item_key TEXT NOT NULL,
	checked INTEGER NOT NULL DEFAULT 1 CHECK (checked IN (0, 1)),
	updated_at TEXT NOT NULL,
	PRIMARY KEY (household_id, item_key)
);
