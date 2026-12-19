-- ============================================================
-- MeteorPay — SQLite schema
-- All money is stored as integers in minor units:
--   INR  -> paise        (₹1.00      = 100)
--   USDT -> micro-USDT   (1.000000   = 1000000)
-- ============================================================

PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

-- ---------------- users ----------------
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  public_id     TEXT    NOT NULL UNIQUE,
  phone         TEXT    NOT NULL UNIQUE,
  email         TEXT,
  name          TEXT    NOT NULL,
  password_hash TEXT    NOT NULL,
  role          TEXT    NOT NULL DEFAULT 'user',      -- user | support | finance | admin
  status        TEXT    NOT NULL DEFAULT 'active',    -- active | frozen
  vip           INTEGER NOT NULL DEFAULT 1,
  invite_code   TEXT    NOT NULL UNIQUE,
  referred_by   INTEGER REFERENCES users(id),
  kyc_status    TEXT    NOT NULL DEFAULT 'none',      -- none | pending | approved | rejected
  kyc_note      TEXT,
  created_at    INTEGER NOT NULL,
  last_login_at INTEGER,
  status_reason TEXT,                -- why the account was frozen/closed
  limits        TEXT                 -- per-user overrides, JSON
);
CREATE INDEX IF NOT EXISTS idx_users_referred ON users(referred_by);
CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);

CREATE TABLE IF NOT EXISTS kyc_documents (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  kind       TEXT    NOT NULL,          -- pan | aadhaar | selfie | address
  file_name  TEXT,
  data_url   TEXT,
  status     TEXT    NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id         TEXT    PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  device     TEXT,
  ip         TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

-- Self-service password reset requests. The customer chooses the new password
-- in the app; nothing changes until a back-office admin approves the request.
CREATE TABLE IF NOT EXISTS password_resets (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER NOT NULL REFERENCES users(id),
  password_hash TEXT    NOT NULL,
  status        TEXT    NOT NULL DEFAULT 'pending',  -- pending | approved | rejected
  created_at    INTEGER NOT NULL,
  decided_at    INTEGER,
  decided_by    TEXT
);
CREATE INDEX IF NOT EXISTS idx_password_resets_status ON password_resets(status, created_at);

CREATE TABLE IF NOT EXISTS user_notes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  author     TEXT    NOT NULL,       -- public id of the staff member
  body       TEXT    NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_user_notes_user ON user_notes(user_id);

-- ---------------- double-entry ledger ----------------
CREATE TABLE IF NOT EXISTS accounts (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  code     TEXT    NOT NULL UNIQUE,
  kind     TEXT    NOT NULL,        -- asset | liability | revenue | expense | equity
  currency TEXT    NOT NULL,        -- INR | USDT
  user_id  INTEGER REFERENCES users(id),
  label    TEXT
);

CREATE TABLE IF NOT EXISTS journals (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  ref        TEXT    NOT NULL,
  kind       TEXT    NOT NULL,
  memo       TEXT,
  order_id   INTEGER,
  created_by TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_journals_order ON journals(order_id);
CREATE INDEX IF NOT EXISTS idx_journals_kind ON journals(kind);

CREATE TABLE IF NOT EXISTS postings (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  journal_id INTEGER NOT NULL REFERENCES journals(id) ON DELETE CASCADE,
  account_id INTEGER NOT NULL REFERENCES accounts(id),
  amount     INTEGER NOT NULL,   -- signed: debit +, credit -
  currency   TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_postings_account ON postings(account_id);
CREATE INDEX IF NOT EXISTS idx_postings_journal ON postings(journal_id);

-- ---------------- orders ----------------
CREATE TABLE IF NOT EXISTS orders (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  public_id    TEXT    NOT NULL UNIQUE,
  user_id      INTEGER NOT NULL REFERENCES users(id),
  type         TEXT    NOT NULL,   -- buy | sell | recharge | withdraw
  status       TEXT    NOT NULL,   -- awaiting_payment | under_review | pending | processing | completed | rejected | expired
  amount       INTEGER NOT NULL,   -- requested amount, minor units of `currency`
  currency     TEXT    NOT NULL,   -- INR | USDT
  credit       INTEGER NOT NULL DEFAULT 0, -- RP credited (buy), USDT credited (recharge)
  fee          INTEGER NOT NULL DEFAULT 0,
  net          INTEGER NOT NULL DEFAULT 0,
  rate         INTEGER NOT NULL DEFAULT 0, -- paise per USDT locked at order time
  method       TEXT,
  utr          TEXT,
  payout_ref   TEXT,
  note         TEXT,
  meta         TEXT,
  hold         INTEGER NOT NULL DEFAULT 0, -- 1 = never auto-settled (manual hold)
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL,
  completed_at INTEGER,
  reviewed_by  TEXT
);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
-- One live order per UTR. Rejected orders drop out of the index so a corrected
-- resubmission with the same reference is allowed (guardUtr checks the same rule).
-- The new index has a new name so this file stays cheap to re-run on every boot:
-- the DROP succeeds once, the CREATE is a no-op after that.
DROP INDEX IF EXISTS idx_orders_utr;
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_utr_live ON orders(utr) WHERE utr IS NOT NULL AND status <> 'rejected';

-- Payment screenshots live here, outside `orders`, so order lists and app
-- snapshots stay small. Only the admin order-detail endpoint reads data_url.
CREATE TABLE IF NOT EXISTS order_proofs (
  order_id   INTEGER PRIMARY KEY REFERENCES orders(id),
  data_url   TEXT    NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS commissions (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      INTEGER NOT NULL REFERENCES users(id),   -- earner
  from_user_id INTEGER NOT NULL REFERENCES users(id),   -- trader
  order_id     INTEGER REFERENCES orders(id),
  level        INTEGER NOT NULL,
  amount       INTEGER NOT NULL,
  created_at   INTEGER NOT NULL,
  UNIQUE(order_id, user_id, level)
);
CREATE INDEX IF NOT EXISTS idx_commissions_user ON commissions(user_id);

-- ---------------- payout methods ----------------
CREATE TABLE IF NOT EXISTS cards (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  kind       TEXT    NOT NULL,     -- bank | upi
  bank       TEXT,
  holder     TEXT,
  number     TEXT,                 -- last 4 only
  account_no TEXT,                 -- full bank account number (admin payout)
  ifsc       TEXT,
  upi        TEXT,
  status     TEXT    NOT NULL DEFAULT 'active',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cards_user ON cards(user_id);

-- ---------------- notifications / rewards ----------------
CREATE TABLE IF NOT EXISTS notifications (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  title      TEXT    NOT NULL,
  body       TEXT    NOT NULL,
  type       TEXT    NOT NULL DEFAULT 'info',
  read       INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS reward_claims (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  kind       TEXT    NOT NULL,      -- newcomer | invite
  slot       INTEGER NOT NULL,
  amount     INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE(user_id, kind, slot)
);

-- ---------------- support ----------------
CREATE TABLE IF NOT EXISTS support_tickets (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  subject    TEXT,
  status     TEXT    NOT NULL DEFAULT 'open',  -- open | pending | closed
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS support_messages (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id  INTEGER NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  sender     TEXT    NOT NULL,   -- user | bot | agent
  body       TEXT    NOT NULL,
  created_at INTEGER NOT NULL
);

-- ---------------- platform ----------------
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  actor      TEXT,
  action     TEXT NOT NULL,
  target     TEXT,
  detail     TEXT,
  ip         TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at DESC);

CREATE TABLE IF NOT EXISTS adjustments (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      INTEGER NOT NULL REFERENCES users(id),
  currency     TEXT    NOT NULL,
  amount       INTEGER NOT NULL,   -- signed, minor units
  reason       TEXT    NOT NULL,
  status       TEXT    NOT NULL DEFAULT 'pending', -- pending | approved | rejected
  requested_by TEXT    NOT NULL,
  approved_by  TEXT,
  created_at   INTEGER NOT NULL,
  decided_at   INTEGER
);

CREATE TABLE IF NOT EXISTS idempotency (
  key        TEXT    PRIMARY KEY,
  user_id    INTEGER,
  response   TEXT    NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS user_settings (
  user_id     INTEGER PRIMARY KEY REFERENCES users(id),
  notifications INTEGER NOT NULL DEFAULT 1,
  promo         INTEGER NOT NULL DEFAULT 1,
  hide_balance  INTEGER NOT NULL DEFAULT 0,
  biometric     INTEGER NOT NULL DEFAULT 0,
  language      TEXT    NOT NULL DEFAULT 'English'
);
