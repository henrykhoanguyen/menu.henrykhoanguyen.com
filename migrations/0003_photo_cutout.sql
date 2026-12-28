-- Cutout flag on photos.
--
-- A cutout is a food photo with its background removed in the browser (a
-- transparent PNG/WebP). Clients render cutouts on top of the plate instead of
-- clipping them to the plate's well. Existing photos are ordinary photos.

ALTER TABLE photos ADD COLUMN is_cutout INTEGER NOT NULL DEFAULT 0 CHECK (is_cutout IN (0, 1));
