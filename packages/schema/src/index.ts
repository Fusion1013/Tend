import { z } from 'zod';

/** All timestamps are epoch milliseconds. All ids are UUIDv7 created on the client. */
const id = z.uuid();
const ts = z.number().int().nonnegative();

const dayKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const base = { id, createdAt: ts, updatedAt: ts, deletedAt: ts.nullable() };

export const roomSchema = z.object({
  ...base,
  name: z.string().min(1).max(100),
  icon: z.string().max(16),
  sort: z.number().int(),
});

export const seasonalSchema = z.object({
  /** 1-12 */
  months: z.array(z.number().int().min(1).max(12)),
  multiplier: z.number().positive().max(10),
});

export const plantSchema = z.object({
  ...base,
  name: z.string().min(1).max(100),
  /** Key in the species catalog, or null for something else */
  speciesId: z.string().max(60).nullable(),
  roomId: id.nullable(),
  potType: z.enum(['normal', 'self_watering']),
  notes: z.string().max(2000),
});

const months = z.array(z.number().int().min(1).max(12));

export const trackableSchema = z.object({
  ...base,
  module: z.enum(['cooking', 'cleaning', 'plants']),
  kind: z.string().min(1).max(40),
  title: z.string().min(1).max(200),
  icon: z.string().max(16),
  roomId: id.nullable(),
  scheduleType: z.enum(['interval', 'calendar', 'as_needed']),
  intervalDays: z.number().positive().max(3650).nullable(),
  /** Tolerance as a share of the interval, 0.15 = 15 % */
  dueWindowPct: z.number().min(0).max(1),
  seasonal: seasonalSchema.nullable(),
  effort: z.enum(['S', 'M', 'L']),
  pausedUntil: ts.nullable(),
  archived: z.boolean(),
  // Added in Phase 1. The defaults accept rows written by a Phase 0 client.
  plantId: id.nullable().default(null),
  /** When a new item is due for the first time. Null: right away. */
  firstDueAt: ts.nullable().default(null),
  /** Only due in these months, e.g. fertilizing. Null: all year. */
  activeMonths: months.min(1).nullable().default(null),
  /** Pickup days of a bin (calendar schedules), as local dates */
  dates: z.array(dayKey).max(400).nullable().default(null),
  color: z.string().max(16).nullable().default(null),
  notes: z.string().max(2000).default(''),
  /** Finishing this puts a load of this type in the hamper, e.g. changing the sheets */
  laundryTypeId: id.nullable().default(null),
}).refine((t) => t.scheduleType !== 'interval' || t.intervalDays !== null, {
  message: 'interval schedules need intervalDays',
  path: ['intervalDays'],
});

/** In the order you usually meet them in a store. */
export const CATEGORIES = ['produce', 'bakery', 'meat', 'dairy', 'dry', 'canned', 'spices', 'drinks', 'frozen', 'household', 'other'] as const;
export const LOCATIONS = ['fridge', 'freezer', 'pantry', 'spices', 'household'] as const;
const stock = z.enum(['plenty', 'low', 'out']);

/** Something you cook with or buy. It is also the pantry entry: `stock` is null when it isn't tracked. */
export const ingredientSchema = z.object({
  ...base,
  name: z.string().min(1).max(100),
  /** Other spellings that mean the same, as ingredientKey() writes them */
  aliases: z.array(z.string().max(100)).max(100),
  category: z.enum(CATEGORIES),
  location: z.enum(LOCATIONS),
  stock: stock.nullable(),
  /** Always keep at home */
  staple: z.boolean(),
  bestBefore: dayKey.nullable(),
  restockedAt: ts.nullable(),
});

export const recipeIngredientSchema = z.object({
  /** The line as written */
  raw: z.string().max(300),
  /** Null for headings such as "For the sauce:" */
  ingredientId: id.nullable(),
  quantity: z.number().nonnegative().max(1e6).nullable(),
  unit: z.string().max(20),
  note: z.string().max(300),
  optional: z.boolean(),
});
export const recipeSchema = z.object({
  ...base,
  title: z.string().min(1).max(200),
  sourceUrl: z.url({ protocol: /^https?$/ }).max(2000).nullable(),
  servings: z.number().positive().max(100),
  prepMin: z.number().int().nonnegative().max(10_000).nullable(),
  cookMin: z.number().int().nonnegative().max(10_000).nullable(),
  tags: z.array(z.string().min(1).max(40)).max(20),
  ingredients: z.array(recipeIngredientSchema).max(100),
  steps: z.array(z.string().min(1).max(3000)).max(60),
  notes: z.string().max(5000),
  rating: z.number().int().min(1).max(5).nullable(),
});

export const amountSchema = z.object({
  quantity: z.number().nonnegative().max(1e6).nullable(),
  unit: z.string().max(20),
  /** Which recipe asked for it, or null when added by hand */
  recipeId: id.nullable(),
});
export const shoppingItemSchema = z.object({
  ...base,
  ingredientId: id,
  amounts: z.array(amountSchema).max(50),
  checkedAt: ts.nullable(),
});

const mins = z.number().int().min(1).max(7 * 24 * 60);
export const laundryTypeSchema = z.object({
  ...base,
  name: z.string().min(1).max(60),
  /** Remembered from the last load */
  washMin: mins,
  drying: z.enum(['dryer', 'rack']),
  dryMin: mins,
});
export const laundryLoadSchema = z.object({
  ...base,
  typeId: id,
  state: z.enum(['waiting', 'washing', 'drying', 'done']),
  startedAt: ts.nullable(),
  washEndsAt: ts.nullable(),
  dryStartedAt: ts.nullable(),
  dryEndsAt: ts.nullable(),
  doneAt: ts.nullable(),
});
/** A treat you give yourself, paid with acorns. */
export const rewardSchema = z.object({ ...base, title: z.string().min(1).max(100), price: z.number().int().min(1).max(100_000) });

export const eventSchema = z.object({
  id,
  /** `undone` cancels the event named in payload.eventId; the log itself is never edited. */
  type: z.enum(['completed', 'skipped', 'snoozed', 'undone', 'created', 'cooked', 'shopped', 'swept',
    'load_started', 'load_moved', 'load_done', 'powered', 'earned', 'bought', 'redeemed', 'planted']),
  subjectType: z.enum(['trackable', 'plant', 'recipe', 'shopping', 'pantry', 'laundry', 'home', 'garden', 'reward']),
  subjectId: id,
  occurredAt: ts,
  recordedAt: ts,
  source: z.enum(['app', 'notification', 'qr', 'sensor', 'import', 'shortcut']),
  payload: z.record(z.string(), z.unknown()),
});

export type Room = z.infer<typeof roomSchema>;
export type Plant = z.infer<typeof plantSchema>;
export type Trackable = z.infer<typeof trackableSchema>;
export type Ingredient = z.infer<typeof ingredientSchema>;
export type StockLevel = z.infer<typeof stock>;
export type Recipe = z.infer<typeof recipeSchema>;
export type RecipeIngredient = z.infer<typeof recipeIngredientSchema>;
export type Amount = z.infer<typeof amountSchema>;
export type ShoppingItem = z.infer<typeof shoppingItemSchema>;
export type LaundryType = z.infer<typeof laundryTypeSchema>;
export type LaundryLoad = z.infer<typeof laundryLoadSchema>;
export type Treat = z.infer<typeof rewardSchema>;
export type TendEvent = z.infer<typeof eventSchema>;

/** Tables that sync with last-write-wins. Events are append-only and handled separately. */
export const rowSchemas = {
  room: roomSchema, plant: plantSchema, trackable: trackableSchema,
  ingredient: ingredientSchema, recipe: recipeSchema, shoppingItem: shoppingItemSchema,
  laundryType: laundryTypeSchema, laundryLoad: laundryLoadSchema, reward: rewardSchema,
} as const;
export type RowTable = keyof typeof rowSchemas;
export type RowOf<T extends RowTable> = z.infer<(typeof rowSchemas)[T]>;
export const ROW_TABLES = Object.keys(rowSchemas) as RowTable[];

export const opSchema = z.union([
  z.object({ op: z.literal('event'), data: eventSchema }),
  z.object({ op: z.literal('upsert'), table: z.literal('room'), data: roomSchema }),
  z.object({ op: z.literal('upsert'), table: z.literal('plant'), data: plantSchema }),
  z.object({ op: z.literal('upsert'), table: z.literal('trackable'), data: trackableSchema }),
  z.object({ op: z.literal('upsert'), table: z.literal('ingredient'), data: ingredientSchema }),
  z.object({ op: z.literal('upsert'), table: z.literal('recipe'), data: recipeSchema }),
  z.object({ op: z.literal('upsert'), table: z.literal('shoppingItem'), data: shoppingItemSchema }),
  z.object({ op: z.literal('upsert'), table: z.literal('laundryType'), data: laundryTypeSchema }),
  z.object({ op: z.literal('upsert'), table: z.literal('laundryLoad'), data: laundryLoadSchema }),
  z.object({ op: z.literal('upsert'), table: z.literal('reward'), data: rewardSchema }),
]);
export type Op = z.infer<typeof opSchema>;

export const MAX_OPS_PER_PUSH = 200;
/** Ops are validated one by one on the server, so one bad op can't block the queue behind it. */
export const pushSchema = z.object({ ops: z.array(z.unknown()).max(MAX_OPS_PER_PUSH) });
export type PushResponse = { rejected: { index: number; reason: string }[]; serverTime: number };

type RowChange = { [T in RowTable]: { table: T; seq: number; data: z.infer<(typeof rowSchemas)[T]> } }[RowTable];
export type Change =
  | RowChange
  | { table: 'event'; seq: number; data: TendEvent };
export type PullResponse = { changes: Change[]; cursor: number; hasMore: boolean; epoch: string; serverTime: number };

/** What the server reads from a recipe page. Ingredients are still plain lines. */
export type RecipeDraft = {
  title: string; sourceUrl: string; servings: number | null; prepMin: number | null; cookMin: number | null;
  tags: string[]; ingredients: string[]; steps: string[];
};

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const reminderSettingsSchema = z.object({
  digest: z.boolean(),
  digestTime: time,
  trash: z.boolean(),
  /** The evening before a pickup */
  trashTime: time,
});
export type ReminderSettings = z.infer<typeof reminderSettingsSchema>;
export const defaultReminders: ReminderSettings = { digest: true, digestTime: '08:00', trash: true, trashTime: '19:00' };
