-- A stream can carry its own on-air cards.
--
-- The lower third and the full-screen card were set for the whole channel and
-- nowhere else. This column holds a stream's own pair of settings (the shape is
-- defined in lib/channel-breaks-shape.ts). NULL means "use the channel
-- settings", which is what every existing row does, so nothing on air changes
-- when this runs.
ALTER TABLE "streams" ADD COLUMN IF NOT EXISTS "on_air_settings" jsonb;
