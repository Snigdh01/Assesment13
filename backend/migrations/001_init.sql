-- PropertySphere schema v1. PostgreSQL is the system of record.
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE CHECK (email = lower(email)),
  password_hash text NOT NULL,
  name text NOT NULL,
  role text NOT NULL CHECK (role IN ('owner','broker','prospective_tenant','active_tenant','facility_manager','admin')),
  token_version int NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE refresh_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  family_id uuid NOT NULL,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX refresh_tokens_user_idx ON refresh_tokens(user_id);

CREATE TABLE properties (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users(id),
  name text NOT NULL,
  address_line text NOT NULL,
  city text NOT NULL,
  state text,
  postal_code text,
  latitude numeric(9,6) CHECK (latitude BETWEEN -90 AND 90),
  longitude numeric(9,6) CHECK (longitude BETWEEN -180 AND 180),
  description text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX properties_owner_idx ON properties(owner_id);
CREATE INDEX properties_city_idx ON properties(lower(city));
CREATE INDEX properties_geo_idx ON properties(latitude, longitude);

CREATE TABLE property_staff (
  property_id uuid NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id),
  staff_role text NOT NULL CHECK (staff_role IN ('broker','facility_manager')),
  PRIMARY KEY (property_id, user_id)
);

CREATE TABLE units (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id uuid NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  unit_number text NOT NULL,
  bedrooms int NOT NULL CHECK (bedrooms >= 0),
  bathrooms numeric(3,1) NOT NULL CHECK (bathrooms >= 0),
  area_sqft int CHECK (area_sqft > 0),
  monthly_rent numeric(12,2) NOT NULL CHECK (monthly_rent > 0),
  status text NOT NULL DEFAULT 'vacant' CHECK (status IN ('vacant','occupied','maintenance')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, unit_number)
);

CREATE TABLE listings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  unit_id uuid NOT NULL REFERENCES units(id) ON DELETE CASCADE,
  title text NOT NULL,
  description text,
  asking_rent numeric(12,2) NOT NULL CHECK (asking_rent > 0),
  available_from date NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','closed')),
  created_by uuid NOT NULL REFERENCES users(id),
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- at most one open (draft/published) listing per unit
CREATE UNIQUE INDEX listings_one_open_per_unit ON listings(unit_id) WHERE status IN ('draft','published');
CREATE INDEX listings_status_idx ON listings(status, asking_rent);

CREATE TABLE listing_history (
  id bigserial PRIMARY KEY,
  listing_id uuid NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  from_status text,
  to_status text NOT NULL,
  changed_by uuid REFERENCES users(id),
  changed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE inquiries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id uuid NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  prospect_id uuid NOT NULL REFERENCES users(id),
  message text NOT NULL,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','contacted','closed')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX inquiries_listing_idx ON inquiries(listing_id);

CREATE TABLE visits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id uuid NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  prospect_id uuid NOT NULL REFERENCES users(id),
  scheduled_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','confirmed','cancelled','completed')),
  created_at timestamptz NOT NULL DEFAULT now()
);
-- no double booking of the same slot for a listing
CREATE UNIQUE INDEX visits_slot_unique ON visits(listing_id, scheduled_at) WHERE status IN ('requested','confirmed');

CREATE TABLE applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id uuid NOT NULL REFERENCES listings(id),
  unit_id uuid NOT NULL REFERENCES units(id),
  applicant_id uuid NOT NULL REFERENCES users(id),
  desired_start date NOT NULL,
  term_months int NOT NULL CHECK (term_months BETWEEN 1 AND 60),
  monthly_income numeric(12,2) CHECK (monthly_income >= 0),
  note text,
  status text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','approved','rejected','withdrawn','converted')),
  idempotency_key text,
  reviewed_by uuid REFERENCES users(id),
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- duplicate-application guard: one live application per applicant per unit
CREATE UNIQUE INDEX applications_one_live ON applications(applicant_id, unit_id) WHERE status IN ('submitted','approved');
CREATE UNIQUE INDEX applications_idem ON applications(applicant_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX applications_unit_idx ON applications(unit_id);

CREATE TABLE leases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  unit_id uuid NOT NULL REFERENCES units(id),
  application_id uuid UNIQUE REFERENCES applications(id),
  renewed_from uuid REFERENCES leases(id),
  tenant_id uuid NOT NULL REFERENCES users(id),
  start_date date NOT NULL,
  term_months int NOT NULL CHECK (term_months BETWEEN 1 AND 60),
  end_date date NOT NULL,
  monthly_rent numeric(12,2) NOT NULL CHECK (monthly_rent > 0),
  deposit_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (deposit_amount >= 0),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending_signature','active','terminated','expired')),
  esign_envelope_id text,
  signed_at timestamptz,
  activated_at timestamptz,
  terminated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date > start_date),
  -- Domain invariant: a unit can never have overlapping ACTIVE leases. Enforced by the database, not just the API.
  CONSTRAINT leases_no_overlap_active EXCLUDE USING gist (
    unit_id WITH =, daterange(start_date, end_date, '[]') WITH &&
  ) WHERE (status = 'active')
);
CREATE INDEX leases_tenant_idx ON leases(tenant_id);
CREATE INDEX leases_unit_idx ON leases(unit_id, status);

CREATE TABLE lease_occupants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lease_id uuid NOT NULL REFERENCES leases(id) ON DELETE CASCADE,
  full_name text NOT NULL,
  relationship text
);

CREATE TABLE rent_schedule (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lease_id uuid NOT NULL REFERENCES leases(id) ON DELETE CASCADE,
  due_date date NOT NULL,
  amount_due numeric(12,2) NOT NULL CHECK (amount_due > 0),
  paid_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','partial','paid','overdue','cancelled')),
  paid_at timestamptz,
  UNIQUE (lease_id, due_date)
);
CREATE INDEX rent_due_idx ON rent_schedule(due_date, status);

CREATE TABLE deposits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lease_id uuid NOT NULL UNIQUE REFERENCES leases(id) ON DELETE CASCADE,
  amount numeric(12,2) NOT NULL CHECK (amount >= 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','held','refunded','partially_refunded','forfeited')),
  refunded_amount numeric(12,2) NOT NULL DEFAULT 0,
  deductions jsonb NOT NULL DEFAULT '[]',
  settled_at timestamptz
);

CREATE TABLE payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  lease_id uuid NOT NULL REFERENCES leases(id),
  kind text NOT NULL CHECK (kind IN ('rent','deposit')),
  rent_schedule_id uuid REFERENCES rent_schedule(id),
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  provider_ref text NOT NULL UNIQUE,
  idempotency_key text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','succeeded','failed','mismatch','rejected_overpay')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, idempotency_key)
);

CREATE TABLE webhook_events (
  source text NOT NULL,
  event_id text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (source, event_id)
);

CREATE TABLE maintenance_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  unit_id uuid NOT NULL REFERENCES units(id),
  lease_id uuid REFERENCES leases(id),
  requester_id uuid NOT NULL REFERENCES users(id),
  title text NOT NULL,
  description text NOT NULL,
  priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high','urgent')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','assigned','in_progress','resolved','closed','cancelled')),
  assigned_to uuid REFERENCES users(id),
  cost numeric(12,2) CHECK (cost >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX maintenance_unit_idx ON maintenance_requests(unit_id, status);

CREATE TABLE documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('lease_agreement','id_proof','receipt','maintenance_photo','other')),
  lease_id uuid REFERENCES leases(id),
  maintenance_id uuid REFERENCES maintenance_requests(id),
  property_id uuid NOT NULL REFERENCES properties(id),
  uploaded_by uuid NOT NULL REFERENCES users(id),
  filename text NOT NULL,
  mime_type text NOT NULL,
  size_bytes int NOT NULL,
  storage_key text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE notifications (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id),
  type text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','failed')),
  attempts int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);
CREATE INDEX notifications_pending_idx ON notifications(status) WHERE status = 'pending';

CREATE TABLE audit_log (
  id bigserial PRIMARY KEY,
  actor_id uuid,
  action text NOT NULL,
  entity text NOT NULL,
  entity_id text,
  detail jsonb NOT NULL DEFAULT '{}',
  request_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_entity_idx ON audit_log(entity, entity_id);

CREATE TABLE failed_jobs (
  id bigserial PRIMARY KEY,
  job_name text NOT NULL,
  error text NOT NULL,
  attempts int NOT NULL,
  failed_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);
