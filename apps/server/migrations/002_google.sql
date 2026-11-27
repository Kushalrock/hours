-- Google Calendar sync state. Server only: never synced or exported.
-- Refresh tokens live encrypted in `secrets` (kind 'google_refresh', key = calendar_account id).

-- One row per connected Google account (matches a calendar_account record).
CREATE TABLE google_accounts (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL,
  email TEXT NOT NULL,
  -- Time zone of the account's primary calendar. Task dates and times are read and written in it.
  time_zone TEXT NOT NULL DEFAULT 'UTC',
  calendars_checked_at TIMESTAMPTZ,
  PRIMARY KEY (user_id, account_id)
);

-- Incremental sync token and push channel per calendar record.
CREATE TABLE google_calendar_state (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  calendar_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  google_id TEXT NOT NULL,
  sync_token TEXT,
  channel_id TEXT,
  channel_resource_id TEXT,
  channel_expires_at TIMESTAMPTZ,
  PRIMARY KEY (user_id, calendar_id)
);
CREATE INDEX google_calendar_state_channel ON google_calendar_state(channel_id);

-- Events Hours created for tasks. `snapshot` is what was last written to (or read from) Google,
-- used to tell which side changed. Only events listed here are ever edited by Hours.
CREATE TABLE google_task_events (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  task_id TEXT NOT NULL,
  calendar_id TEXT NOT NULL,
  google_event_id TEXT NOT NULL,
  snapshot JSONB NOT NULL,
  PRIMARY KEY (user_id, task_id)
);
CREATE INDEX google_task_events_event ON google_task_events(user_id, calendar_id, google_event_id);

ALTER TABLE google_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE google_accounts FORCE ROW LEVEL SECURITY;
CREATE POLICY google_accounts_owner ON google_accounts
  USING (user_id = current_setting('app.user_id', true))
  WITH CHECK (user_id = current_setting('app.user_id', true));

ALTER TABLE google_calendar_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE google_calendar_state FORCE ROW LEVEL SECURITY;
CREATE POLICY google_calendar_state_owner ON google_calendar_state
  USING (user_id = current_setting('app.user_id', true))
  WITH CHECK (user_id = current_setting('app.user_id', true));

ALTER TABLE google_task_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE google_task_events FORCE ROW LEVEL SECURITY;
CREATE POLICY google_task_events_owner ON google_task_events
  USING (user_id = current_setting('app.user_id', true))
  WITH CHECK (user_id = current_setting('app.user_id', true));
