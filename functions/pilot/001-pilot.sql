PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS pilot_venues (
  id TEXT PRIMARY KEY, slug TEXT UNIQUE NOT NULL, name TEXT NOT NULL, address TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1))
);
CREATE TABLE IF NOT EXISTS pilot_members (
  id TEXT PRIMARY KEY, venue_id TEXT NOT NULL REFERENCES pilot_venues(id),
  name TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('owner','staff')),
  access_hash TEXT NOT NULL UNIQUE, active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  UNIQUE(venue_id,id)
);
CREATE TABLE IF NOT EXISTS pilot_sessions (
  hash TEXT PRIMARY KEY, member_id TEXT NOT NULL REFERENCES pilot_members(id),
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS pilot_packages (
  id TEXT PRIMARY KEY, venue_id TEXT NOT NULL REFERENCES pilot_venues(id),
  name TEXT NOT NULL, duration_min INTEGER NOT NULL CHECK(duration_min BETWEEN 30 AND 300),
  base_cents INTEGER NOT NULL CHECK(base_cents>=0), included_guests INTEGER NOT NULL CHECK(included_guests>0),
  extra_guest_cents INTEGER NOT NULL CHECK(extra_guest_cents>=0),
  deposit_cents INTEGER NOT NULL CHECK(deposit_cents>=0 AND deposit_cents<=base_cents),
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1))
);
CREATE TABLE IF NOT EXISTS pilot_addons (
  id TEXT PRIMARY KEY, venue_id TEXT NOT NULL REFERENCES pilot_venues(id),
  name TEXT NOT NULL, cents INTEGER NOT NULL CHECK(cents>=0),
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1))
);
CREATE TABLE IF NOT EXISTS pilot_slots (
  id TEXT PRIMARY KEY, venue_id TEXT NOT NULL REFERENCES pilot_venues(id),
  room TEXT NOT NULL, starts_at INTEGER NOT NULL, ends_at INTEGER NOT NULL, occupied_until INTEGER NOT NULL,
  capacity INTEGER NOT NULL CHECK(capacity>0), active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  CHECK(starts_at<ends_at AND ends_at<=occupied_until), UNIQUE(venue_id,id)
);
CREATE INDEX IF NOT EXISTS pilot_slots_by_venue_time ON pilot_slots(venue_id,starts_at);
-- Separate packages may offer alternative slots. The atomic hold checks the actual
-- room interval (including cleanup), not just an exact slot ID.
CREATE TABLE IF NOT EXISTS pilot_bookings (
  id TEXT PRIMARY KEY, venue_id TEXT NOT NULL REFERENCES pilot_venues(id), slot_id TEXT NOT NULL,
  package_name TEXT NOT NULL, addons_json TEXT NOT NULL,
  guardian_name TEXT NOT NULL, guardian_email TEXT NOT NULL, celebrant TEXT NOT NULL,
  guest_count INTEGER NOT NULL CHECK(guest_count>0),
  total_cents INTEGER NOT NULL, deposit_cents INTEGER NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('held','confirmed','expired','cancelled')),
  payment_state TEXT NOT NULL DEFAULT 'unpaid' CHECK(payment_state IN ('unpaid','settled')),
  hold_until INTEGER NOT NULL, created_at INTEGER NOT NULL, receipt_hash TEXT NOT NULL UNIQUE,
  assigned_member TEXT, prepared INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY(venue_id,slot_id) REFERENCES pilot_slots(venue_id,id),
  FOREIGN KEY(venue_id,assigned_member) REFERENCES pilot_members(venue_id,id),
  CHECK(payment_state <> 'settled' OR state = 'confirmed')
);
CREATE INDEX IF NOT EXISTS pilot_bookings_active ON pilot_bookings(venue_id,state,hold_until);
CREATE TRIGGER IF NOT EXISTS pilot_reject_overlapping_booking
BEFORE INSERT ON pilot_bookings WHEN NEW.state IN ('held','confirmed') AND EXISTS (
  SELECT 1 FROM pilot_bookings b
  JOIN pilot_slots a ON a.id=b.slot_id
  JOIN pilot_slots n ON n.id=NEW.slot_id
  WHERE b.venue_id=NEW.venue_id AND a.room=n.room
    AND a.starts_at<n.occupied_until AND n.starts_at<a.occupied_until
    AND (b.state='confirmed' OR (b.state='held' AND b.hold_until>NEW.created_at))
)
BEGIN SELECT RAISE(IGNORE); END;
