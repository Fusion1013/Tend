import type { Ingredient, LaundryLoad, LaundryType, Plant, Recipe, ShoppingItem, TendEvent, Trackable } from '@tend/schema';
import { index, integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';

const bool = (name: string) => integer(name, { mode: 'boolean' });
const rowBase = {
  id: text('id').primaryKey(),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
  deletedAt: integer('deleted_at'),
  seq: integer('seq').notNull(),
};

export const meta = sqliteTable('meta', { key: text('key').primaryKey(), value: text('value').notNull() });

// --- synced ---
export const room = sqliteTable('room', {
  ...rowBase,
  name: text('name').notNull(),
  icon: text('icon').notNull(),
  sort: integer('sort').notNull(),
}, (t) => [index('room_seq').on(t.seq)]);

export const plant = sqliteTable('plant', {
  ...rowBase,
  name: text('name').notNull(),
  speciesId: text('species_id'),
  roomId: text('room_id'),
  potType: text('pot_type').$type<Plant['potType']>().notNull(),
  notes: text('notes').notNull(),
}, (t) => [index('plant_seq').on(t.seq)]);

export const trackable = sqliteTable('trackable', {
  ...rowBase,
  module: text('module').$type<Trackable['module']>().notNull(),
  kind: text('kind').notNull(),
  title: text('title').notNull(),
  icon: text('icon').notNull(),
  roomId: text('room_id'),
  scheduleType: text('schedule_type').$type<Trackable['scheduleType']>().notNull(),
  intervalDays: real('interval_days'),
  dueWindowPct: real('due_window_pct').notNull(),
  seasonal: text('seasonal_json', { mode: 'json' }).$type<Trackable['seasonal']>(),
  effort: text('effort').$type<Trackable['effort']>().notNull(),
  pausedUntil: integer('paused_until'),
  archived: bool('archived').notNull(),
  plantId: text('plant_id'),
  firstDueAt: integer('first_due_at'),
  activeMonths: text('active_months_json', { mode: 'json' }).$type<number[]>(),
  dates: text('dates_json', { mode: 'json' }).$type<string[]>(),
  color: text('color'),
  notes: text('notes').notNull().default(''),
  laundryTypeId: text('laundry_type_id'),
}, (t) => [index('trackable_seq').on(t.seq)]);

export const ingredient = sqliteTable('ingredient', {
  ...rowBase,
  name: text('name').notNull(),
  aliases: text('aliases_json', { mode: 'json' }).$type<string[]>().notNull(),
  category: text('category').$type<Ingredient['category']>().notNull(),
  location: text('location').$type<Ingredient['location']>().notNull(),
  stock: text('stock').$type<Ingredient['stock']>(),
  staple: bool('staple').notNull(),
  bestBefore: text('best_before'),
  restockedAt: integer('restocked_at'),
}, (t) => [index('ingredient_seq').on(t.seq)]);

export const recipe = sqliteTable('recipe', {
  ...rowBase,
  title: text('title').notNull(),
  sourceUrl: text('source_url'),
  servings: real('servings').notNull(),
  prepMin: integer('prep_min'),
  cookMin: integer('cook_min'),
  tags: text('tags_json', { mode: 'json' }).$type<string[]>().notNull(),
  ingredients: text('ingredients_json', { mode: 'json' }).$type<Recipe['ingredients']>().notNull(),
  steps: text('steps_json', { mode: 'json' }).$type<string[]>().notNull(),
  notes: text('notes').notNull(),
  rating: integer('rating'),
}, (t) => [index('recipe_seq').on(t.seq)]);

export const shoppingItem = sqliteTable('shopping_item', {
  ...rowBase,
  ingredientId: text('ingredient_id').notNull(),
  amounts: text('amounts_json', { mode: 'json' }).$type<ShoppingItem['amounts']>().notNull(),
  checkedAt: integer('checked_at'),
}, (t) => [index('shopping_item_seq').on(t.seq)]);

export const laundryType = sqliteTable('laundry_type', {
  ...rowBase,
  name: text('name').notNull(),
  washMin: integer('wash_min').notNull(),
  drying: text('drying').$type<LaundryType['drying']>().notNull(),
  dryMin: integer('dry_min').notNull(),
}, (t) => [index('laundry_type_seq').on(t.seq)]);

export const laundryLoad = sqliteTable('laundry_load', {
  ...rowBase,
  typeId: text('type_id').notNull(),
  state: text('state').$type<LaundryLoad['state']>().notNull(),
  startedAt: integer('started_at'),
  washEndsAt: integer('wash_ends_at'),
  dryStartedAt: integer('dry_started_at'),
  dryEndsAt: integer('dry_ends_at'),
  doneAt: integer('done_at'),
}, (t) => [index('laundry_load_seq').on(t.seq), index('laundry_load_state').on(t.state)]);

export const reward = sqliteTable('reward', {
  ...rowBase,
  title: text('title').notNull(),
  price: integer('price').notNull(),
}, (t) => [index('reward_seq').on(t.seq)]);

export const event = sqliteTable('event', {
  id: text('id').primaryKey(),
  type: text('type').$type<TendEvent['type']>().notNull(),
  subjectType: text('subject_type').$type<TendEvent['subjectType']>().notNull(),
  subjectId: text('subject_id').notNull(),
  occurredAt: integer('occurred_at').notNull(),
  recordedAt: integer('recorded_at').notNull(),
  source: text('source').$type<TendEvent['source']>().notNull(),
  payload: text('payload_json', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
  seq: integer('seq').notNull(),
}, (t) => [index('event_seq').on(t.seq), index('event_subject').on(t.subjectId, t.occurredAt)]);

// --- server only ---
export const user = sqliteTable('user', {
  id: integer('id').primaryKey(), // always 1: Tend has a single user
  passwordHash: text('password_hash').notNull(),
  createdAt: integer('created_at').notNull(),
});

export const session = sqliteTable('session', {
  tokenHash: text('token_hash').primaryKey(),
  createdAt: integer('created_at').notNull(),
  expiresAt: integer('expires_at').notNull(),
});

export const passkey = sqliteTable('passkey', {
  id: text('id').primaryKey(),
  publicKey: text('public_key').notNull(), // base64url
  counter: integer('counter').notNull(),
  transports: text('transports', { mode: 'json' }).$type<string[]>(),
  createdAt: integer('created_at').notNull(),
});

export const pushSubscription = sqliteTable('push_subscription', {
  endpoint: text('endpoint').primaryKey(),
  p256dh: text('p256dh').notNull(),
  auth: text('auth').notNull(),
  createdAt: integer('created_at').notNull(),
});

export const actionToken = sqliteTable('action_token', {
  id: text('id').primaryKey(),
  tokenHash: text('token_hash').notNull().unique(),
  action: text('action').$type<ActionKind>().notNull(),
  /** Trackables, or laundry loads for `dry` and `put_away` */
  trackableIds: text('trackable_ids_json', { mode: 'json' }).$type<string[]>().notNull().default([]),
  createdAt: integer('created_at').notNull().default(0),
  expiresAt: integer('expires_at').notNull(),
  usedAt: integer('used_at'),
});

/** Keys for iPhone Shortcuts. They can only add things, never read. */
export const apiToken = sqliteTable('api_token', {
  id: text('id').primaryKey(),
  label: text('label').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  createdAt: integer('created_at').notNull(),
  lastUsedAt: integer('last_used_at'),
});

export type ActionKind = 'done' | 'snooze' | 'test' | 'dry' | 'put_away';
export const job = sqliteTable('job', {
  id: text('id').primaryKey(),
  kind: text('kind').$type<'notify'>().notNull(),
  runAt: integer('run_at').notNull(),
  payload: text('payload_json', { mode: 'json' }).$type<unknown>().notNull(),
  status: text('status').$type<'pending' | 'running' | 'done' | 'failed'>().notNull(),
  attempts: integer('attempts').notNull().default(0),
  error: text('error'),
}, (t) => [index('job_due').on(t.status, t.runAt)]);
