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
