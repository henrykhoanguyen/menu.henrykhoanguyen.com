-- Recipe steps and reference links on dishes.
--
-- Both are JSON arrays so a dish stays one row:
--   steps: ["Toast the rice", "Add stock a ladle at a time", ...]   (<= 30, <= 500 chars each)
--   links: [{ "label": "Grandma's card", "url": "https://..." }, ...] (<= 10, http/https only)
-- The app validates contents; the CHECKs only keep the columns parseable.
-- notes and source_url stay as they were for older clients.

ALTER TABLE dishes ADD COLUMN steps TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(steps));
ALTER TABLE dishes ADD COLUMN links TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(links));

-- Photo limits count a dish's photos by kind on every upload.
CREATE INDEX photos_dish_kind ON photos (dish_id, kind);
