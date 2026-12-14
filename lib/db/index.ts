import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "@/lib/db/schema";

const url = process.env.DATABASE_URL;

if (!url) {
  throw new Error("DATABASE_URL is not set");
}

// DB_POOL_MAX: staging keeps it at 2, since it shares the live Postgres (deploy/staging.sh).
const poolMax = Number(process.env.DB_POOL_MAX) || 10;
const client = postgres(url, { max: poolMax });

export const db = drizzle(client, { schema });
export type Database = typeof db;
