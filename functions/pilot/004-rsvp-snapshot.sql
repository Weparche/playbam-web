CREATE TABLE pilot_rsvp_snapshots (
  booking_id TEXT PRIMARY KEY REFERENCES pilot_bookings(id),
  invitation_id TEXT NOT NULL UNIQUE,
  attending_count INTEGER NOT NULL CHECK(attending_count>=0),
  response_count INTEGER NOT NULL CHECK(response_count>=attending_count),
  synced_at INTEGER NOT NULL
);
