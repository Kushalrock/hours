CREATE TABLE mcp_connections (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id text NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  can_propose boolean NOT NULL
);

CREATE TABLE mcp_proposals (
  id text PRIMARY KEY,
  connection_id text NOT NULL REFERENCES mcp_connections(id) ON DELETE CASCADE,
  request_id text NOT NULL,
  input jsonb NOT NULL,
  preview jsonb NOT NULL,
  result_id text,
  dismissed boolean NOT NULL DEFAULT false,
  UNIQUE(connection_id, request_id)
);
