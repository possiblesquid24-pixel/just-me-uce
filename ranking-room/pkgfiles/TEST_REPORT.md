# Test report — BCD Official Ranking Room 1.4

## 1.4 — copy everything, notifications, profile pictures, sound, video loading fixes

**New end-to-end test (29 checks, all pass), clicked through the real screens with emulated phones.**
- Profile pictures: the picker suggested 6 clear moments from BK's video; one was framed (zoom + drag) and saved.
  Maddie's was uploaded instead. Both showed on the organizer cards, next to the names on voters' cards, and on the
  champion screen.
- Notifications: Windows notifications (recorded in the test) when Alex joined, started voting and finished
  Thiccest; "Latest activity" listed them. With "only when someone finishes", a new person joining didn't notify.
- Copy everything so far: one document with champion picks, round-by-round vote counts per match
  (e.g. "M1: BK 1 · Maddie 1 → tie"), each person's picks round by round, finished and still voting.
- Sound: videos start muted; the speaker button gives the first video sound; after it played through the sound moved
  to the second; tapping a video switched to it; the next matchup started with sound without another tap; a phone
  that blocks sound until a tap showed "Tap for sound", and one tap played it.
- Video problems: Cadance's HEVC video was flagged by "Check videos" with the fix. On the iPhone it said "can't play
  on this phone" and the pick still worked; the phone's report reached the organizer ("wouldn't play · iPhone").
  The home page showed the warning. Good videos weren't flagged.

**Mega streaming through the PC.** Mega's download servers are blocked from this test machine, so a stand-in served
the file encrypted exactly as Mega does (AES-CTR). Byte ranges from the start, middle and end decrypted correctly,
a full 100 MB vertical video played in Chromium about 1.5 seconds after it was requested, and nothing was saved to
the PC. The phone-side Mega download now decrypts in 8 MB pieces (checked on a 21 MB file, identical bytes) and keeps
at most 6 clips in memory instead of 24.

**Upgrading from 1.3 keeps everything.** 1.3 data with votes was opened by 1.4: results and links identical;
the database gained 3 columns and nothing was removed.

**Everything older rerun on 1.4 (all pass):** 1.3 (group link, per-competition videos), 1.2, 1.1, 1.0 full journey,
60 voters + security, triple threats on phones, bracket engine, bracket text reader (281 checks).

**Not tested:** a real Mega folder (download servers blocked here), real phones, a real Windows PC (Windows
notification pop-ups and the Edge app window), the live Cloudflare link.

---

# Test report — BCD Official Ranking Room 1.3

## 1.3 — one link for everyone, choosing videos per competition, faster video start

**Choosing a competitor's videos per competition (clicked through the real screens).**
- Elizabeth A got 2 videos in competition A, which was then published.
- In a new competition B her 2 earlier videos showed. 3 new videos were uploaded on her screen.
- Only those 3 were used in B, and the old 2 moved to "other videos — not used in this competition".
- Live competition A still used only her original 2; the new videos did not leak in.
- "+ Use here" and "✓ Used here" toggled videos in and out. "Always the same one" only offered videos used here.
- Voters saw the chosen video in B.

**One link for everyone (several emulated phones).**
- The home page showed today's link, and "Copy message + link" gave a ready-to-paste message containing it.
- A voter typed a name, saw both live competitions, voted one through and submitted.
- Reopening the link on the same phone went back to the same person, with the finished vote kept.
- A second phone became a different person. Both appeared by name, labelled "group link".
- With "Let new people join" off, a new phone was told the link is closed, while someone already in still got in.
- "Make a new link" gave a new address; the old one said it had expired, and the new one worked.
- Personal invitation links still worked alongside.

**Video loading.** Videos uploaded from the PC are now streamed in pieces (HTTP 206), so long videos start right
away. Mega videos show "Loading N%" and the next 3 matchups load in the background, one at a time.

**Everything older rerun on 1.3 (all pass):** 1.2 flow (bracket from text, competitors one at a time), 1.0 full
journey, 1.1 features, 60 voters + security, triple threats on phones, bracket engine (7 suites), bracket text
reader (281 checks). No page errors.

**Still not tested:** a real Mega folder link, real phones, a real Windows PC, the live Cloudflare link.

---

# Test report — BCD Official Ranking Room 1.2

## 1.2 — bracket from text, competitors one at a time, simpler screens

**The whole new flow, clicked through the real screens (30 checks, all pass).**
Name a competition → paste the owner's exact play-in bracket (23 people, 5 rounds, with a STATS line) → build →
go through competitors one at a time (upload 2 videos for Kate Saylor with progress, choose "always the same one",
add a stat; pick a library video for Ditria Rose and rename her; Back; give BK 3 videos, random) → publish →
a participant on an emulated iPhone plays all 22 matchups. They see "PLAY-IN ROUND · P1" in the header and the stats
"2x Thiccest runner-up" and "15x thiccest champ" on the right cards, then submit with BK as champion. Also tested:
a typo in the bracket is explained ("there is no match called M3"), a plain list of 7 names builds a triple-threat
bracket, BK is reused with her videos, renaming a competitor updates the bracket text, the old "Entries & seeding"
screen still works, organizer pages fit a phone screen, no script errors.

**Bracket text reader (281 checks, all pass).** The owner's example parses exactly: 23 names, Play-in → Round of 16 →
Quarterfinals → Semifinals → Final, Raisa placed straight into the Round of 16 against W(P1). 20 random full play-throughs
each give a champion in exactly 22 picks. Every automatic bracket from 2 to 29 people in all 4 formats converts to
text and back without changes. Triple threats, BYE, "2nd(M1)" for top-2 rounds and AI-style markdown are all read
correctly. Mistakes give line-numbered explanations.

**AI helper with the real model.** qwen2.5:3b (the same model file Ollama uses) was run through an Ollama-compatible
stand-in, because Ollama's own download site is blocked from this test machine.
- Results on 4 descriptions: 3 came back valid in 27–38 seconds on 4 CPU cores. They covered 8 people in 1 v 1, the
  spoken-style play-in, and the owner-style play-in with a title and a stat.
- The triple-threat description came back broken. The app showed what was wrong and did not build anything.
- Earlier, before the safety checks were added, the model put the stat on the wrong person and copied a title from its
  instructions. The app now catches both: it moves the stat to the person the description names and removes titles
  that aren't in the description.
- When the model invents the semifinal pairings, the app flags them.
- The model's output is never built until the organizer presses Build.

**Older suites rerun on 1.2 (all pass):** 1.0 full journey, 1.1 features, 60 voters + security, triple
threats on phones, bracket engine (7 suites).

**Upgrading from 1.1 keeps everything.** 1.1 data with 60 voters across 3 competitions was opened by 1.2:
- competitions, results and invite links were identical;
- the database gained one column, and nothing was removed;
- old automatic brackets can be viewed and edited as text.

---

# Test report — BCD Official Ranking Room 1.1

All automated tests pass. Run on Linux with Chromium, using phone emulation (iPhone SE, iPhone 13, Pixel 7).

## 1. Full journey through the real screens (31 checks, all pass)
The organizer side was driven by clicking the dashboard; the participants used emulated phones.
Steps: upload 7 clips, thumbnails made automatically, turn clips into entries, create a person-entry with 2 clips and a statistic, create a competition, add all entries, drag to reseed, limit an entry's clips, show statistics, check the bracket (6 entries gives 2 byes), swap two entries by clicking, open the preview, publish, add 3 people, copy an invite message.
Then participant 1 (iPhone): name prefilled, register, clip plays, pick by tapping, pick by swiping, undo, reload mid-way (resumes on the same matchup), finish, change a first-round pick from "My bracket" (later picks reset after a confirmation), re-pick, submit, champion screen.
Then participant 2 (Android): no Telegram, picks, goes offline mid-pick (the "no connection" banner shows and the pick is saved once back online), leaves part-way through.
Finally the organizer: results (completion, champion, round-1 percentages, per-person bracket), CSV, participants progress, backup, no script errors anywhere.

```
PASS home shows 4-step checklist
PASS 7 clips uploaded from PC
PASS thumbnails made in the browser (7)
PASS subject entry has 2 clips
PASS library has 6 entries
PASS all 6 entries added to the competition
PASS drag to reorder seeding
PASS clip pool limited for an entry
PASS library stat value shows in competition
PASS bracket valid
PASS bye summary shown: 6 entries → 8-place bracket, 2 byes (top seeds skip round 1; participants never see a bye)
PASS click-two-slots swap works
PASS preview opens the participant screen
PASS published
PASS 3 invitation links created
PASS invite message copied with name + link
PASS name prefilled from invite
PASS clip loads and plays in matchup
PASS participant has 5 picks to make (entries-1)
PASS swipe picks
PASS undo goes back one pick
PASS reload resumes at the same matchup 3 / 5
PASS after changing a pick, re-picked the reset matchups
PASS submitted, champion: clip3
PASS offline pick handled (banner shown: true); after reconnect progress = 4 / 5
PASS results show the 1 submitted champion
PASS completion tile
PASS per-participant bracket shows their champion
PASS CSV export has both participants
PASS no page errors
ALL PASS
```

## 2. Load, odd sizes and security (26 checks, all pass)

60 people voting at the same moment across 3 competitions: 13 entries head-to-head, 10 entries in triple threats, 7 entries with the top 2 going through. Some network retries send the same pick twice, and some people undo. Afterwards every result and CSV adds up.

```
PASS Stress H2H 13: bracket valid (h2h)
PASS Stress H2H 13: published
PASS Stress Triple 10: bracket valid (triple)
PASS Stress Triple 10: published
PASS Stress Top-2 7: bracket valid (rank2)
PASS Stress Top-2 7: published
PASS 60 links created
PASS 60 people voted at once in 23.5s, no errors
PASS comp 1: 45 submitted, champion votes add up (45, 45)
PASS comp 1: CSV ok (78461 bytes)
PASS comp 2: 45 submitted, champion votes add up (45, 45)
PASS comp 2: CSV ok (35451 bytes)
PASS comp 3: 45 submitted, champion votes add up (45, 45)
PASS comp 3: CSV ok (39665 bytes)
PASS organizer API refuses requests that came through the public tunnel
PASS organizer API not reachable on the participant port
PASS link guessing gets locked out (first 404, last 429)
PASS other people unaffected by someone else's lockout
PASS turned-off link refused
PASS restored link works again
PASS replaced link: old stops, new keeps progress
PASS honeypot blocks bots (400)
PASS bad Telegram username rejected with a message: That Telegram username doesn't look right. Use letters, numb
PASS can't unpublish after people voted
PASS closed competition refuses changes

ALL PASS
```


## Update 1.1 (19 new checks, all pass, plus every 1.0 test re-run and passing)
```
PASS delete warns that people voted: Delete “Best Play of 2026”?2 people have voted in it. Their votes for this competition are deleted too (a back
PASS published competition with votes deleted
PASS a backup was saved before deleting
PASS 4 videos uploaded with progress, including a 100 MB one, each confirmed playable
PASS each video became a competitor, added to this competition automatically
PASS app keeps its own copies (11 files), no leftovers
PASS picked a library video as a 5th competitor from inside the competition
PASS Mega link read from inside the competition
PASS can't delete a competitor that's in a live competition (clear message)
PASS iphone round 1: whole frame shown, as large as fits, blurred fill: tall 174x309 in 174x446 | tall 174x309 in 174x446
PASS iphone round 2: whole frame shown, as large as fits, blurred fill: tall 174x309 in 174x446 | tall 174x309 in 174x446
PASS iphone round 3: whole frame shown, as large as fits, blurred fill: wide 328x184 in 362x185 | square 185x185 in 362x185
PASS desktop round 1: whole frame shown, as large as fits, blurred fill: tall 353x628 in 517x628 | wide 517x291 in 517x628
PASS deleted one video from its preview window
PASS select mode counts 2
PASS deleted 2 more with Select
PASS deleted competitor leaves draft competitions, bracket rebuilt
PASS no page errors
ALL PASS
```
Also checked:
- **Upgrading from 1.0 keeps everything.** I made 1.0 data with 60 voters, then opened it with 1.1. The results were identical, old invite links still worked, and deleting a competition removed it from participants' pages.
- **Restarting the app keeps the same dashboard address** (port 8770). On Linux it could previously jump to 8772 after a quick restart.

## 3. Bracket engine (7 suites, all pass)
- Every head-to-head size from 2 to 130 entries: correct number of byes, byes go to the top seeds, and exactly n−1 picks.
- Seeds 1 and 2 can only meet in the final.
- Triple-threat formats for 3–100 entries.
- Top-2-advance ranking.
- Undo and change cascades.
- Plain-language validation messages.
- The odd sizes from the brief.

## 4. Earlier checks
- Mega in the browser: clips decrypt and play in emulated iPhone 13 (3.4 s) and Pixel 7 (1.5 s). Mega allows browsers to load from it directly.
- Mega file link: name, size and key read correctly from the shared test link.
- Public link: tested with a stand-in for cloudflared. It picks up the address, shows "Public link is ON", and when the link restarts it flags "address changed".

## Not tested, and why
- **Real Windows PC, real iPhone, real Android phone.** Only emulated phones and Linux were available here. Please do one dry run with a friend.
- **Live Cloudflare link.** This test machine cannot reach Cloudflare's tunnel service (its network blocks it). The app side was tested with a stand-in program.
- **A Mega *folder* link.** None was available yet. Folder reading uses the same decryption that was tested on the file link. Send a test folder and it can be verified.
- **Downloading clips from Mega to the PC (the backup route when a phone can't reach Mega).** This test network blocks Mega's storage servers. Playing in the browser was proven separately.
