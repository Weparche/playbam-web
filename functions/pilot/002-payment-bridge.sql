ALTER TABLE pilot_bookings ADD COLUMN checkout_ref TEXT;
ALTER TABLE pilot_bookings ADD COLUMN payment_ref TEXT;
CREATE UNIQUE INDEX pilot_booking_checkout_ref ON pilot_bookings(checkout_ref) WHERE checkout_ref IS NOT NULL;
CREATE UNIQUE INDEX pilot_booking_payment_ref ON pilot_bookings(payment_ref) WHERE payment_ref IS NOT NULL;
CREATE TABLE pilot_payment_reviews (
  booking_id TEXT PRIMARY KEY REFERENCES pilot_bookings(id),
  reference TEXT, reason TEXT NOT NULL, recorded_at INTEGER NOT NULL
);
