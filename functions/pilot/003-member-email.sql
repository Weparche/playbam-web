ALTER TABLE pilot_members ADD COLUMN email TEXT COLLATE NOCASE;
CREATE UNIQUE INDEX pilot_member_email ON pilot_members(email) WHERE email IS NOT NULL;
