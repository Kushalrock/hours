-- Events now carry end_date (overnight and multi-day events). Forget incremental sync tokens so the
-- next sync re-reads every calendar in full and fills end_date on existing events.
UPDATE google_calendar_state SET sync_token = NULL;
