import {
  boolean,
  date,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const planEnum = pgEnum("plan", ["free", "pro"]);
export const pipelineKindEnum = pgEnum("pipeline_kind", ["sales", "onboarding"]);
export const stageKindEnum = pgEnum("stage_kind", ["open", "won", "lost", "done"]);
export const activityKindEnum = pgEnum("activity_kind", [
  "note",
  "stage_change",
  "created",
]);
export const automationTriggerEnum = pgEnum("automation_trigger", ["stage", "webhook"]);
export const mailDirectionEnum = pgEnum("mail_direction", ["in", "out"]);

export const workspaces = pgTable("workspaces", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  plan: planEnum("plan").notNull().default("free"),
  stripeCustomerId: text("stripe_customer_id").unique(),
  stripeSubscriptionId: text("stripe_subscription_id").unique(),
  subscriptionStatus: text("subscription_status"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  passwordChangedAt: timestamp("password_changed_at", { withTimezone: true }),
  /** When true, the sign-in cookie lasts only for this browser session. Default keeps you signed in. */
  secureMode: boolean("secure_mode").notNull().default(false),
  /** Unused since email verification was removed; kept for rollbacks. */
  emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
  workspaceId: uuid("workspace_id")
    .notNull()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

/** One import from the import page. Undoable for a day: see lib/import-undo.ts. */
export const imports = pgTable("imports", {
  id: uuid("id").primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id")
    .notNull()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  source: text("source").notNull(),
  summary: jsonb("summary").notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  /** When the last batch was written: anything changed after this was changed by someone else. */
  lastBatchAt: timestamp("last_batch_at", { withTimezone: true }),
  undoneAt: timestamp("undone_at", { withTimezone: true }),
  undoSummary: jsonb("undo_summary"),
  /** The board before this import replaced its stages with the file's, for undo. */
  boardBefore: jsonb("board_before").$type<BoardBefore>(),
});

/** A board's stages before an import laid it out: every stage then (id, name, position, kind). */
export type BoardBefore = { pipelineId: string; stages: { id: string; name: string; position: number; kind: "open" | "won" | "lost" | "done" }[] };

export const organizations = pgTable("organizations", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** The import that added this, while it can still be undone. */
  importId: uuid("import_id").references(() => imports.id, { onDelete: "set null" }),
  workspaceId: uuid("workspace_id")
    .notNull()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  domain: text("domain"),
  industry: text("industry"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const people = pgTable("people", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** The import that added this, while it can still be undone. */
  importId: uuid("import_id").references(() => imports.id, { onDelete: "set null" }),
  workspaceId: uuid("workspace_id")
    .notNull()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  organizationId: uuid("organization_id").references(() => organizations.id, {
    onDelete: "set null",
  }),
  name: text("name").notNull(),
  email: text("email"),
  phone: text("phone"),
  title: text("title"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const pipelines = pgTable("pipelines", {
  id: uuid("id").primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id")
    .notNull()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  kind: pipelineKindEnum("kind").notNull(),
  name: text("name").notNull(),
});

export const stages = pgTable("stages", {
  id: uuid("id").primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id")
    .notNull()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  pipelineId: uuid("pipeline_id")
    .notNull()
    .references(() => pipelines.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  position: integer("position").notNull(),
  kind: stageKindEnum("kind").notNull(),
  /** The import that created this stage, while it can still be undone. */
  importId: uuid("import_id").references(() => imports.id, { onDelete: "set null" }),
});

export const cards = pgTable("cards", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** The import that added this, while it can still be undone. */
  importId: uuid("import_id").references(() => imports.id, { onDelete: "set null" }),
  workspaceId: uuid("workspace_id")
    .notNull()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  pipelineId: uuid("pipeline_id")
    .notNull()
    .references(() => pipelines.id, { onDelete: "cascade" }),
  stageId: uuid("stage_id").notNull().references(() => stages.id),
  organizationId: uuid("organization_id")
    .notNull()
    .references(() => organizations.id),
  personId: uuid("person_id").references(() => people.id, { onDelete: "set null" }),
  title: text("title").notNull(),
  comment: text("comment"),
  valueCents: integer("value_cents"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const checklistItems = pgTable("checklist_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  cardId: uuid("card_id")
    .notNull()
    .references(() => cards.id, { onDelete: "cascade" }),
  label: text("label").notNull(),
  done: boolean("done").notNull().default(false),
  position: integer("position").notNull(),
});

export const activities = pgTable("activities", {
  id: uuid("id").primaryKey().defaultRandom(),
  importId: uuid("import_id").references(() => imports.id, { onDelete: "set null" }),
  workspaceId: uuid("workspace_id")
    .notNull()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  cardId: uuid("card_id").references(() => cards.id, { onDelete: "cascade" }),
  personId: uuid("person_id").references(() => people.id, { onDelete: "cascade" }),
  organizationId: uuid("organization_id").references(() => organizations.id, {
    onDelete: "cascade",
  }),
  kind: activityKindEnum("kind").notNull(),
  body: text("body").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const nextActions = pgTable("next_actions", {
  id: uuid("id").primaryKey().defaultRandom(),
  importId: uuid("import_id").references(() => imports.id, { onDelete: "set null" }),
  workspaceId: uuid("workspace_id")
    .notNull()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  cardId: uuid("card_id").references(() => cards.id, { onDelete: "cascade" }),
  personId: uuid("person_id").references(() => people.id, { onDelete: "cascade" }),
  organizationId: uuid("organization_id").references(() => organizations.id, {
    onDelete: "cascade",
  }),
  text: text("text").notNull(),
  dueOn: date("due_on").notNull(),
  done: boolean("done").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const automations = pgTable("automations", {
  id: uuid("id").primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id")
    .notNull()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  triggerKind: automationTriggerEnum("trigger_kind").notNull(),
  stageId: uuid("stage_id").references(() => stages.id, { onDelete: "set null" }),
  delayHours: integer("delay_hours").notNull().default(0),
  /** Null when the rule sends no letter. */
  subject: text("subject"),
  body: text("body"),
  moveToStageId: uuid("move_to_stage_id").references(() => stages.id, { onDelete: "set null" }),
  moveDelayHours: integer("move_delay_hours").notNull().default(0),
  /** Webhook rules: the stage a new card opens in. Null when the rule adds no card. */
  cardStageId: uuid("card_stage_id").references(() => stages.id, { onDelete: "set null" }),
  webhookTokenHash: text("webhook_token_hash").unique(),
  webhookTokenHint: text("webhook_token_hint"),
  /** Set while the rule is paused: it queues nothing new, and what it already queued waits. */
  pausedAt: timestamp("paused_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const scheduledSends = pgTable("scheduled_sends", {
  id: uuid("id").primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id")
    .notNull()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  automationId: uuid("automation_id")
    .notNull()
    .references(() => automations.id, { onDelete: "cascade" }),
  toAddress: text("to_address").notNull(),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  dueAt: timestamp("due_at", { withTimezone: true }).notNull(),
  claimedAt: timestamp("claimed_at", { withTimezone: true }),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  abandonedAt: timestamp("abandoned_at", { withTimezone: true }),
  attempts: integer("attempts").notNull().default(0),
  lastError: text("last_error"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const mailAccounts = pgTable("mail_accounts", {
  workspaceId: uuid("workspace_id")
    .primaryKey()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  host: text("host").notNull(),
  port: integer("port").notNull().default(587),
  username: text("username"),
  password: text("password").notNull().default(""),
  googleEmail: text("google_email"),
  googleRefreshToken: text("google_refresh_token"),
  microsoftEmail: text("microsoft_email"),
  microsoftRefreshToken: text("microsoft_refresh_token"),
  fromAddress: text("from_address").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const mcpTokens = pgTable("mcp_tokens", {
  workspaceId: uuid("workspace_id")
    .primaryKey()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const messages = pgTable("messages", {
  id: uuid("id").primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id")
    .notNull()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  direction: mailDirectionEnum("direction").notNull(),
  fromAddress: text("from_address").notNull(),
  toAddress: text("to_address").notNull(),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  personId: uuid("person_id").references(() => people.id, { onDelete: "set null" }),
  delivered: boolean("delivered").notNull().default(false),
  externalId: text("external_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  /** The files the letter carried (name, size in bytes, type). The files themselves are not kept. */
  attachments: jsonb("attachments").$type<LetterAttachment[]>().notNull().default([]),
}, (table) => [uniqueIndex("messages_workspace_external_id").on(table.workspaceId, table.externalId)]);

export type LetterAttachment = { name: string; size: number; type: string };

export const passwordResets = pgTable("password_resets", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const scheduledMoves = pgTable("scheduled_moves", {
  id: uuid("id").primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id")
    .notNull()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  automationId: uuid("automation_id")
    .notNull()
    .references(() => automations.id, { onDelete: "cascade" }),
  cardId: uuid("card_id")
    .notNull()
    .references(() => cards.id, { onDelete: "cascade" }),
  fromStageId: uuid("from_stage_id")
    .notNull()
    .references(() => stages.id, { onDelete: "cascade" }),
  toStageId: uuid("to_stage_id")
    .notNull()
    .references(() => stages.id, { onDelete: "cascade" }),
  dueAt: timestamp("due_at", { withTimezone: true }).notNull(),
  claimedAt: timestamp("claimed_at", { withTimezone: true }),
  movedAt: timestamp("moved_at", { withTimezone: true }),
  abandonedAt: timestamp("abandoned_at", { withTimezone: true }),
  lastError: text("last_error"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

// email_verifications (migration 0014) is no longer used. The table stays so an older image can still
// start after a rollback; drop it in a later migration.

export const apiKeys = pgTable("api_keys", {
  id: uuid("id").primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id")
    .notNull()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  tokenHint: text("token_hint").notNull(),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

/** Quiet-deal digests: see lib/notify.ts. target is sealed (lib/secret-box.ts); email uses the user's own address. */
export const notificationSubscriptions = pgTable("notification_subscriptions", {
  id: uuid("id").primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id")
    .notNull()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  channel: text("channel").notNull().$type<"email" | "slack" | "teams" | "webhook">(),
  target: text("target").notNull().default(""),
  targetHint: text("target_hint").notNull().default(""),
  hour: integer("hour").notNull().default(8),
  timeZone: text("time_zone").notNull().default("America/Toronto"),
  /** Sunday = 1 through Saturday = 64. */
  weekdays: integer("weekdays").notNull().default(62),
  quietDays: integer("quiet_days").notNull().default(7),
  lastSentOn: date("last_sent_on"),
  lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
  lastError: text("last_error"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

/** A private iCalendar link of open next steps: see lib/calendar-feed.ts. */
export const calendarFeeds = pgTable("calendar_feeds", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  workspaceId: uuid("workspace_id")
    .notNull()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});
