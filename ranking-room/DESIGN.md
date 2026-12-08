# BCD Official Ranking Room — Design & Plan (v1)

*December 7, 2026. Covers the eight planning items in section 19 of the brief: architecture, database, user flows,
media, bracket engine, security, roadmap and cost.*

## 0. The decisions, in plain words

| Question | Decision | Why |
|---|---|---|
| Where does it run? | **On your PC**, as one app you double-click (like BCD_IDENTIFY). | $0, no accounts, no card, nothing to set up. |
| How do participants reach it? | A **public https link made automatically** when the app starts (Cloudflare "quick tunnel", a small program bundled in the app, **no account**). | Works on any phone or computer, encrypted, no router setup. |
| Where are the videos? | **On Mega, where they already are.** You share one folder link; participants' phones download each clip **straight from Mega** and play it in the app's own player. | Your PC sends no video, so your home internet is not a bottleneck. **Tested**: your clip downloaded, decrypted and played in 1.5–3.5 s in browsers emulating an iPhone and an Android phone. |
| Images / text-only entries | Supported. Images can come from Mega or be added from your PC (shrunk to ~100 KB). | The brief says video is optional. |
| Technology | Python + FastAPI + SQLite on the PC, plain HTML/CSS/JavaScript pages (no build tools), bundled `cloudflared`. | Same proven runtime that already works on your Surface; a single file database is easy to back up and move. |
| Can it move online later? | Yes. Nothing in the design ties it to your PC: the same app can later run on a free or cheap server, with the same database and the same links format. | The brief asks not to depend on something hard to replace. |

**What you must accept with "free and on my PC":**
1. Your PC must be **on, awake and online** while people are voting. The app keeps Windows from sleeping while it runs.
   If the PC is off, links say "can't reach" until it is back; nobody loses progress.
2. The quick-tunnel address changes when the app restarts. Invitation codes stay valid; the app shows
   **"Copy everyone's new links"** (one message per person) so re-sending takes a minute. Leaving the app running
   through a competition avoids it. *Later option:* a permanent address for about $10/year (a domain), not needed now.
3. Cloudflare calls quick tunnels a testing feature: no uptime promise and ~200 requests in flight at once. With
   videos coming from Mega, that is ample for hundreds of participants spread over days.

---

## 1. Architecture

```mermaid
flowchart LR
  subgraph PC["Your PC (Windows)"]
    ORG["Organizer dashboard<br/>http://127.0.0.1:8770<br/>(only reachable from this PC)"]
    APP["Ranking Room server<br/>FastAPI + SQLite"]
    PART["Participant site<br/>http://127.0.0.1:8771"]
    CF["cloudflared<br/>(quick tunnel)"]
    DB[("ranking.sqlite<br/>+ nightly backups")]
    ORG --- APP --- PART
    APP --- DB
    PART --- CF
  end
  CF <-->|https| EDGE["random-words.trycloudflare.com"]
  PHONE["Participant's phone / computer"] <-->|"pages, picks (tiny)"| EDGE
  PHONE <-->|"video bytes (encrypted, ~2 MB/clip)"| MEGA["Mega (your shared folder)"]
  APP <-->|"folder listing, names, thumbnails"| MEGA
```

* **Two doors, one app.** The organizer dashboard listens only on `127.0.0.1:8770` and is **never** put on the
  tunnel. The tunnel points only at the participant port, which has only participant routes. Nobody on the internet
  can reach the dashboard, even by guessing URLs.
* **Video path:** the server gives a participant's browser only the clip id and key for the matchups it is about to
  show. The browser fetches the encrypted bytes from Mega, decrypts them with the browser's built-in WebCrypto
  (AES-CTR) and plays them from memory. Upcoming clips are pre-fetched one matchup ahead.
* **Fallback video path:** if a clip cannot be fetched from Mega (outage, quota, removed link), the browser asks
  the PC instead; the PC downloads that clip from Mega once, keeps it in its cache, and serves it. The participant
  only sees a short "loading". The dashboard shows how often this happened.
* **Pages:** mobile-first, dark, plain JavaScript with no framework and no build step. Fast on old phones, nothing
  to compile.

## 2. Database (SQLite)

```
seasons(id, name '2026', status active|archived, created_at, archived_at, age_gate 0|1)

-- Library (permanent, shared by all seasons)
sources(id, kind 'mega_folder'|'local', url, folder_handle, folder_key, last_sync_at, sync_report_json)
media(id, source_id, kind video|image, mega_handle, mega_key, mega_parent, name, description,
      size_bytes, duration_s, width, height, thumb_path, local_path, status ok|missing|error,
      content_hash, created_at)
entries(id, kind 'subject'|'play', parent_entry_id NULL,   -- a 'play' may belong to a subject (Luka → Luka's dunk)
        name, description, thumb_media_id, metadata_json, active 0|1, source_folder_handle, created_at)
entry_media(entry_id, media_id, sort, PRIMARY KEY(entry_id, media_id))   -- reuse, never duplicate
stat_defs(id, competition_id, key, label, sort, shown 0|1, format)       -- per competition
entry_stats(entry_id, competition_id NULL, key, value)                    -- NULL competition = library default

-- Competitions
competitions(id, season_id, name, description, status draft|published|closed, type 'bracket',
             media_mode random|fixed|manual, random_scope competition|matchup|participant,
             show_stats 0|1, require_watch_s 0, allow_edit_after_submit 0|1,
             opens_at, closes_at, seed, published_at, created_at, updated_at)
competition_entries(competition_id, entry_id, seed_no, fixed_media_id NULL, allowed_media_json NULL)
rounds(id, competition_id, idx, name, match_size 2|3, advance_count 1|2)
matches(id, competition_id, round_id, idx, size 2|3, advance_count, rule 'pick_one'|'rank')
slots(id, match_id, idx, source 'entry'|'winner'|'bye', entry_id NULL, from_match_id NULL, from_place NULL)
match_media(match_id, entry_id, media_id)                                -- manual assignment (option C)
media_choice(competition_id, scope_key, entry_id, media_id)              -- frozen random picks (refresh-proof)

-- Participants
participants(id, season_id, name, telegram, token, status invited|active|revoked,
             expires_at, created_at, registered_at, last_seen_at, age_ok_at)
assignments(competition_id, season_id, published_at)                    -- what every participant in the season gets
runs(id, participant_id, competition_id, status not_started|in_progress|submitted,
     started_at, submitted_at, champion_entry_id, client_version)
picks(id, run_id, match_id, seq, ranking_json, winner_entry_id, decided_ms, created_at, superseded_at NULL)
events(id, at, kind, participant_id, detail_json)                       -- audit, rate-limit and fraud signals
settings(key, value)
```

Notes: picks are **appended, never overwritten** (`superseded_at` marks replaced ones), which gives undo, history and
a full audit trail for free. A season's results are never touched by later seasons.

## 3. User flows

```mermaid
flowchart TD
  subgraph Organizer
    O1[Open app] --> O2[Season 2026] --> O3[Library: paste Mega folder link → entries + clips]
    O3 --> O4[New competition: name, description]
    O4 --> O5[Pick entries] --> O6[Media rule per entry: random / fixed / manual]
    O6 --> O7[Stats: choose + order, on/off] --> O8[Bracket: auto with byes → drag to edit]
    O8 --> O9[Preview as a participant] --> O10[Publish]
    O10 --> O11[Participants: add names → copy invite messages] --> O12[Live progress]
    O12 --> O13[Results: per person, aggregate, charts] --> O14[Export CSV / copy / reports]
    O14 --> O15[Close season → archive → new season]
  end
  subgraph Participant
    P1[Open invite link] --> P2[Welcome: name, Telegram or N/A, 18+ if switched on]
    P2 --> P3[My competitions: not started / in progress / done, %]
    P3 --> P4[Matchup: two clips side by side or stacked]
    P4 -->|tap or swipe| P5[Pick saved → winner advances → next matchup]
    P5 -->|undo / back| P4
    P5 --> P6{Bracket done?}
    P6 -->|no| P4
    P6 -->|yes| P7[Review my bracket → change any pick] --> P8[Submit]
    P3 -. leave any time, resume later .- P4
  end
```

## 4. Media architecture

* **Sync from Mega (on your PC):** the app reads the shared folder: subfolders become entries, files become clips
  (name, Mega description, size, Mega's own thumbnail and preview image). Re-sync adds new clips, marks removed ones
  "missing" (never deletes history), and never re-downloads what it already knows.
* **Selection rules** (per competition, with per-entry overrides):
  * **Random** — scope *competition* (one clip per entry for the whole contest), *matchup* (**default**: same clip for
    everyone in a given matchup) or *participant* (each person can get a different clip).
  * **Fixed** — always this clip.
  * **Manual** — this clip in this matchup.
  Random choices are computed from a stored seed and **written to `media_choice` the first time they are used**, so
  a refresh, a restart or a library change never swaps a clip someone already saw.
* **Formats:** Mega clips are played as they are (your test clip: H.264, 464×848, 1.7 MB, plays everywhere).
  Clips added from the PC are converted once with ffmpeg to H.264 MP4, ≤720p, "faststart", with a thumbnail.
  The dashboard flags any clip a phone can't play (e.g. HEVC from an iPhone) and offers to convert it.
* **Bandwidth:** only the current matchup plays; the next matchup's two clips are pre-fetched; nothing further
  ahead. Clips are kept in memory during a session, so a winner that shows up again doesn't download again.
  Dashboard shows: clips served, from Mega vs fallback, estimated MB per participant, PC cache size.
* **Limits:** a warning at 50 MB per clip or 3 minutes; storage meter for the PC cache (default cap 5 GB).

## 5. Bracket engine

**Model.** A bracket is a list of rounds; a round has matches; a match has 2 or 3 **slots**. A slot is filled by
an entry, by "place N of match M" (a winner), or is a bye. `advance_count` says how many leave each match
(1 normally; for a triple threat the organizer chooses **pick one winner** or **rank all three, top two advance**).

**Automatic structure for any number of entries (7, 13, 37, 91, 94, 100…):**
* Head-to-head: bracket size = next power of two (94 → 128); byes = 128 − 94 = 34. Seeds are placed in standard
  order (1 v 128, 64 v 65, …) so **byes go to the top seeds** and are spread evenly; nobody meets a bye twice.
  A bye is never shown to participants: the entry simply appears in the next round.
* Triple threats: choose per round (e.g. "round 1 as triple threats"); the generator fills groups of three and adds
  byes so the next round's count works out, preferring the fewest byes.
* Seeding: library order, random (stored seed), or drag to reorder.

**Manual editing:** drag entries between slots, swap, add/remove a bye, change a match from 2 to 3 entries, rename
rounds, change who advances. Every change is validated live (each match feeds exactly one later slot; no orphans; one
final); invalid states are shown in red and block publishing, never silently "fixed".

**Per-participant play:** round 1 is the same for everyone. Later matches are built from **that participant's own
picks** (their Luka-vs-Abbie may be someone else's Luka-vs-Dax). Matches are shown round by round, then a summary.

**Undo and edits:** *Undo* removes the last pick. *Changing an earlier pick* recomputes the bracket and clears only
the later picks that included the old winner; the participant sees "this changes 3 later matchups" before confirming.

**Tests:** every size 2–130 for head-to-head and 3–100 with triple threats (structure valid, correct bye count,
everyone reachable, exactly one champion), random play-throughs, undo/edit cascades, and hand-edited brackets.

## 6. Security and privacy plan

| Risk | Protection |
|---|---|
| Someone reaches the dashboard | Dashboard listens on 127.0.0.1 only and is never tunneled. Optional PIN. |
| Guessing invitation links | 128-bit random codes (`/i/K7Q2…`). *Built version:* codes are stored as-is in the database on the organizer's PC so links can be copied again at any time (the database never leaves that PC); repeated bad codes from one address are slowed then blocked. |
| A link is forwarded or leaked | Revoke it, or "replace link" (old one stops instantly, progress kept). Optional expiry date. |
| Seeing other people's picks | Every participant request is limited to that participant's own data; no listing endpoints exist on the participant port. |
| Automated / spam submissions | Rate limits per link and per address; picks faster than a clip could load are flagged for you (not blocked); a hidden form field catches bots. |
| Eavesdropping | Participants connect over https (Cloudflare); Mega bytes are encrypted end to end and decrypted only in the browser. |
| Mega links copied by a technical participant | Unavoidable (the browser must get the key); keys are only handed out for clips in matchups the person is about to see. Advice: keep competition clips in a dedicated Mega folder. |
| Data loss | Nightly automatic backup (last 14 kept) + "Back up now"; optional copy to a folder you choose (e.g. OneDrive). Restore = pick a backup and restart. |
| Deletion requests | "Delete participant" removes their name, Telegram and picks (results recalculated). |
| Retention | Default: kept until you delete or archive a season; archived seasons keep results but can be anonymised in one click. Written in `PRIVACY.md`. |
| Age | Optional "I am 18 or older" check per season, recorded with time. |

## 7. Development roadmap

Each phase ends with something you can run and test; updates arrive as small zips that keep your data.

| Phase | What you get |
|---|---|
| 1 Foundation | App starts, two ports, public link appears, database, backups, health check. |
| 2 Organizer dashboard | Seasons, competitions list, settings, live status of the public link. |
| 3 Library | Paste Mega folder link → entries and clips with thumbnails; text and image entries; stats; reuse. |
| 4 Competition + bracket | Creation steps 1–10, auto bracket with byes, drag-edit, triple threats, media rules, preview. |
| 5 Invitations | Add participants (paste a list), invite messages ready for Telegram, revoke/replace/expiry, welcome screen. |
| 6 Head-to-head | The swipe/tap matchup screen, Mega playback, pre-fetch, fullscreen, mute, stats panel. |
| 7 Persistence | Auto-save every pick, undo, back, edit before submit, resume after closing or losing signal (offline queue). |
| 8 Results | Per-person bracket, aggregate %, champions, completion; CSV, copy, printable reports. |
| 9 Seasons | Archive, new season, history browser. |
| 10 Hardening | Tests for odd sizes, 50 simulated participants at once, interrupted sessions, Mega failures, phone/tablet/desktop checks. |

**First delivery: phases 1–7** (a full working loop: create → invite → vote → resume), then 8–10.

## 8. Cost estimate

| Item | Cost |
|---|---|
| App, database, public link (quick tunnel) | **$0** |
| Video storage and delivery (your existing Mega account) | **$0** |
| Electricity for keeping the PC on during a competition | a few cents a day |
| *Optional later:* permanent address (domain + named tunnel) | ~$10/year |
| *Optional later:* run it online so the PC can be off | $0 (free plans, sign-in needed) to ~$5/month |

## 9. Problems anticipated, and improvements suggested

* **Telegram workflow:** one-click "copy invite message" per person (with their name and link), a "who hasn't
  finished" list with Telegram usernames for reminders, and a deadline per competition.
* **Consensus bracket:** the group's combined bracket (most-picked winner at each step), a nice thing to post.
* **Optional "show me the group results"** to participants after a competition closes (off by default).
* **Watch-before-pick option:** require N seconds of a clip before the pick buttons unlock (off by default).
* **Mega throttling:** Mega limits free downloads per viewer's IP (quota not published). A full 94-entry bracket at
  ~2 MB a clip is ~190 MB per person, which should be fine; the PC fallback covers anyone who hits it.
* **iPhone HEVC clips** won't play in some browsers: the library flags them and the PC can convert a copy.
* **Not yet tested:** real iPhones/Safari (only phone emulation in Chromium so far), a Mega *folder* link (only a
  single file so far), Windows itself. All three are first-delivery checks.
