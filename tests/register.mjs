// Loaded before every test file (node --import ./tests/register.mjs).
import { register } from "node:module";

// lib/db refuses to load without a DATABASE_URL. Unit tests never connect, so a placeholder does;
// the database tests run only when TEST_DATABASE_URL points at a migrated, throwaway database.
if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL ??= "postgres://test:test@127.0.0.1:1/test";
process.env.AUTH_SECRET ??= "test-secret-test-secret-test-secret-0000";

register("./loader.mjs", import.meta.url);
