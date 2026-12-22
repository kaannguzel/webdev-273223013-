CREATE TABLE IF NOT EXISTS bookings (
  id SERIAL PRIMARY KEY,
  workstation_id INTEGER NOT NULL REFERENCES workstations(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  start_time TIMESTAMPTZ NOT NULL,
  end_time TIMESTAMPTZ NOT NULL,
  CONSTRAINT check_time_order CHECK (end_time > start_time)
);

-- Idempotently add exclusion constraint if it doesn't already exist
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'exclude_overlapping_bookings'
  ) THEN
    ALTER TABLE bookings ADD CONSTRAINT exclude_overlapping_bookings EXCLUDE USING gist (
      workstation_id WITH =,
      tstzrange(start_time, end_time, '[)') WITH &&
    );
  END IF;
END $$;
