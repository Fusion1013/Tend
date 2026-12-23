# Life Planner — Design Document

| | |
|---|---|
| **Status** | v3, Phases 0 to 3 built. What differs from the full design so far is in §14.1. |
| **Date** | 2026-12-23 |
| **Scope** | MVP: Cooking, Cleaning, Plants. Gamification, habit tracking, cross-platform. |
| **Name** | *Tend*: look after your home the way you tend a garden |
| **Users / devices** | One user. iPhone + desktop browser. English UI, Swedish locale defaults (metric, 24 h, week starts Monday). |

---

## Table of contents

1. [Goals and principles](#1-goals-and-principles)
2. [Core concepts](#2-core-concepts)
3. [Cross-cutting features](#3-cross-cutting-features)
4. [Module: Cooking](#4-module-cooking)
5. [Module: Cleaning](#5-module-cleaning)
6. [Module: Plants](#6-module-plants)
7. [Gamification](#7-gamification)
8. [Habit tracking and change detection](#8-habit-tracking-and-change-detection)
9. [Technical architecture](#9-technical-architecture)
10. [Data model](#10-data-model)
11. [Sync, offline and notifications](#11-sync-offline-and-notifications)
12. [Deployment on Hetzner](#12-deployment-on-hetzner)
13. [Future extensions](#13-future-extensions)
14. [Roadmap](#14-roadmap)
15. [Decisions and remaining questions](#15-decisions-and-remaining-questions)

---

## 1. Goals and principles

### 1.1 Goals

1. **One place for running my home:** what to cook, what to buy, what to clean, what to water.
2. **Less than 30 seconds a day.** Using the app must take less effort than the mental load it removes.
3. **Fun.** Logging is rewarded. The app should feel like tending a cozy game, not filling in a spreadsheet.
4. **Learns your habits** and tells you when they change, for better or worse.
5. **Works on phone and desktop**, including offline (in the supermarket, in the basement next to the washing machine).
6. **Built to grow:** new modules (finance, fitness, car, …) and hardware (moisture sensors) plug into the same core.

### 1.2 Design principles

| Principle | What it means in practice |
|---|---|
| **One tap to log** | Every routine action (watered, cleaned, bought, cooked) is a single tap from the Today screen or straight from a notification. No forms for routine logging. |
| **Setup once, then forget** | Effort goes into setup, helped by presets, templates and URL import. After that the app runs on schedules and learned intervals. |
| **The app adapts, not you** | Intervals calibrate themselves from what you actually do. The app suggests the change; you accept it with one tap. |
| **Never guilt-trip** | No lost levels, no red walls of overdue tasks, no shaming. Late is always better than never and still earns rewards. Vacation mode pauses everything. |
| **Approximate is fine** | Pantry stock is "plenty / low / out", not "347 g". Laundry is "a load", not an item list. Precision is optional, never required. |
| **Offline first** | The phone works without a connection; data syncs when it can. |

---

## 2. Core concepts

Every module is built on the same few primitives. That keeps the system simple and makes future modules cheap to add.

### 2.1 Trackable

Anything that recurs and can be "done": a chore, a plant's watering, a plant's reservoir refill, putting out the paper bin, changing the sheets.

```
Trackable
  id, module (cooking|cleaning|plants|…), kind (chore|watering|refill|fertilize|trash|…)
  title, icon, room/location
  schedule:        Schedule            (see 2.2)
  effort:          S | M | L           (drives XP)
  last_done_at:    timestamp?          (derived from events)
  next_due_at:     timestamp?          (derived)
  learned_interval_days: number?       (from habit engine)
  paused:          bool
```

### 2.2 Schedule

Two scheduling types cover all MVP needs:

| Type | Meaning | Examples |
|---|---|---|
| **Interval** (*floating*) | Due N days after it was **last done**. Resets on completion. | Vacuum every 7 days, water monstera every 9 days, sheets every 14 days |
| **Calendar** (*fixed*) | Due on fixed dates, independent of completion. RRULE (RFC 5545) or a list of dates you enter. | Bin collection dates, descale kettle on the 1st of the month |

Every schedule also has:
- **Due window:** a tolerance (default ±15 % of the interval, minimum 1 day) in which a completion counts as on time.
- **Preferred time of day** (optional): e.g. trash reminders the evening before at 19:00.
- **Seasonal multiplier** (optional, mainly plants): e.g. ×1.5 interval from October to March (default tuned for dark Swedish winters).

### 2.3 Event (the activity log)

Every action is an append-only **event**. Events are the single source of truth for history, habit analytics and gamification.

```
Event
  id (UUIDv7, time-ordered), occurred_at, recorded_at
  type:    completed | skipped | snoozed | created | updated | purchased | cooked | measured | …
  subject: trackable_id | recipe_id | pantry_item_id | plant_id | …
  payload: JSON         (e.g. { "soil": "dry" } or { "load_type": "towels" })
  source:  app | notification | qr | sensor | import
```

Why event-sourced:
- **History for free.** "When was the oven last cleaned?" is a query, not a field someone has to keep up to date.
- **Habit analytics** need the full timeline, not just the latest value.
- **XP is a pure function of events.** It can be recomputed, rebalanced and audited at any time.
- **Sync is easy.** Appending events never conflicts.

### 2.4 Freshness

Every trackable has a **freshness** value from 100 % (just done) down to 0 % (well overdue):

```
elapsed  = now - last_done_at
ratio    = elapsed / interval
freshness = clamp(1 - max(0, ratio - 0.5) / 1.0, 0, 1)
```

Freshness stays at 100 % for the first half of the interval, then falls linearly, and reaches 0 % at 1.5× the interval. It drives the colored bars in the UI (green → yellow → orange) and the **Home Health** score (§7.5).

---

## 3. Cross-cutting features

### 3.1 Today screen (home screen of the app)

This is the screen you see 95 % of the time. It must answer "what should I do now?" in one glance.

```
┌──────────────────────────────────────────┐
│  🌿 Garden 86%           Lv 12 ▓▓▓▓▓░ 340 │
│  🌱 21-day streak   ⭐ 3/3 daily quests    │
├──────────────────────────────────────────┤
│  TONIGHT                                  │
│  🗑  Put out both bins (pickup tomorrow) ○ │
│  🧺  Washer done 12 min ago → dryer      ○ │
├──────────────────────────────────────────┤
│  DUE TODAY                                │
│  🪴  Water 3 plants  [Watering round ▸]    │
│  🛏  Change sheets            ████░░  ○    │
│  🧽  Clean bathroom sink      ███░░░  ○    │
├──────────────────────────────────────────┤
│  COMING UP  (collapsed)                   │
│  🍳  Dinner idea: Shakshuka — you have    │
│      everything except feta. [Cook] [Add] │
└──────────────────────────────────────────┘
```

Interactions:
- **Tap circle** → complete. Instant, quiet feedback (soft check animation, a small fading "+12"). No sound by default. Undo toast for 5 s.
- **Swipe right** → complete; **swipe left** → snooze menu (tonight / tomorrow / +3 days / skip this time).
- **Long press** → details, history, edit.
- **Grouped actions:** due plants are combined into one "Watering round"; trash items for the same pickup day are combined.
- Overdue items are not shown in angry red. They sort to the top with a soft orange accent and the text "a bit overdue".

### 3.2 Logging with minimal friction

Ways to log, from fastest to slowest:

| Method | How | Platform |
|---|---|---|
| **Notification action** | "Done" / "Snooze" buttons right in the notification | iPhone: through the **ntfy** app (§11.3), because iOS Web Push shows no action buttons. Desktop: Web Push actions. |
| **QR / NFC tags** | A sticker on a plant pot, the washing machine or the bathroom door opens a deep link (`/q/<trackable-id>`) and completes the task with a confirmation tap | iPhone camera for QR. NFC through an iOS **Shortcuts personal automation** ("When NFC tag is scanned → open URL" or "→ call API"), since Safari has no Web NFC. |
| **Siri / Shortcuts** | "Hey Siri, I watered the plants" runs a Shortcut that calls the app's API | iPhone |
| **Today screen** | Tap / swipe | All |
| **Batch flows** | Watering round, shopping trip, weekly "reset" checklist | All |
| **Quick add** | Global "+" button with natural-language parsing: `clean fridge every 2 weeks`, `buy oat milk`, `water cactus monthly` | All |
| **Retro-logging** | "I did this yesterday" date picker on completion, so the log stays accurate | All |

**Smart defaults everywhere:** choosing the "Bathroom" room template creates the usual bathroom chores with typical intervals. Adding a plant by species fills in watering and fertilizing intervals. You can delete what you don't need.

### 3.3 Notifications

Notifications are the main way the app reaches you, so they must be **few and useful**.

| Notification | When | Default |
|---|---|---|
| **Daily digest** | Once at a chosen time (e.g. 08:00): "3 things today: water 3 plants, change sheets, clean sink" | On |
| **Time-critical** | Trash the evening before pickup; washer/dryer finished; food expiring tomorrow | On |
| **Gentle nudge** | Something is at 0 % freshness and wasn't in yesterday's digest | On, max 1/day |
| **Weekly report** | Sunday evening: XP, streaks, habit changes (§8) | On |
| **Celebrations** | Level up, achievement unlocked (only when the app isn't open) | Off by default |

Rules: quiet hours (default 22:00–07:00, except timers you started yourself), at most 4 pushes per day excluding self-started timers, and items are always grouped ("3 plants", not 3 notifications). Each device gets notifications through **one** channel (iPhone: ntfy, desktop: Web Push) so nothing arrives twice.

### 3.4 Vacation / sick mode

One switch pauses all interval schedules, streaks and quests for a date range. On return, intervals resume from the return date and "welcome back" quests are offered. Calendar items (trash) still show but don't affect streaks.

### 3.5 Search, history and export

- Global search across recipes, pantry, chores and plants.
- Every item has a **history tab**: a timeline of events plus a mini chart of intervals.
- "When did I last…?": search answers directly ("Oven last cleaned 47 days ago — 12 Oct").
- **Full JSON export** and **CSV export** per module. Your data stays yours.

---

## 4. Module: Cooking

Three connected parts: **Recipes** → **Shopping list** ↔ **Pantry**.

```
        Recipe ──"add missing ingredients"──▶ Shopping list
          ▲                                         │
          │ "what can I cook?"                      │ check off while shopping
          │                                         ▼
        Pantry ◀───────── auto-stock ───────── Purchased items
          │
          └── "cooked it" lowers stock of used ingredients
```

### 4.1 Recipes

**Fields:** title, photo, source URL, servings, prep/cook time, tags (vegetarian, quick, comfort, …), ingredients (quantity, unit, ingredient, note, optional "pantry staple" flag), steps, personal notes, rating, times cooked, last cooked.

**Getting recipes in (the main setup cost, so it must be painless):**
1. **Paste a URL.** The server fetches the page and parses the schema.org `Recipe` JSON-LD that nearly all recipe sites include (title, ingredients, steps, times, image). Covers the vast majority of sites with no AI needed. ICA, Arla and Köket were checked with real recipes and work. Sites without this data (some blogs) need manual entry. The parser handles Swedish units (`dl`, `msk`, `tsk`, `krm`, `st`) as well as English ones.
2. **Manual entry** with a fast ingredient parser: `200g spaghetti`, `2 cloves garlic, minced`, `3 dl grädde` → quantity / unit / ingredient / note.
3. **Share sheet (iPhone):** iOS doesn't let a PWA be a share target, so a ready-made **"Add to Tend" Shortcut** appears in Safari's share sheet and sends the page URL to the import API.
4. *Later (Phase 3):* photo/cookbook import with an LLM that extracts text into the same structure.

**Ingredient normalization:** ingredients are linked to a canonical `Ingredient` entity ("garlic", "spaghetti"). This connects recipes to the pantry and the shopping list. During import, unknown ingredients are matched fuzzily against existing ones ("cloves of garlic" → garlic), and you confirm or create new ones.

**Using a recipe:**
- **Scaling:** change servings and quantities recompute.
- **Cook mode:** large text, one step per screen, keeps the screen awake (Screen Wake Lock API), tap-to-start timers detected in step text ("simmer for 20 minutes" becomes a timer button), and ingredients ticked off as you go.
- **"Cooked it" button** (end of cook mode or from the recipe): logs a `cooked` event, asks for an optional 1–5 star rating, and shows a one-tap sheet: "Used up anything?" with the recipe's ingredients pre-listed as toggles (*still have / low / used up*). This keeps the pantry accurate with almost no effort.

**Discovery:**
- **"What can I cook?"** ranks recipes by pantry coverage ("100 % — you have everything", "90 % — missing feta"). Staples like salt and oil are assumed present.
- **Rotation suggestions:** "You haven't made *Dal* in 2 months, and you rated it 5★."
- **Weekly meal plan (light):** drag recipes onto days. Optional. The plan feeds the shopping list and the Today screen ("Tonight: Shakshuka — take feta out").

### 4.2 Pantry (owned items)

Tracking exact quantities is a chore, so the pantry uses **stock levels**:

| Level | Meaning | Effect |
|---|---|---|
| 🟢 **Plenty** | Have it | Counts as available for recipes |
| 🟡 **Low** | Running out | Counts as available; staples get suggested for the shopping list |
| 🔴 **Out** | Don't have it | Staples are added to the shopping list automatically |

**Fields:** ingredient, location (fridge / freezer / pantry / spice rack / bathroom / cleaning cupboard; household items are allowed too), stock level, *staple* flag (always keep in stock), optional quantity, optional best-before date, last restocked.

**Keeping it accurate cheaply:**
- **Shopping auto-stock:** checking an item off the shopping list sets it to *Plenty*. This is the main way the pantry is updated.
- **"Cooked it" sheet** (above).
- **Pantry sweep:** an optional 2-minute weekly flow that shows a swipeable deck of items by location. Swipe up = plenty, sideways = low, down = out. Rewarded with XP.
- **Expiry:** if you enter a best-before date (optional), you get a reminder the day before and the item is boosted in "What can I cook?".
- **Learned consumption:** the habit engine learns typical restock intervals ("you buy oat milk every ~6 days") and suggests it for the shopping list when it's probably running low, even if nobody marked it.

### 4.3 Shopping list

- **Sources:** manual add (with autocomplete from the ingredient catalog), "add missing ingredients" from a recipe or meal plan, staples that are *out*, and predicted needs (shown as suggestions to confirm, not added silently).
- **Merging:** "2 onions" from recipe A + "1 onion" from recipe B → "3 onions (A, B)".
- **Grouped by aisle/category** (produce, dairy, bakery, frozen, household, …). Categories are learned per ingredient. Optional per-store aisle order: the order in which you check things off is used to learn the store's layout over time.
- **Shopping mode:** big checkboxes, works offline, checked items move to the bottom, screen stays on. "Done shopping" finishes the trip: logs a `shopping_trip` event, auto-stocks the pantry, awards XP.
- **Multiple lists** (e.g. supermarket, drugstore, hardware store) if wanted. One default list.

---

## 5. Module: Cleaning

### 5.1 Rooms and chores

**Rooms/zones:** Kitchen, Bathroom, Bedroom, Living room, Hallway, Balcony, … each with an icon and an optional color. Room templates create typical chores:

| Template | Example chores (default interval) |
|---|---|
| Kitchen | Wipe counters (2d), clean stovetop (7d), clean sink (7d), mop floor (14d), clean fridge (30d), clean oven (60d), descale kettle (60d) |
| Bathroom | Clean sink & mirror (7d), clean toilet (7d), clean shower (14d), wash bathmats (14d), descale shower head (90d) |
| Bedroom | Change sheets (14d), vacuum (7d), wash pillows (90d), flip/rotate mattress (180d) |
| Whole home | Vacuum (7d), dust surfaces (14d), take out recycling (as needed), clean windows (90d) |

**Chore fields:** title, room, schedule (interval or calendar), effort (S ≈ 5 min, M ≈ 15 min, L ≈ 45 min+), optional checklist ("clean bathroom" → sink, toilet, mirror, floor), optional notes ("use descaler under the sink").

**"When was X last cleaned?"** Every chore shows its last completion and its freshness bar. The *Rooms* view shows each room's freshness as a whole, a visual way to see that "the kitchen is fine, the bathroom needs love".

**Flexible completion:**
- Partial checklist completion counts proportionally.
- "Did it, but just quickly" → logs a light completion (half XP, resets the interval by half).
- **Skip** ("not needed this time") resets the due date without XP and without hurting the streak. Skips are recorded so the habit engine can suggest a longer interval.

**Power hour / quick clean mode:** "I have 15 minutes." The app picks the highest-value set of due chores that fits in the time, based on effort estimates and freshness, and runs them as a checklist with a timer. Bonus XP for finishing.

### 5.2 Bed sheets

Sheets are a chore with a preset (change sheets, 14 days default). Sheets are tied to laundry: completing "change sheets" can automatically add a **sheets load** to the laundry hamper (see 5.3), so the follow-up isn't forgotten.

### 5.3 Laundry

Laundry has state, so it gets a small dedicated flow instead of a plain chore.

```
 Hamper ──start load──▶ Washing ──timer ends──▶ Wet (move it!) ──▶ Drying ──▶ Dry ──▶ Put away ✓
   ▲                     (washer timer)         (nudge if >45 min)   (dryer/rack timer)  (nudge next day)
   └─ add load types: darks / lights / towels / sheets / delicates / sports
```

- **Hamper:** you track **load types that are waiting**, not items. Tap "+ towels" when the towel basket is full, or let it be derived (e.g. towels every 7 days, sheets from the sheets chore).
- **Start load:** pick a type and a program duration (remembered per type, e.g. towels 60 °C = 2 h 10 min). A **server-side timer** sends a push notification when it ends, even if the phone is locked or the app is closed.
- **Forgotten wet laundry:** if the wet state lasts more than 45 minutes, one gentle nudge.
- **Drying:** dryer (timer) or drying rack (learned typical duration, e.g. 1 day, then a reminder to take it down).
- **Put away:** the last step closes the cycle. Completing the whole cycle on time earns a *Full cycle* bonus.
- **Tracked data:** loads per week, by type, typical cycle duration (start → put away). Used by the habit engine ("laundry is piling up longer than usual").
- **Recurring laundry types** (towels weekly, sports clothes after each workout) can be set as interval trackables that add a load to the hamper when due.

### 5.4 Trash

Two separate things:

**A. Collection schedule (outside bins)**

You enter the pickup dates yourself. The app doesn't read them from documents, feeds or APIs.

- **Bins** have a name, color and icon. You add them once in the trash settings.
- **Entering dates:** pick a bin (or several collected on the same day), then tap the pickup days in a month calendar. Tapping a day again removes it.
- **Optional repeat:** if a bin follows a regular rhythm, enter one date and "every N weeks" and the app fills in the dates for the next 12 months. These are ordinary dates: you can move or delete any of them, e.g. for a holiday shift.
- **Running out of dates:** when a bin has only two future pickups left, the daily digest includes "Add more pickup dates", which opens the calendar. This prevents reminders from silently stopping.
- **Reminder the evening before** at a chosen time (default 19:00): "Put out both bins tonight." Bins with the same pickup day are grouped. Tap "Done" = bins are out. If not marked by the next morning, one reminder at 06:30.
- **Bring the bins back (optional):** a follow-up task "bring the bins in" appears the day after pickup.

**B. Indoor trash**
- Interval chores per bin (kitchen trash, bathroom bin, recycling bag, glass collection), or **as-needed** items without a schedule: just a button to log them for history and XP. The habit engine learns the typical interval and can turn it into a soft reminder.

---

## 6. Module: Plants

### 6.1 Plant profile

**Fields:** name ("Monty"), species (from a preset list or free text), photo(s), room/location, light level (low / medium / bright indirect / direct), pot type, pot size, acquired date, last repotted, notes, care schedule.

**Species presets** (shipped as a JSON catalog of ~100 common houseplants, editable): default watering interval, winter multiplier, fertilizing interval and season, "likes to dry out" vs "keep moist", toxicity to pets, care tips.

**Photo timeline:** add a photo at any time (rewarded) to see growth over months. Optional monthly "plant portrait" quest.

### 6.2 Care tasks per plant

Each plant has one or more trackables:

| Task | Normal pot | Self-watering pot |
|---|---|---|
| **Water** | Interval (from species, adapted) | — (replaced by reservoir refill) |
| **Refill reservoir** | — | Interval (longer, learned) |
| **Check reservoir** | — | Optional quick check between refills |
| **Fertilize** | Interval, growing season only (Apr–Aug by default for Sweden's light levels) | Same, often added to the reservoir water |
| **Mist / rotate / clean leaves** | Optional | Optional |
| **Repot** | Reminder every 1–2 years (spring) | Same |

### 6.3 Self-watering pots

Self-watering pots change *what* needs tracking: the **reservoir**, not the soil.

- **Pot type** `self_watering` with optional reservoir capacity.
- The main task becomes **"Refill reservoir"**, with a starting interval from the pot size and the species (e.g. 2–4 weeks), then **learned**.
- **Reservoir check** (one tap, three states): *full / half / empty*. Each check is a data point. If it's often already empty at the check, the refill interval shortens; if often still half full, it lengthens.
- Many self-watering pots have a **water level indicator**. The check flow asks "What does the indicator show?" for the same three states.
- **Wicking/soil top-up:** some plants in self-watering pots still need an occasional top watering; this is an optional extra task.
- Ready for sensors: a reservoir level sensor would simply produce `measured` events (§13.1).

### 6.4 Adaptive watering

Fixed intervals are only a starting point. When you water, an optional one-tap soil check appears:

```
How was the soil?   [ 💧 still wet ]  [ 👌 just right ]  [ 🏜 bone dry ]
```

- *still wet* → the watering is logged as skipped (no XP penalty, small XP for checking) and the interval grows by ~15 %.
- *bone dry* → the interval shrinks by ~15 %.
- *just right* or no answer → no change.
- The **seasonal multiplier** applies on top (default ×1.5 from October to March for most species: Swedish winters are long and dark, so houseplants drink much less).
- Changes are capped (min/max per species) and smoothed (exponential moving average) so one odd day doesn't swing the schedule. Significant changes are surfaced: "Monty seems thirstier in summer: water every 6 days instead of 8?" [Accept] [Keep]

### 6.5 Watering round

When several plants are due, the Today screen shows one **Watering round** card:
- A list of due plants (and those due in the next 1–2 days, as "while you're at it"), ordered by **room** so you walk the apartment once.
- Tap each plant (or "all done") and get optional soil feedback per plant.
- A round with all plants done earns a *Full round* bonus.
- QR stickers on pots allow "scan and water" when you aren't working through the list.

---

## 7. Gamification

### 7.1 Philosophy

The game layer rewards **showing up and keeping the records accurate**, not perfection. It draws on proven mechanics (XP, levels, streaks, quests, collections) but avoids the dark patterns that make habit apps stressful:

- **No punishment.** You never lose XP, levels or items. Missed tasks simply don't earn.
- **Forgiving streaks.** Streak freezes, weekly streaks, and vacation mode.
- **Logging = playing.** Adding a recipe, checking the reservoir, or doing a pantry sweep all earn rewards. Accurate data is part of the game.
- **Visible, calm progress.** A garden that grows slowly and quietly as you look after your home.
- **Subtle and calm.** Soft colors, gentle motion, no sound by default, no flashing counters or confetti (§7.10).

### 7.2 The theme: your garden

The app's central visual is a small illustrated **garden**, soft and hand-drawn in muted natural colors. It mirrors your real home:

- **Each room is a garden bed.** The kitchen bed, the bathroom bed, and so on. A bed's look follows the room's **freshness**: in bloom when well kept; a few weeds, fallen leaves or a dry patch when chores slip. Nothing ever dies or looks ruined. The worst state is "a little overgrown", and one completed chore visibly tidies it up.
- **Your real houseplants live in a small greenhouse** in the corner, one sprite per plant, which perks up after watering.
- **Seeds grow with consistency.** Quests and achievements give you seeds. A planted seed grows one stage on each day you're active, from sprout to bud to flower or shrub. Growth only pauses when you're away. It never withers. This is the calm, long-term version of a streak.
- **The garden expands as you level up:** new beds, a path, a bench, a pond, fruit trees. Garden items (lanterns, a birdbath, stones, a fence, a hammock) are bought with acorns (§7.3) and placed freely.
- **Real seasons:** the garden follows the actual date: blossoms in spring, long light in summer, leaves in autumn, snow and candlelit lanterns in winter.
- A **companion** (a small hedgehog, for example) can come later. It would appear in the weekly report and quest texts. *(Phase 5.)*

MVP scope for visuals: a simple 2D top-down garden with one bed per room, three states per bed (blooming / fine / overgrown), a greenhouse with plant sprites, and a few item slots. Growing seeds, expansion and seasons come in later phases.

### 7.3 Currencies

| Currency | Earned by | Used for | Ever lost? |
|---|---|---|---|
| **XP** ⭐ | Every logged action | Levels (permanent progress) | Never |
| **Acorns** 🌰 | ~1 acorn per 10 XP, plus quest and achievement rewards | Garden items, seeds, color themes, streak freezes, **real-life rewards** | Only when spent |
| **Seeds** 🌱 | Daily quests, achievements | Planting in the garden (§7.2) | Never |

(In code and the data model, acorns are stored as `coins`.)

**Real-life rewards ("treat jar"):** you define your own rewards with an acorn price, e.g. "Order takeout — 300 🌰", "New plant — 800 🌰", "Lazy Sunday, no chores — 500 🌰". Redeeming one logs it. This links the game to things that actually motivate you.

### 7.4 XP rules

**Base XP by action:**

| Action | Base XP |
|---|---|
| Chore completed: S / M / L | 10 / 25 / 50 |
| Plant watered / reservoir refilled | 8 per plant |
| Soil or reservoir check (even if no water was needed) | 3 |
| Fertilize / repot | 10 / 40 |
| Trash out (per pickup day) | 10 |
| Laundry: start load / move to dryer / put away | 5 / 5 / 15 |
| Cooked a recipe | 30 (+10 first time cooking this recipe) |
| Shopping trip completed | 20 |
| **Setup and data entry** | |
| Add a recipe (import / manual) | 10 / 20 |
| Add a plant (+5 with photo) | 20 |
| Pantry sweep | 2 per item reviewed (cap 30) |
| Add plant progress photo | 5 (once per plant per week) |
| Rate a recipe, answer soil feedback, accept an interval suggestion | 2 |
| Weekly report opened | 10 |

**Multipliers (stacking, applied to base):**

| Multiplier | Condition | Value |
|---|---|---|
| **On time** | Completed within the due window | ×1.2 |
| **Rescue** | Freshness was at 0 % (long overdue): reward doing it at all | ×1.1 + "Rescued!" message |
| **Flow** | 3rd+ action within 30 minutes of the previous one (shown quietly in the session summary, no pop-up counter) | ×1.25, ×1.5 from the 6th |
| **Streak** | Active daily streak | +1 % per streak day, capped at +30 % |
| **Full set** | Full watering round, full laundry cycle, all bins out, entire room checklist | +25 % flat bonus on the set |

**Anti-farming:** each trackable earns XP at most once per half-interval (completing "wipe counters" 5 times in a row gives XP once). Data-entry XP has daily caps. Undo within 5 s removes the XP.

**Implementation:** XP is calculated by a pure function `score(events, rules) → ledger`, shared between client and server (§9.3). The client shows rewards instantly; the server recalculates authoritatively. Rules are versioned, so rebalancing can recompute history.

### 7.5 Home Health

A single number (0–100 %) on top of the Today screen: the **effort-weighted average freshness** of all active trackables, also shown per room and module.

```
HomeHealth = Σ(freshness_i × weight_i) / Σ(weight_i),   weight = effort (S=1, M=2, L=3)
```

It's a status, not a score you lose. In the UI it's shown as **Garden %**, and it drives how lush the garden looks, as well as a few achievements ("In full bloom: Home Health ≥ 90 % for 7 days").

### 7.6 Levels

- XP required for level *n*: `round(100 × n^1.6)` cumulative. Level 2 at ~300 XP (first couple of days), level 10 after ~3–4 weeks, level 25 after ~6 months of normal use, with no hard cap.
- **Titles** every 5 levels: *Seedling → Sprout → Gardener → Grower → Groundskeeper → Head Gardener → Master Gardener → …*
- **Level-up rewards:** acorns, and every few levels a garden expansion (new bed, path, pond, tree) or a new color palette. Some features unlock in levels as light onboarding (e.g. "Power hour" at level 3, real-life rewards at level 5) so the app isn't overwhelming on day 1.

### 7.7 Streaks

- **Daily streak:** a day counts if you logged at least one action **or** nothing was due. This rewards consistency, not volume.
- **Streak freezes:** one is earned per 7 streak days (max 2 stored), and they can be bought with acorns. A missed day automatically uses a freeze.
- **Weekly streak:** a week counts if your Home Health averaged ≥ 70 %. It's more forgiving and the main long-term streak.
- **Per-trackable streaks:** "Watered Monty on time 12× in a row." Shown on the item and used by achievements.
- Vacation mode freezes all streaks.

### 7.8 Quests

- **Daily quests:** 3 per day, generated from what's actually due plus one "stretch" or "data" quest. Examples: "Water all due plants", "Complete 2 kitchen chores", "Cook something from your pantry", "Do a pantry sweep of the fridge", "Add a progress photo of a plant". All 3 done → a seed and bonus acorns.
- **Weekly challenge:** one bigger goal, e.g. "Cook 3 different recipes", "Get every room above 80 %", "Finish 3 full laundry cycles on time".
- **Seasonal events:** *Spring cleaning* (March/April: deep-clean chores give double XP, spring flowers to plant), *Repotting season* (April/May), *Harvest kitchen* (autumn: cook seasonal recipes, fruit trees bear fruit), *Winter lanterns* (December: lanterns and snowy garden items).
- Quest generation is rule-based with simple weights (§9.3), so it never asks for things that aren't due or set up.

### 7.9 Achievements (examples)

| Category | Achievement | Condition |
|---|---|---|
| Getting started | *First sprout* | Set up first room (your first garden bed) |
| | *Green thumb* | Add 5 plants |
| | *Cookbook* | 10 recipes in the library |
| Consistency | *Clockwork* | Any chore done on time 10× in a row |
| | *Unbroken* | 30 / 100 / 365-day streak |
| | *In full bloom* | Home Health ≥ 90 % for 7 days |
| Cooking | *Zero waste* | Cook 5 recipes with 100 % pantry coverage |
| | *Explorer* | Cook 20 different recipes |
| | *Regular* | Cook the same recipe 10× |
| Cleaning | *Fresh sheets* | Change sheets on time 6× in a row |
| | *Laundry legend* | 25 complete laundry cycles with no forgotten wet load |
| | *Never miss a bin* | Every trash pickup for 3 months |
| Plants | *Plant whisperer* | Give soil feedback 50× |
| | *Jungle* | 20 plants |
| | *Survivor* | Keep a plant for 1 year |
| Hidden | *Night owl* | Complete a chore after midnight |
| | *Rescuer* | Rescue 10 long-overdue chores |

Achievements are defined declaratively (JSON rules evaluated against events and stats), so adding more doesn't need code changes.

### 7.10 Feedback: subtle and calm

Logging should feel pleasant, never loud. Visual rules:
- **Palette:** muted greens, warm earth tones and off-white. Soft shadows, rounded shapes. Dark mode with deep green-grey.
- **Motion:** short, eased animations (150–300 ms). A check mark fills in, and a small "+12" fades upward and disappears. No bouncing, shaking or flashing. Respects the iOS *Reduce Motion* setting (`prefers-reduced-motion`).
- **No sound** by default. An optional soft chime (wood/bell) can be turned on in settings.
- **No haptics:** iOS doesn't expose vibration to web apps. This also fits the calm style.
- **Level-ups and achievements** appear as a quiet card ("Your garden grew: a new bed is ready") the next time you open the app, not as a pop-up mid-task. No confetti.
- **The garden changes gently:** weeds fade out, a flower opens, a plant in the greenhouse straightens up.
- **The weekly report** reads like a short letter from your garden, as a few calm swipeable cards.

---

## 8. Habit tracking and change detection

### 8.1 What is measured

For every trackable, from its events:

| Metric | Definition |
|---|---|
| **Actual interval** | Days between consecutive completions |
| **Mean & median interval** | Rolling 30 days and long-term baseline (90 days, excluding the last 30) |
| **Consistency** | Coefficient of variation of intervals (lower = more regular) |
| **On-time rate** | Share of completions inside the due window |
| **Lateness** | Median days late when late |
| **Skip rate** | Skips / (skips + completions) |
| **Time-of-day / day-of-week profile** | When you usually do it ("you vacuum on Saturday mornings") |

Module-level metrics: meals cooked per week and variety (distinct recipes per 30 days), shopping trips per week, laundry loads per week and cycle duration, Home Health trend, plant care on-time rate.

### 8.2 Change detection

A nightly job on the server compares recent behavior with the baseline. A change is reported when it's **meaningful and supported by enough data**:

| Signal | Rule (initial values, tunable) |
|---|---|
| **Interval drift** | Recent mean interval differs from baseline by ≥ 25 % with ≥ 4 recent samples and ≥ 6 baseline samples |
| **On-time rate drop/rise** | Change ≥ 20 percentage points between windows |
| **Neglect** | No completion for ≥ 2× the usual interval |
| **New routine** | A trackable without a schedule ("as needed") shows a consistent interval (CV < 0.3, ≥ 5 samples) → suggest making it a reminder |
| **Schedule mismatch** | You consistently complete earlier/later than the configured interval (≥ 5 samples within ±15 % of a different value) → suggest adjusting it |
| **Module trend** | e.g. meals cooked per week down ≥ 30 % compared to the baseline over 3 weeks |

For trackables with many data points, a simple **CUSUM** on the interval series detects a lasting shift earlier and with fewer false alarms than comparing averages. It's a small, well-known algorithm and easy to implement.

### 8.3 How changes are reported

- **Weekly report** (Sunday evening, also available as a page at any time):
  - Highlights: XP earned, streaks, quests, achievements, Home Health trend chart.
  - **"What changed"**: at most 3 items, positive ones first. Examples:
    - 📈 "You're cooking more: 5 meals/week, up from 3. 🎉"
    - 📉 "Bathroom cleaning has slipped from every 7 days to every 11 over the last month."
    - 🪴 "The fiddle-leaf fig needs water more often lately — maybe it's getting more sun?"
    - 🔁 "You take out the kitchen trash about every 3 days. Want a reminder?" [Yes] [No]
  - **Suggestions** with one-tap actions: adjust interval, create a reminder, move a chore to a better day ("You usually clean on Saturdays; move the bathroom from Wednesday?").
- **Insights page:** charts per module and per trackable (interval over time, heatmap calendar, time-of-day distribution).
- Tone: neutral and curious, never judgmental. Negative changes come with a helpful suggestion, never just a statement.

### 8.4 Auto-calibration

Accepted suggestions update `learned_interval_days`. For plants, soil and reservoir feedback updates intervals continuously (§6.4). Each trackable has an **"adaptive"** toggle (default on for plants, suggestion-only for chores). This is the main way the app stays low-maintenance: you never have to go back and edit intervals by hand.

---

## 9. Technical architecture

### 9.1 Key decisions (summary)

| Decision | Choice | Main reason |
|---|---|---|
| App type | **Progressive Web App (PWA)**, one codebase for phone and desktop | Install to home screen / desktop, push notifications, offline, no app store, instant updates. Can be wrapped natively later if needed. |
| Frontend | **React + TypeScript + Vite**, Tailwind CSS, Motion (animations) | Large ecosystem, great tooling, best-supported for AI-assisted development; Motion for the gentle garden and check animations |
| Language | **English only**, no i18n framework; dates and numbers formatted with `Intl` using the Swedish locale conventions (24 h, Monday first, metric) | You chose English; avoids i18n overhead |
| Local storage | **IndexedDB via Dexie.js** | Offline-first, reactive queries (`useLiveQuery`), mature |
| Backend | **Node.js + Hono + TypeScript** | Same language as the frontend, shared code (scoring, validation, scheduling); small and fast |
| Database | **SQLite** (WAL mode) via **Drizzle ORM** | Single user: SQLite is more than enough, zero ops, a single file to back up; Drizzle gives typed schema and migrations (switching to Postgres later is possible) |
| Shared logic | `packages/core` (pure TS): schedules, freshness, XP scoring, quests, validation (Zod) | Same results on client (instant) and server (authoritative) |
| Sync | Custom **push/pull sync**: append-only events + last-write-wins entity rows with a server sequence number | Simple and robust for one user on two devices; no CRDT library needed |
| Notifications | **ntfy** (self-hosted) for the iPhone; **Web Push (VAPID)** for the desktop (and as an iPhone fallback) | iOS Web Push can't show "Done"/"Snooze" buttons; the ntfy iOS app can. One channel per device avoids duplicates. |
| Hosting | **Docker Compose** on the existing Hetzner server, next to Minecraft, FoundryVTT and the website. Exposed ports configurable in `.env` (defaults 3100 and 3101). | Fits alongside the applications already running in Docker; the **existing Caddy** handles HTTPS |
| Backups | **Nightly snapshot** (SQLite + photos) on the server, copied weekly to your desktop | No backup storage exists today; this needs no extra service or cost (§12.3) |
| Auth | Single account, **passkey (WebAuthn, iCloud Keychain)** + password fallback, long-lived httpOnly session cookie; per-integration API tokens for Shortcuts and Home Assistant | Secure and frictionless on iPhone and desktop. No multi-user support needed. |

### 9.2 Why a PWA (and alternatives considered)

| Option | Pros | Cons | Verdict |
|---|---|---|---|
| **PWA** | One codebase; installable on iPhone (iOS 16.4+) and desktop; offline; no App Store or developer account needed; instant updates | iPhone limits (see below) | ✅ **Chosen for MVP** |
| React Native / Expo | Real native app, full notification and NFC APIs | Separate desktop solution needed; app store / sideloading; more build complexity | Later option, if PWA limits hurt |
| Tauri / Electron (desktop) + Capacitor (mobile) | Native wrappers around the same web app | More build pipelines for little gain in the MVP | Possible later wrapper: the PWA code is reused as is |
| Native (Swift/Kotlin) | Best UX | 2–3 codebases | ❌ |

**iPhone limits and how the design handles them:**

| iOS PWA limit | Workaround in this design |
|---|---|
| Web Push only after "Add to Home Screen" | Onboarding walks you through installing; ntfy is the main channel anyway |
| No action buttons on Web Push notifications | ntfy notifications with HTTP action buttons (§11.3) |
| No Web NFC | NFC tags trigger iOS Shortcuts automations |
| Not a share target | "Add to Tend" Shortcut in the share sheet |
| No vibration API | Not needed for a calm style |
| No home-screen widgets | A later Capacitor wrapper (below) |
| Website data can be cleared by iOS | The server is the source of truth; the app re-syncs on next open |

**Escape hatch:** because the app is a plain web app, it can be wrapped in **Capacitor** later without rewriting, if iPhone widgets, native notifications with actions, or native NFC become important. Running your own iOS build needs a free Apple ID (apps expire after 7 days) or the paid Apple Developer Program.

### 9.3 System overview

```mermaid
flowchart LR
  subgraph Devices
    P[iPhone PWA<br/>React + Dexie<br/>Service Worker]
    NA[ntfy iOS app]
    D[Desktop PWA<br/>React + Dexie<br/>Service Worker]
  end

  subgraph Hetzner["Hetzner server"]
    C[Existing Caddy<br/>also serves website,<br/>FoundryVTT]
    subgraph Stack["Tend stack (Docker Compose)"]
      API[API server<br/>Node + Hono<br/>port 3100, configurable]
      W[Worker<br/>scheduler & jobs]
      DB[(SQLite<br/>WAL)]
      N[ntfy<br/>port 3101, configurable]
      B[Nightly snapshots]
    end
  end

  HA[Home Assistant<br/>at home, future]
  BC[Backup copy<br/>on your desktop PC]
  WEB[Recipe websites]
  PUSH[Web Push service<br/>desktop browser]
  APNS[ntfy.sh relay → APNs]

  P <-->|HTTPS sync| C
  D <-->|HTTPS sync| C
  C --> API
  C --> N
  API <--> DB
  W <--> DB
  W -->|Web Push| PUSH --> D
  W --> N -->|wake-up only| APNS --> NA
  NA -->|fetch message,<br/>action buttons| C
  API -->|fetch + parse JSON-LD| WEB
  HA -.->|sensor readings| C
  DB --> B
  B -->|weekly copy| BC
```

**Components:**
- **Client (PWA):** UI, local DB (Dexie), outbox of pending changes, service worker (offline caching via Workbox, push handling, background sync where supported). Computes freshness, XP previews and the Today list locally, so the app is fully usable offline.
- **API server:** auth, sync endpoints, recipe import, file uploads (photos), notification action endpoint, integration endpoints (Shortcuts, Home Assistant), settings. Stateless apart from SQLite.
- **Worker:** the same codebase started in worker mode. Runs scheduled jobs:
  - every minute: due notifications, laundry timers, trash reminders (job table with `run_at`)
  - nightly: habit analytics and change detection, quest generation for the next day, XP ledger reconciliation, backup snapshot, cleanup
  - weekly: weekly report generation + push
- **Photos:** stored on disk (`/data/media`), resized to WebP thumbnails with `sharp` on upload, backed up with the rest.

### 9.4 Monorepo structure

```
life-planner/
├─ apps/
│  ├─ web/                  # React PWA (Vite, vite-plugin-pwa, Workbox)
│  │  ├─ src/features/      # today, cooking, cleaning, plants, game, insights, settings
│  │  ├─ src/db/            # Dexie schema, sync client, outbox
│  │  └─ src/sw/            # service worker: push, notification actions
│  └─ server/               # Hono API + worker entry points
│     ├─ src/routes/        # auth, sync, recipes/import, media, push
│     ├─ src/jobs/          # scheduler, notifications, analytics, reports, backup
│     ├─ src/importers/     # recipe JSON-LD
│     └─ src/db/            # Drizzle schema + migrations
├─ packages/
│  ├─ core/                 # pure TS, no I/O: schedule, freshness, scoring, quests,
│  │                        #   achievements, habit stats, change detection
│  ├─ schema/               # Zod schemas + shared types (entities, events, sync protocol)
│  └─ content/              # species catalog, room templates, achievements, quest templates (JSON)
├─ infra/
│  ├─ docker-compose.yml        # app, worker, ntfy
│  ├─ docker-compose.caddy.yml  # joins Caddy's Docker network, when used
│  ├─ setup.sh                  # first-time setup: secrets, ntfy users, prints the Caddy blocks
│  ├─ push.sh                   # used by the GitHub workflow: copies the code to the server
│  ├─ deploy.sh                 # on the server: builds, starts, goes back if it fails
│  ├─ restore.sh
│  ├─ copy-backup.ps1           # weekly copy to the desktop
│  └─ shortcuts/                # Phase 3: iOS Shortcuts for share-to-import, NFC, Siri
└─ docs/
   └─ DESIGN.md
```

Tooling: **npm** workspaces, **Vitest** (unit tests, especially `core`), **Playwright** (end-to-end tests for main flows), ESLint + Prettier. The Docker image is built on the server, so no registry is needed.

### 9.5 Key libraries

| Purpose | Library |
|---|---|
| Routing / data | TanStack Router, Dexie + `dexie-react-hooks` |
| UI | Tailwind CSS, Radix UI primitives (accessible dialogs, menus), lucide icons |
| Animations | Motion (short eased transitions only) |
| Charts | Recharts or visx |
| PWA | vite-plugin-pwa (Workbox) |
| Dates / recurrence | date-fns (+ date-fns-tz), `rrule` |
| Recipe parsing | `cheerio` for HTML + own JSON-LD extractor; `parse-ingredient` for ingredient lines |
| Server | Hono, Drizzle ORM, `better-sqlite3`, `web-push`, `@simplewebauthn/server`, `sharp`, Zod |
| Fuzzy matching | `fuse.js` (ingredient and search matching) |

### 9.6 Security and privacy

- HTTPS only through the existing Caddy (Let's Encrypt). HSTS. The published ports bind to `127.0.0.1` by default, so the app and ntfy aren't reachable from the internet except through Caddy.
- One account; passkey login, password (argon2id) as a fallback; session cookie `HttpOnly; Secure; SameSite=Lax`; CSRF protection through SameSite plus an origin check.
- **Notification action links** (ntfy "Done"/"Snooze" buttons) can't carry a session cookie, so each button calls `/api/actions/<token>` with a random single-use token, tied on the server to one trackable and one action. It expires after 48 h, and only its hash is stored.
- **Integration tokens** (iOS Shortcuts, Home Assistant) are separate, scoped (e.g. "log completions only"), and can be revoked in settings.
- ntfy runs with `auth-default-access: deny-all`; only the app (write) and your phone (read) have credentials.
- Rate limiting on login and on the recipe import endpoint (which fetches arbitrary URLs: block private IP ranges to prevent SSRF, limit response size, enforce timeouts).
- QR/NFC deep links contain only a trackable ID and require an active session.
- Server firewall (Hetzner Cloud Firewall / ufw): no new public ports. The app only needs the 80/443 that Caddy already uses (plus your existing Minecraft and other ports).
- Optional extra layer: put the app behind Tailscale or allow only your own devices. Not required, since the app has its own auth.
- No third-party analytics or trackers. All data stays on your server.

---

## 10. Data model

SQLite on the server, mirrored (relevant parts) in IndexedDB on the client. All IDs are **UUIDv7** generated on the client (time-ordered, offline-safe). All rows have `created_at`, `updated_at`, `deleted_at` (soft delete for sync), and a server-assigned `seq` (sync cursor).

### 10.1 Core

```sql
user            (id, display_name, timezone, settings_json)   -- exactly one row (single user)
room            (id, name, icon, color, sort)
trackable       (id, module, kind, title, icon, room_id,
                 subject_type, subject_id,          -- e.g. plant / laundry_type
                 schedule_type,                     -- interval | calendar | as_needed
                 interval_days, rrule, anchor_date,
                 due_window_pct, preferred_time, seasonal_json,
                 effort, checklist_json, adaptive, learned_interval_days,
                 plant_id, first_due_at,            -- when a new item is due for the first time
                 active_months_json,                -- e.g. fertilizing only April to August
                 dates_json, color, notes,          -- pickup days and color of a bin
                 laundry_type_id,                   -- finishing it puts this load in the hamper
                 paused_until, archived)
event           (id, type, subject_type, subject_id,
                 occurred_at, recorded_at, source, payload_json)  -- append-only
trackable_state (trackable_id, last_done_at, next_due_at, freshness,
                 streak, updated_at)                -- derived cache, rebuildable from events
```

### 10.2 Cooking

```sql
-- an ingredient is also its own pantry entry; stock is null when it isn't tracked
ingredient      (id, name, aliases_json, category, location,
                 stock,                           -- plenty | low | out | null
                 staple, best_before, restocked_at)
recipe          (id, title, source_url, servings, prep_min, cook_min, tags_json,
                 ingredients_json,                -- raw line, ingredient_id, quantity, unit, note, optional
                 steps_json, notes, rating)
shopping_item   (id, ingredient_id, checked_at,
                 amounts_json)                    -- quantity, unit, recipe_id (null = added by hand)
meal_plan_entry (id, date, slot, recipe_id, servings, note)   -- not built yet
```

### 10.3 Cleaning

```sql
-- chores are `trackable` rows with module = 'cleaning'
laundry_type    (id, name, wash_min, drying, dry_min)  -- drying: dryer | rack
laundry_load    (id, type_id, state,                  -- waiting | washing | drying | done
                                                      -- wet and dry follow from the end times
                 started_at, wash_ends_at, dry_started_at, dry_ends_at, done_at)
-- an outdoor bin is a `trackable` with kind = 'trash' and its pickup days in dates_json
```

### 10.4 Plants

```sql
-- the species catalog is code in packages/content, not a table; plant.species_id is its key
plant           (id, name, species_id, room_id, light, pot_type,  -- normal | self_watering
                 pot_size_cm, reservoir_ml, acquired_at, repotted_at, notes,
                 cover_media_id, archived)
media           (id, owner_type, owner_id, path, thumb_path, width, height, taken_at)
-- care tasks are `trackable` rows (kind: watering | refill | reservoir_check | fertilize | repot)
-- soil / reservoir feedback is in event.payload: {"soil":"wet|ok|dry"} / {"reservoir":"full|half|empty"}
sensor          (id, plant_id, kind, external_id,   -- external_id = Home Assistant entity_id
                 calibration_json, thresholds_json, last_seen_at)  -- future, table exists from day 1
sensor_reading  (sensor_id, measured_at, value)                      -- future
```

### 10.5 Gamification and insights

```sql
-- Built: reward, api_token, action_token and job. The other tables aren't needed so far:
-- XP, level, acorns, seeds, streaks, quests, achievements and flowers are calculated from `event`.
xp_ledger       (id, event_id, rule_version, xp, coins, breakdown_json, created_at)
level_state     (total_xp, level, coins, seeds, updated_at)         -- derived cache, one row
streak          (kind, current, best, last_counted_date, freezes)
quest           (id, period, kind, template_id, params_json, target, progress,
                 starts_at, ends_at, completed_at, reward_json)
achievement_def (id, rule_json, title, description, icon, hidden)    -- from packages/content
achievement     (achievement_id, unlocked_at)
garden_item_def (id, name, kind, price_coins, unlock_rule_json)      -- item | seed | expansion
garden_item     (id, def_id, acquired_at, x, y,                      -- placed in the garden
                 planted_at, growth_stage)                           -- seeds only
reward          (id, title, price)                                   -- real-life treats
reward_redemption (id, reward_id, redeemed_at)
insight         (id, kind, subject_type, subject_id, period, data_json,
                 created_at, seen_at, action_taken)
device          (id, label, channel,                                 -- ntfy | webpush
                 webpush_endpoint, webpush_keys_json, ntfy_topic, created_at)
api_token       (id, label, token_hash, created_at, last_used_at)  -- Shortcuts; can only add things
action_token    (id, trackable_ids_json, action, created_at, expires_at, used_at)  -- single-use notification buttons
job             (id, kind, run_at, payload_json, status, attempts)   -- worker queue
```

### 10.6 Why derived caches

`trackable_state`, `level_state` and `streak` can all be rebuilt from `event` (and `xp_ledger` from `event` + rule version). They exist so the Today screen and dashboards are fast. A `rebuild` command recomputes everything, which is also how a scoring rule change is applied retroactively.

---

## 11. Sync, offline and notifications

### 11.1 Sync protocol

The goal is to be simple and correct for one user with two devices (iPhone and desktop).

**Client side**
- Every change is written to Dexie **and** to an `outbox` table in the same transaction.
- A sync loop runs on app start, on reconnect, every 60 s while the app is open, and after each change (debounced 2 s).

**Push** — `POST /api/sync/push`
```json
{ "client_id": "…", "ops": [
  { "op": "event.append",  "data": { "id": "0193…", "type": "completed", … } },
  { "op": "upsert", "table": "plant", "data": { "id": "…", "updated_at": "…", … } },
  { "op": "delete", "table": "shopping_item", "id": "…", "deleted_at": "…" }
]}
```
- Events are idempotent by ID (insert or ignore). They never conflict.
- Row upserts use **last-write-wins by `updated_at`** (client clock, corrected by a server time offset measured during sync). For a single user this is fine: editing the same row on both devices at the same moment practically never happens.
- The server assigns a monotonically increasing `seq` to each accepted change and applies derived updates (trackable state, XP ledger).

**Pull** — `GET /api/sync/pull?since=<seq>`
- Returns all rows and events with `seq > since` (paged), including server-derived data (XP ledger, quests, insights, trackable state). The client stores the new cursor.

**Initial load / re-install:** a full pull. Photos are fetched lazily and cached by the service worker.

**Real-time (nice to have):** a Server-Sent Events stream `/api/sync/stream` announces "new seq available", so a change on the phone shows up on the desktop within a second.

### 11.2 Offline behavior

| Feature | Offline |
|---|---|
| Today screen, completing tasks, XP preview | ✅ full (computed locally with `packages/core`) |
| Shopping list in the store | ✅ full |
| Recipes, cook mode | ✅ (recipes and their images are cached) |
| Adding a recipe from a URL | ⏳ queued, imported when online |
| Push notifications | Need the server: they arrive when the phone has a connection |
| Authoritative XP, quests, achievements | Calculated by the server on next sync; the client preview is nearly always identical (same code) |

### 11.3 Notifications pipeline

1. At each reminder time (digest, trash evening, trash morning), the worker works out from the events what is due at that moment and creates one grouped `job` per channel. The job ID contains the date, so a reminder goes out at most once a day. If the server was off, a reminder up to 3 hours late is still sent; after that it is dropped.
2. Laundry timers create a job at `wash_ends_at` immediately when a load is started.
3. Jobs fire to each registered device through its channel:
   - **iPhone → ntfy.** The worker publishes to your private ntfy topic with a title, a message, a click URL (deep link into the PWA) and up to three **HTTP action buttons** ("Done", "Snooze until tomorrow"). Each button calls `/api/actions/<token>` (§9.6). The server logs the event, and the PWA picks it up on the next sync.
   - **Desktop → Web Push.** The service worker shows the notification with action buttons and handles them the same way.
4. **ntfy on iOS:** a self-hosted ntfy server can't send to Apple's push service directly. With `upstream-base-url: https://ntfy.sh`, your server sends only a content-free wake-up (the message ID) through ntfy.sh. The ntfy app then fetches the actual message from your server. Message content never leaves your server.
5. **Fallback:** if ntfy is unavailable or you'd rather not use it, the iPhone can use Web Push instead (installed PWA, iOS 16.4+). Tapping a notification then opens a focused one-tap confirmation screen, since iOS Web Push has no action buttons.

**Badge:** the installed PWA sets its icon badge (`navigator.setAppBadge`) to the number of items due today.

**To verify in Phase 0:** ntfy action buttons on the current iOS app version, and delivery while the phone is in Focus/Sleep mode (time-critical trash and laundry notifications may need a Focus exception for ntfy).

---

## 12. Deployment on Hetzner

### 12.1 Requirements

The server already runs a Minecraft server, FoundryVTT and a website behind Caddy. Tend is light (≈150–250 MB RAM for API + worker + ntfy, near-zero CPU when idle). It runs alongside them and shares the existing Caddy. Needed:
- Two subdomains with A/AAAA records to the server, e.g. `tend.<your-domain>` (app) and `ntfy.<your-domain>` (notifications). HTTPS is mandatory for PWAs and push.
- Docker + Docker Compose (already in use on the server).
- Two free host ports. Defaults are `3100` (app) and `3101` (ntfy). Both are set in `.env` with `APP_PORT` and `NTFY_PORT`, so any free port works. `BIND_ADDR` sets the address they listen on (default `127.0.0.1`).

To keep Minecraft smooth, the containers get modest resource limits (`cpus: 0.5`, `mem_limit: 512m` for the app).

### 12.2 Compose stack

The stack is in `infra/docker-compose.yml`: `app` (API and web app), `worker` (same image) and `ntfy`. `infra/setup.sh` creates `.env` with the secrets, creates the ntfy users (Tend may only send, the phone may only read), starts everything and prints the Caddy blocks. The steps are in the [README](../README.md).

ntfy's key settings: `upstream-base-url: https://ntfy.sh` (needed for instant iOS delivery, §11.3), `auth-default-access: deny-all`, `behind-proxy: true`.

**Caddy:** the site blocks go into the existing Caddyfile, followed by a `caddy reload`. Caddy obtains the certificates automatically. What to proxy to depends on where Caddy runs:

*Caddy in Docker* (the likely case, since your applications run in Docker). Inside a container, `127.0.0.1` is the container itself, so Caddy can't use the published ports there. Instead, `setup.sh` puts both on Caddy's network with `docker-compose.caddy.yml`:

```yaml
services:
  app:  { networks: [default, caddy] }
  ntfy: { networks: [default, caddy] }
networks:
  caddy: { external: true, name: "${CADDY_NETWORK}" }   # the network your Caddy container is on
```

```caddy
tend.<your-domain> {
    reverse_proxy tend-app:3000
}
ntfy.<your-domain> {
    reverse_proxy tend-ntfy:80
}
```

*Caddy on the host:* no extra file. Proxy to `127.0.0.1:3100` and `127.0.0.1:3101`, or whichever ports you set.

Avoid `BIND_ADDR=0.0.0.0`: Docker's published ports bypass `ufw`, so the app would be reachable without HTTPS unless the Hetzner Cloud Firewall blocks the port.

SQLite with WAL handles one writer process plus readers well. The API and worker coordinate writes through short transactions (`busy_timeout` set), which is plenty at this scale. If that ever becomes a limitation, the worker can run inside the API process.

### 12.3 Operations

- **Deploy:** a push to `main` runs the GitHub workflow `.github/workflows/deploy.yml`: all tests, then `infra/push.sh` copies the code over SSH (rsync, pinned host key) and `infra/deploy.sh` builds and starts it on the server. If the new version isn't healthy within 3 minutes, the previous image is started again. The database isn't rolled back, so migrations must stay additive. First-time setup stays manual, because `setup.sh` prints passwords. Steps are in the [README](../README.md#deploy-from-github).
- **Migrations:** Drizzle migrations run automatically on app start.
- **Backups:** there is no backup storage today, so the MVP uses what you already have:
  - Every night the worker writes a consistent SQLite snapshot (`VACUUM INTO`) and a copy of new photos to `./backups` on the server. It keeps 7 daily and 4 weekly database snapshots. This covers mistakes and bad migrations, but **not the loss of the server**.
  - A small script on your desktop, run weekly by Windows Task Scheduler, copies `./backups` over SSH. This is the off-server copy. In the worst case you lose the days since the last copy, minus whatever your devices still hold locally.
  - If the last desktop copy is older than 14 days, the weekly report says so. The script marks each successful copy in the backup folder.
  - A restored database gets a new ID. Devices notice, and upload everything they still hold that is newer than the backup. A Hetzner Storage Box can be added later as a second target without other changes.
- **Monitoring:** a `/healthz` endpoint; Uptime Kuma (or a simple ntfy alert from a cron job) if the app is down. The worker reports failed jobs to ntfy.
- **Local development:** `npm run dev` runs Vite + server with a local SQLite file. Desktop Web Push can be tested on `localhost` in Chrome. iPhone testing needs HTTPS, so use a `tend-dev.<your-domain>` subdomain on the server or a tunnel.

---

## 13. Future extensions

The core primitives (trackable, event, schedule) make these mostly additive.

### 13.1 Plant moisture sensors (through Home Assistant)

You plan to run Home Assistant at home, so **Home Assistant is the sensor hub** and Tend never talks to sensor hardware directly.

```
 Sensors ──Zigbee/BLE/Wi-Fi──▶ Home Assistant (at home) ──HTTPS push──▶ Tend /api/sensors/ingest (Hetzner)
```

- **Hardware (any device Home Assistant supports):** Zigbee soil moisture sensors (through ZHA or Zigbee2MQTT), Bluetooth plant sensors (e.g. Xiaomi "Mi Flora"-type, through a Bluetooth proxy), or DIY ESP32 boards with capacitive sensors (v1.2/v2.0; avoid resistive ones, which corrode) flashed with ESPHome.
- **Direction: Home Assistant pushes to Tend.** A Home Assistant automation (or a small custom integration later) sends readings with a `rest_command` to `/api/sensors/ingest`, using a scoped API token. Home Assistant never has to be reachable from the internet. Tend stores readings in `sensor_reading`, keyed by the Home Assistant `entity_id`.
- **Mapping:** in Tend's plant settings, choose "Link sensor", then pick from entity IDs Tend has seen in recent readings.
- **Processing:** calibration per sensor (dry/wet raw values → 0–100 %, unless Home Assistant already reports %). When moisture drops below the plant's threshold, the plant's watering becomes due. **The sensor replaces the schedule** for that plant, and the schedule comes back as a fallback if the sensor has sent nothing for 24 h.
- **Self-watering pots:** a reservoir level sensor (float switch or capacitive strip on ESPHome) reports through the same path.
- **Gamification:** "Watered within 12 h of the sensor alert" → on-time bonus; a moisture chart on the plant page; the greenhouse sprite droops slightly when the sensor says it's dry.
- **Other Home Assistant ideas** using the same push path: a smart plug on the washing machine detects the end of a cycle (power drop) and moves the laundry load to "wet" automatically; a door sensor on the balcony triggers a "check balcony plants" reminder.

### 13.2 Other ideas

- **New modules:** finances (bills, subscriptions), health (medication, workouts), car/bike maintenance, documents and warranty expiry, birthdays and gifts. All use trackables + events.
- **LLM features (optional):** recipe import from photos, weekly meal plan suggestions from pantry + preferences, natural-language quick add, a friendlier weekly report text. Calls go through the server so API keys stay off devices.
- **Widgets / watch:** with a Capacitor wrapper, iPhone home-screen and lock-screen widgets for "Today", and Apple Watch quick logging.
- **Barcode scanning** in shopping mode to add pantry items (Open Food Facts database).

---

## 14. Roadmap

| Phase | Content | Outcome |
|---|---|---|
| **0 — Foundation** (≈1 week) | Monorepo, `core` package (schedule, freshness, scoring) with tests, Dexie + server schema, sync push/pull, passkey auth, Docker deploy next to the existing services with a Caddy site block, ntfy set up and tested on the iPhone (including action buttons) | Empty app installed on iPhone and desktop, data syncs, a test notification arrives |
| **1 — MVP trackables** (≈2 weeks) | Rooms, chores, room templates, Today screen, one-tap complete/snooze/skip, plants with species presets, normal & self-watering pots, watering round, trash with manually entered pickup dates, daily digest + trash reminders through ntfy with "Done" buttons, XP + levels + Garden %, basic garden view | Usable daily for cleaning, plants and trash |
| **2 — Cooking** (≈2 weeks) | Recipes (URL import, manual, cook mode), ingredients, pantry with stock levels, shopping list with merge, auto-stock, "what can I cook?", "cooked it" flow | Full cooking loop |
| **3 — Laundry & game depth** (≈1–2 weeks) | Laundry state machine with server timers, streaks + freezes, daily quests, achievements, acorns + seeds, real-life rewards, QR deep links, iOS Shortcuts (share-to-import, NFC, Siri) | Fun, sticky daily loop |
| **4 — Habits** (≈1 week) | Habit stats, change detection, weekly report, interval suggestions, adaptive plant watering, insights charts | App learns and reports changes |
| **5 — Polish** | Garden growth (seeds, expansions, items, real seasons), companion, seasonal events, meal plan, predicted shopping needs, SSE live updates | Delight |
| **Later** | Home Assistant sensor integration (once Home Assistant is running), new modules, LLM features, Capacitor wrapper for iPhone widgets | Expansion |

Timings assume part-time, AI-assisted development and are rough.

### 14.1 Status

**Phase 0 is built and tested locally**, including the full Docker setup behind a Caddy container. Two outcomes need your server and phone: the deployment itself, and the ntfy buttons and delivery on the iPhone (§11.3).

Moved out of Phase 0 on purpose:
- The app isn't quite empty: you can add, complete, undo and remove simple interval chores, because sync can't be tried without data.
- Streak and full-set XP bonuses come in Phase 3, with streaks and rounds.
- API tokens for Shortcuts and Home Assistant come with those features.

**Phase 1 is built and tested locally:** rooms with templates, chores, plants with 59 species, bins, the watering round, the daily digest and trash reminders, XP, levels and the garden view. Delivery to the iPhone still needs your server.

How it works where the design left room:
- Due dates count in whole days: something due today is due from midnight, not from the exact time you last did it.
- A new room's chores are spread over the first two weeks, so the first day isn't a wall of tasks.
- "Done quickly" on a chore resets half the interval and earns half the XP.
- Fertilizing (April to August) and repotting (March to May) rest outside their season and don't lower the garden percentage.
- All bins with the same pickup day earn XP once.
- "All watered" in a notification skips plants you already watered in the app.
- The server calculates what is due from the events when it sends a reminder, so the `trackable_state` and `xp_ledger` tables aren't needed so far.

Left out of Phase 1:
- **Later, no phase yet:** plant photos, light, pot size and repotting date, checklists inside a chore, natural-language quick add, vacation mode, "bring the bins back".
- **Phase 3 (built):** power hour, streaks and full-set bonuses.
- **Phase 4:** reservoir checks, soil feedback and the gentle nudge, together with adaptive watering.

**Phase 2 is built and tested locally:** recipes from a link or by hand, ingredient matching in Swedish and English, scaling, cook mode with timers, "Cooked it", pantry levels, the shopping list, "what can I cook?", a dinner idea on Today and the best-before reminder in the digest.

How it works where the design left room:
- Tend links an ingredient by itself only when it is sure. For near matches ("almond milk" and "milk") it asks, and remembers the answer. Two ingredients can be merged later.
- Salt, pepper, oil and water count as being at home until you mark them as out.
- The pantry is updated when you tap "Done shopping", not at each tick, so a wrong tick does nothing.
- Adding the same recipe to the list again replaces its amounts instead of doubling them.
- Cooking timers run in the app, with a sound. If the app is in the background, the server sends a notification instead.
- For a range ("2-3 carrots") the shopping list uses the higher number and timers use the lower one.

Left out of Phase 2:
- **Phase 3 (built):** sending a page to Tend from the iPhone share sheet.
- **Phase 4:** predicted shopping needs.
- **Phase 5:** meal plan.
- **Later, no phase yet:** recipe photos (together with plant photos), several shopping lists, and learning the order of a store. The list uses a fixed order of store sections.

**Phase 3 is built and tested locally:** laundry with server timers, streaks and freezes, daily and weekly quests, 19 achievements, acorns, seeds and flowers, your own rewards, quick clean, QR labels with links, and keys for iPhone Shortcuts. The Shortcuts themselves have to be made on the iPhone. Settings has the steps.

How it works where the design left room:
- A load has a wash time per type, remembered from the last load. A finished wash gives one notification and one nudge after 45 minutes. A drying rack never rings between 22 and 07. A dry load gives one more reminder the next evening.
- Setting up laundry links "Change sheets" to the sheets load. Any chore can add a load to the hamper when you finish it.
- A streak day is missed only if something was due and you did nothing. Bins count on the pickup day, not the evening before. Editing a chore never breaks an old streak.
- Quests are picked from how things stood in the morning, the same on every device. Finished quests from the last week are still paid, for example after a notification button did the job.
- An earned reward is stored as an event with an id made from its name, so two devices can't both be paid. It stays yours if you undo the task.
- The full-set bonus needs at least three plants or three chores in a room, and is paid once a day.
- Freezes cost 60 acorns and seeds 30. At most two freezes are stored.
- Level-ups and achievements wait for the next time you open the app.
- One word, "laundry", moves the most urgent load one step on. A single NFC tag on the washer covers the whole cycle.
- A Shortcut key can log things, add to the shopping list and add recipes. It can't read anything. Only its hash is stored.

Left out of Phase 3:
- **Later, no phase yet:** loads that add themselves when a type is due. Use a chore like "Wash towels" that adds the load.
- **Phase 4:** the "Plant whisperer" achievement (needs adaptive watering) and laundry statistics.
- **Phase 5:** garden items, themes and expansions to buy with acorns.

**MVP definition of done:** the app is installed on your iPhone and desktop; you can see what's due today, log chores/plants/trash with one tap (also from an ntfy notification), import recipes and generate a shopping list from them, track pantry levels, earn XP and levels, and backups run nightly with a weekly copy on your desktop.

---

## 15. Decisions and remaining questions

### 15.1 Decisions (answers to the v1 open questions)

| # | Question | Answer | Effect on the design |
|---|---|---|---|
| 1 | Theme | **A garden** | Rooms are garden beds, houseplants live in a greenhouse, seeds grow with consistency, acorns as currency, gardener titles (§7.2–7.9). Working name changed from *Hearth* to *Tend*. |
| 2 | Household | **Only me** | No household/multi-user model: `household_id`/`user_id` columns removed, sharing removed from the roadmap (§10). |
| 3 | Devices | **iPhone** (+ desktop) | ntfy is the iPhone notification channel in the MVP (for action buttons); NFC, share sheet and Siri go through iOS Shortcuts; iOS limits documented (§9.2, §11.3). |
| 4 | Hosting | Existing server with **Minecraft, FoundryVTT, website on Caddy**, applications in **Docker**; ports must be configurable | Docker Compose stack with ports set in `.env` (defaults 3100/3101); the existing Caddy is reused; resource limits protect Minecraft (§12). |
| 5 | Trash calendar | **Enter dates manually**, no document or API import | Calendar date picker with an optional repeat and a reminder when dates run out (§5.4). |
| 6 | Home Assistant | **Not yet, planned** | Home Assistant becomes the sensor hub and pushes readings to Tend; no MQTT broker on Hetzner (§13.1). |
| 7 | Language | **English** | No i18n framework; Swedish locale conventions for dates, units and recipe parsing (§9.1, §4.1). |
| 8 | Game feel | **Subtle and calm** | No confetti, sound off, short soft animations, quiet level-up cards, "Flow" instead of a combo counter (§7.10). |
| 9 | Backup storage | **None available** | Nightly snapshots on the server plus a weekly copy to the desktop; no paid storage (§12.3). |
| 10 | Name | ***Tend*** | Final. |

### 15.2 Needed at deployment

Nothing blocks development. Two values go into the configuration when the app is first deployed:

1. The two subdomains, for the app and for ntfy.
2. The name of the Docker network your Caddy container uses, if Caddy runs in Docker.
