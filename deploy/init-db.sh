#!/bin/sh
# Creates the app role as a normal (non-superuser) role so Postgres row-level security applies to it.
set -e
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<EOSQL
CREATE ROLE hours LOGIN PASSWORD '${HOURS_DB_PASSWORD}' NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB;
CREATE DATABASE hours OWNER hours;
EOSQL
