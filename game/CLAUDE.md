# Quarc Rover

The vacuum's own app: maps of the home with rooms, zones, doors and furniture; cleaning by room, area or spot; schedules, settings and care; a 3D view; and driving it by hand like a game. A page served by a small program **on the same home network as the robot**: on a PC (used from it and from phones on the Wi-Fi), or inside the Android app on a phone, with no computer. It is not part of the service on `quarcnet0` and is not deployed.

```
browser / phone --> play.mjs (PC at home)        --UDP 54321 (miIO)--> robot
Android app     --> phone.mjs (inside the app)   --Xiaomi cloud-----> run logs, saved map
```

**Home network only for now.** The user wants a Tailscale option later and asked to be reminded (`home.mjs` refuses every other address until then). Never the public internet.

## Run

```bash
node game/play.mjs             # in the browser
node game/play.mjs --app       # in a window of its own
node game/play.mjs --phone     # also from phones on the Wi-Fi: scan the code (More → Open on a phone)
node game/play.mjs --pretend   # a pretend robot in a pretend flat of six rooms
powershell -ExecutionPolicy Bypass -File game\make-shortcut.ps1   # desktop shortcut (--app --phone)
```

**Installed** (what most people use): `Quarc-Rover-Setup-<version>.exe` on the PC and `Quarc-Rover-<version>.apk` on Android, from the GitHub release. See "The exe and the apk".

Needs a login to the Xiaomi account. If there is none, or it has run out, the app opens the login page of `vacuum-setup.mjs` itself (`127.0.0.1:4119`) and goes on when the code was scanned. Other flags: `--no-open` (no window), `--again` (show the running one, or the login it is waiting for), `--led` (ends when its standard input closes; the exe starts it so). The robot's address and token are asked of the Xiaomi account at each start and not stored; asked again when the robot has been silent for a minute, as the router may have given it another address. Port 4120; started twice, the second just opens the running one. "Close the app" is under More. Phones add it to the home screen from the browser; the PC has to be on and the app running.

**Data** is in `%LOCALAPPDATA%\QuarcHome\` (never in the repo, it is a plan of the home): `game.key`, and `rover\` with `maps\`, `versions\` (30 per map), `bin\` (deleted maps), `runs\` (every run's frames and record), `schedules.json`, `owed.json`, `prefs.json` (quiet hours in the user's time, the language last chosen), `log.txt`. A run going on is in `runs\current.json`, so that a restart goes on with it.

## Pieces

| Where | What |
|---|---|
| `play.mjs` | starts it on a computer: finds the robot, serves, opens the window |
| `phone.mjs` | starts it inside the Android app, and says in `status.json` how far it is |
| `start.mjs` | what both need: the key, finding the robot, the log, the next set time |
| `login.mjs` | the Xiaomi sign-in page (`../vacuum-setup.mjs` is the command for it) |
| `game.mjs` | the server: the page's files and its routes (key in `x-key`) |
| `robot.mjs` | the robot: state, runs and their records, tasks, driving, settings, before-mapping checks, schedules |
| `scout.mjs` | drives the robot, for a map or to clean chosen rooms: off the dock, its place, the messages, home again |
| `explore.mjs` | where it is, what it has learned, and where to go next for a map |
| `sweep.mjs` | the same for a cleaning: rooms of the app's map in lanes |
| `atlas.mjs` | the map library, every edit, cleaning plans for chosen rooms |
| `rooms.mjs` | separating rooms, split, merge, paint, rectangles |
| `map.mjs`, `cloud.mjs` | the robot's maps: frames, saved maps, run logs from the account |
| `home.mjs` | which callers are let in |
| `awake.mjs` | keeps the PC awake during a run |
| `web/` | the page: `app.js`, `map2d.js` (look and edit), `view3d.js` (3D), `floor.js` (the walls' outline, floor materials, dust, where names go), `plan.js` (robot, dock, furniture and doors from above), `words.js` (the two languages; the program uses it too) |
| `web/vendor/` | three.js 0.170 (MIT) and the font Sofia Sans Semi Condensed (OFL 1.1) |
| `miio.mjs`, `qr.mjs` | the robot's local protocol; the QR code. No packages |
| `windows/` | the exe: `Rover.cs` (starter and the icon beside the clock), `setup.nsi` (installer), `build.ps1`, `try.ps1` |
| `android/` | the apk: `MainActivity.java`, `RoverService.java` (runs the program on the phone), `jni/` (starts Node), its start page `assets/start.html`, `build.ps1` |
| `fake-robot.mjs`, `trial.mjs`, `testing.mjs`, `*.test.mjs` | a stand-in robot, flat and account; the driving alone in that flat, with a clock of its own; what the server's tests share; the tests (`npm test`, about two minutes; each file alone works too) |

## The exe and the apk

**Exe:** an NSIS installer for the current user only (no administrator), into `%LOCALAPPDATA%\Programs\Quarc Rover`: the app's files as committed, Node.js and the starter. The starter shows no console; it sits beside the clock with Open and Close. Uninstalling leaves the maps (`%LOCALAPPDATA%\QuarcHome`). It is not signed, so Windows warns of an unknown publisher. Installing over a running one is refused.

**Apk:** two ways, chosen at the start. **This phone** runs the whole program itself (the user wanted it: no computer). **A computer at home** is a window on the PC's page: it reads the code under "Open on a phone" and keeps the address. No iPhone version: that needs a paid Apple account; iPhones use the browser.

On the phone alone:

- The same `.mjs` files run on **nodejs-mobile** (Node 18.20.4, no longer updated) in a process of its own, `:rover`, held up by a foreground service. The app's page is on `127.0.0.1`. `build.ps1` downloads nodejs-mobile and checks it; the NDK builds the few lines that start it.
- **That Node has no `Intl`.** Nothing the program side runs may use it, `toLocale…` or `\p{…}`: tests on a PC will not notice (the page is fine, it has the browser's).
- The service stays while the app is in sight, while the robot is out (wake lock) and for five minutes after; an exact alarm three minutes before each set time starts it again (`tick` only runs what comes due after its first look). After a restart of the phone it starts once, to set the alarm.
- Sign-in: Xiaomi's page in a browser tab, or the code scanned with another phone. The login is the phone's own `files/data/vacuum.json`, never backed up. "Sign out of Xiaomi" is on the start page.
- The phone's maps, set times and log are its own, under `files/data/rover/`; maps move between devices as saved files.
- The words say "phone" there (`onThisPhone` in `words.js`; a test keeps "computer" out).
- Memory pages of 16 KB (some new phones): Google requires them on Play; nodejs-mobile's library is built for 4 KB, so it may not load on such a phone. Not tried.

Both ways:

- `window.RoverPhone` is what the pages ask of the phone: `mode`, `own`, `pretend`, `computer`, `home`, `signOut`, `scan`, `use`, `retry`, `again`, `spoken`/`language`, `save`. Words of the start page are in `start.html`, both languages.
- It opens addresses of the home network, its own, and Xiaomi's sign-in (in the browser) only.
- Target 36 on purpose: from 37 on, Android asks for a permission to reach the home network.
- `enableOnBackInvokedCallback="false"` keeps `onBackPressed` working (Back closes the open sheet).
- `androidx.core` is there because the scanner library needs it and does not say so: without it the app falls over when scanning.
- **Its key** is in `Proton_Drive\Quarcnet_keys\rover\` (`quarc-rover.keystore` and its password). Never in the repo, never made anew: phones refuse an update signed with another key.

**To release** version 1.2.3, from a clean, pushed `main`:

```bash
powershell -ExecutionPolicy Bypass -File game\android\build.ps1 -Version 1.2.3 -Publish   # the signed apk, to the branch release-files
git tag -a rover-v1.2.3      # its message is the text of the release
git push origin rover-v1.2.3
```

The workflow runs the tests, builds the installer and tries it (`try.ps1`), takes the apk from `release-files` after checking its version and key, packs the zip, and publishes the three. The branch `release-files` holds one commit with the last apk and nothing else: GitHub has no key, so it cannot sign one.

To try them: `windows\build.ps1 -Version 1.2.3`, then `windows\try.ps1 -Setup <exe>` (own folder, port 4188, pretend robot, puts everything back). For the apk an emulator works (`build.ps1 -Abis x86_64`): the try-out without a robot runs all of it; for the computer way the PC is at `10.0.2.2` and a picture of the code is its camera (`-camera-back imagefile:<png>`).

## Language

**Turkish is the default** (the user asked for it), English is the other choice: More → "Dil / Language". Each device keeps its own choice (`localStorage`); the last one chosen is also saved for what `play.mjs` says itself.

- The code is written in English, and the **English text is the key**: `t('…', { values })` in `web/words.js` looks up the Turkish. A new text needs its Turkish in `TR` there, or a test fails.
- The test finds texts by reading the code, so write them as plain literals in `t(`, `w(` (marks one to be translated later), `said(` or `new Told(`; never a condition or a template inside. `Cleaning|drive` and `Cleaning|settings` are two uses of one English word.
- The server never translates: it sends English plus `said` (the text and its values), and the page tells it. Throw `Told`, not `Error`, for what a user may see. The log stays English.
- Names the app gives (rooms by type, `Room 3`, `Home 2027-01-02`) are stored in English and shown through `named()`; names typed by people stay as they are.
- `vacuum-setup.mjs` (login page) uses the same words. The Android app keeps the choice for its own pages and tells the page (`spoken`).
- Turkish puts the percent sign first (`pct`), has its own capitals (`cap`, `lower`) and longer words: look at a 360 px phone after changing a key or a row.

## The look

The user turned down the first interface as "AI-made" and a template, and asked for something realistic and original. So: **things, not widgets**.

- A light grey ground, a white panel, ink, and one solid yellow deck with white physical keys. Red only for trouble and the stop sign. No cards, pills, gradients, icons on tabs or headings in capitals.
- The robot itself is the main button (its battery is the ring) and, in Drive, the joystick. No maker's logo.
- The plan has real floors (each room can have its own), and dust that builds up over days and is wiped where the robot goes; "Wheels only" leaves tracks in it. What is chosen is wiped over in yellow.
- Pause, Stop, Go home and Find it are on every screen, phones included. A notice may cover the words at the top, never the map or these keys.
- Files under `web/` are listed at start: a new one needs a restart of the app.

## About this robot's maps

- `dreame.vacuum.p2140o` finds its way with a camera (**no video** is offered, and no lidar). It needs light, keeps **one** saved map, and saves it only after a run it finishes itself. The app's maps are its own, as many as wanted.
- Between runs it sends empty maps. A working map is floor and wall; a saved map also numbers rooms.
- **The real robot gives its map only for the first few minutes of a run** (2027-01-01: whole maps on request for 3 minutes, then every request answered with nothing, though the robot answered everything else). It goes on uploading small updates to the account (property `6.1`, type `P`, about one every 1.5 s), and the account keeps only part of them. `followAccount` in `robot.mjs` adds them onto the last whole map (`addUpdate` in `map.mjs`, after Tasshack/dreame-vacuum), 10 s after the robot went quiet. Such a map has gaps, lags a few seconds and needs the internet; the run's log at the end takes over.
- **It loses its place on long runs.** In the first real one (91 minutes, 255 m) the first hour fits its map; after that up to half of the route lies off it. Under furniture and in the dark its camera sees nothing. Short runs are the cure.
- **Every cleaning makes the map truer** (`learn` in `atlas.mjs`): each is laid on the map by the dock, nudged by up to 20 cm and 5 degrees, and kept as a layer. A cell is floor when at least as many cleanings found floor there as looked and found none; a part only one saw goes once two others passed its edge (not a room with a name: its door may be shut). "Map my home" still makes a new map. After the dock was moved, map anew.
  - **A room that is too long** is corrected by the next whole cleaning: where that found the end, the floor behind it goes too (`cutOff`). Cleaning only that room does it as well: the app stood in front of that wall itself and says what is behind (`none` in `sweep.mjs`).
  - **Of a run that was cut short** only what can be believed counts (`believed`): once its way leaves the floor of the map over more than a door's width (1.2 m), the robot is lost, and from there on only what touches known floor is taken. The long run of 2027-01-01 would have added 5 m² of false floor and taken 5 m² of real floor; now 1.2 and none.
  - The last 8 layers are kept one by one, older ones as one together (`fewer`). Before, the oldest was dropped, and after eight cleanings of one room the rest of the home was gone from the map.
- **A map put together by hand** (2027-01-01) is the one in use: of the long run only the stretches of its route before it lost its place (what shows that: jumps of a metre and more, and "walls" it had driven straight through earlier), and the three drives on top, 98–100 % of which lie on that floor. 27.2 m², four rooms; the wall between two of them from four touches in a line. The app cannot do this by itself yet.
- **Xiaomi Home shows only the map the robot saved**, and it saves none after a run it did not finish.
- Each run's log in the account has its map, AES-encrypted with the key in the file's name and a per-model constant (from Tasshack/dreame-vacuum, MIT).
- Real maps hold almost no walls, only the floor it drove over, with ragged edges: `floor.js` draws the walls around it. Where the map counts from shifts by some cm and a degree or two at each run, so **the dock is what two maps share**.
- The dock's heading is the way the dock faces; the robot stands nose-in, about 20 cm in front of it, and must back out first.
- Rooms are parted at narrow places (`PASSAGE`, 1.05 m); "More rooms" and "Fewer rooms" take the next width that changes something, and rooms that stay the same floor keep their names.
- A real map's doorways are often no wider than the robot, so rooms mostly end at the walls it found, and `PASSAGE` changes little there. Specks of floor that touch nothing (35 of them on the first real map) are no rooms: one within 20 cm of a room belongs to it (`placeSpecks`).
- Rooms, areas and a spot are cleaned **by the app's map, the app steers**: see "Cleaning rooms". Only "everything" is the robot's own run.
- "Map my home" drives through the home without cleaning ("Fast mapping" below); the switch in its sheet makes it a quiet clean instead.
- **Its own zones (work mode 19) need a map in the robot itself**, which this one has never saved: on 2027-01-02 it was sent to a room twice, turned back after 17 seconds with fault 47, and the account calls that run finished. So the app does without them (the user: "we have map … take more control over it").
- **No map of ours can be put into the robot or Xiaomi Home**: this model takes changes to the map it has (lines, areas, rooms; `6,2`), and has no command for loading one, which newer models have. Its own map is shown there, and it saves that only when a whole cleaning ends on the dock by itself.
- **Never work mode 21** (Xiaomi's own fast mapping, which this model does not have). The real robot does not set off on it, and stays waiting for it (`4.1` = 21, on its dock, no fault): it answers "done" to every start and does nothing. Its stop (`4,2`) does not end that; **pause (`2,2`) does**. The app no longer sends 21, but ends such a waiting before any start and with Stop (`stopWaiting` in `robot.mjs`).
- **While it maps, or the app drives it to clean**, other cleaning tasks are refused and the stick is ignored: both would end that. A paused mapping by driving goes on by driving, not by the plain start, which would clean; a paused trip home only with "charge" (from Tasshack/dreame-vacuum).
- On a PC set times run only while it is awake with the app open; on the phone they need it switched on and on the Wi-Fi. Up to 10 minutes late it still cleans; later it only says that it was missed.
- "Go on after charging" was off; the checklist before mapping turns it on.
- **Quiet hours** run on the robot's clock, which is China time. The app shows and sends them in the user's time (also when the clocks change), and moves the factory's 22:00–08:00, which is the afternoon in Germany, to 22:00–08:00 here, once.
- What the app borrows (suction while driving, do-not-disturb while mapping) is written to `owed.json` and given back, also after a crash.

## Cleaning rooms

The user wants the app to drive the robot by the app's own map, not to depend on the robot's map or Xiaomi's app.

- **How it goes:** begun as a mapping is (below): a quiet plain start, off the dock, paused, steered. Then to the rooms in the order they were chosen, up and down each in lanes, across their ends, and home by the same kind of way. Suction stays lowest on the way, and is the room's own in the room; what it was before comes back at the end (`owed.json`). It starts only from the dock with more than 25 % of battery, and goes home at 20 %.
- **The map** is laid on the robot's place by the dock and fitted again every minute, as for mapping. Its floor is taken for floor here (`expects`), so it goes through doors and round furniture by it; no-go areas, lines and closed doors are shut (`OUT`), and no-mop areas with the water box on.
- **Lanes** (`lane` in `sweep.mjs`): the way the room is longer, about 20 cm apart, next always the one that cleans most for its time; a lane that leaves dirty floor on both sides counts less. A second round goes across the ends and takes what is left, if it is worth the time.
- **Gentle** as in mapping. It stops a little before the edge the map has, so a wall that is where it should be is not touched at all. What it meets in between it notes, leaves alone and goes round; two touches side by side are a wall that it does not touch again.
- **The map does not shrink by it:** it keeps off the walls, so the edge is taken from the map, unless it touched something there (`drawn`).
- A room that it cannot get to, or hardly, has **one second look** (`lookAgain`): touches are drawn wider than they were, and two on a frame close a door. Only then does it say that it did not get there.
- **First real run (2027-01-02, 1.2 × 1.2 m in front of the dock):** went there, cleaned in lanes and was back on its dock by itself after 4 minutes, 13 % of battery (3 % a minute). It backed off 6 times; 3 of those places it drove over itself. The causes, all mended: its words are 0.7 s fresher than was taken (`AGE`), orders whose answer takes long are also carried out late (`answered`), a lost turn led it elsewhere and that counted as falling short (`less`), and a touch at the end of a lane was drawn the way it had turned since.
- In simulation with the robot as it was there, on a copy of the real map: Room 3 about 9 minutes, 86 % of it under the brush, something touched at about 7 places and at most 4 times in a row; in 1 of 14 it asked for help. With nothing in the way, 5 false touches in 225 minutes.
- The side brush turns while it is steered (the user saw it).
- **Room 3 on the real robot failed (2027-01-02, 9 minutes, 17 % of battery):** it never found the way in. The door was wide open, the lights on, nothing in the way (the user). It touched something 14 times along one straight line, tilted about 6° against the map, and later stood before floor it had driven over minutes before; then its own "go home" failed too, and the user carried it back. What it drew was taken into the map and had to be undone; now a room that was not done changes nothing (`learn` in `robot.mjs`).

### Why steering fails, and the way out (read in other projects, 2027-01-02)

Read: Valetudo, Tasshack/dreame-vacuum, Nav2 (AMCL, recovery), OpenMower, ipa_coverage_planning, and Xiaomi's FAQ pages (KA-11406 for this model, KA-07584 and others for its sisters; only as a search engine shows them, the pages refuse a program).

- **None of them steers such a robot from outside to clean.** The app says *what* (a room, an area, a fence), the robot's own program does the *how*: bumps and place many times a second. Here the app hears of the place every 2 s and 0.5–1.5 s late.
- **Steered in a paused run the robot is half blind:** it notes no floor and, most likely, does not correct its place by the camera. Xiaomi says of its robots: do not stop it while it makes its map, what it passes meanwhile is not kept. So the longer it is steered the less it knows where it is, and that is why it finds no way home.
- Robots that drive by a map correct their place against it all the time and stand still when they cannot (OpenMower waits for a good position before every step). Ours only trusts the dock; and the robot's word of the dock's heading differs by up to 15° from run to run (166–183), while `fit` looks within 5°.
- **Its own map is saved only after whole cleanings that end on the dock by themselves** (Xiaomi: three of them; for a sister model it adds: in different light). This one has done none so far: the only whole run ended under a bed.
- **Fences for one run, without a saved map:** `6,2` with `{"vw":{"line":[…],"rect":[…],"mop":[],"temp":{}}}`. Valetudo's source says it is meant for the first mapping run; Tasshack sends it whenever no map is saved. This robot answers 0 to it, but also to nonsense, so only a drive can tell.
- Not there on this model (asked, all refused): its relocation state, and backup, recovery or loading of maps.

**The plan:** the robot cleans by its own program, and the app holds it inside a fence made from the app's map (the chosen room and the way there), laid by what the robot maps itself. First a test of a few minutes: does it respect such a fence? If not, three whole cleanings in good light, then its own rooms and areas. Steering stays for the joystick, and for getting it out of somewhere.

## Fast mapping

The user wants mapping that is fast, without vacuuming, with an algorithm made for it; and gentle: "it should be gentle and shouldn't hit exactly the same way again and again".

**How it goes** (`scout.mjs`): suction 0, a plain start, and it comes off its dock and finds its bearings (20–30 s); more than 45 cm from the dock it is **paused, and steered from then on** (`4.15`). Only so does it say where it is: in a paused run. After 35 minutes, at 20 % of battery, or when nothing is left to learn, it drives back to 70 cm in front of the dock and gets the order "charge". If it gives no place within 90 s, the run goes on as a quiet clean.

**What the robot does while steered** (measured in real drives, 2027-01-01):

- **Its clock is about 1.4 s behind the PC's.** From an order to the first word that shows it done it takes at least 0.6–1.1 s, mostly 1.5, now and then 4. Taking its stamps as they were made every wall come too late and every turn too far. `Clock` dates its words by the quickest of them, and `Track.measure` finds the rest of the delay from the last 20 words.
- A place about every 2.3 s (every map request and every small update gives one, but not more often). It notes no floor and says nothing of touching things. It stops by itself about half a second after the last message.
- It makes 0.9–0.95 of a turn and 1.0–1.05 of a way. Against something it neither moves nor turns.
- 4–33 % of the steering messages get no answer, and some of those were heard all the same. On the dock nothing is lost.
- **It can lose its place while steered**: its word of the place stands still, it turns as told, and backing off changes nothing either. In the third drive that happened in the hall, 60 cm from the dock by its own word; nothing lay there (the user), and its own "go home" failed twice as well, without a fault (status 2, `4.1` = 17). Most likely it drove on without knowing. It was dark outside by then; whether the light was on is not known.
- The fan runs on its lowest step: the robot has no step "off". The app reads it back and sets it again if it changed (it did not so far). The user found it as loud as vacuuming.
- It takes 1.7–3 % of battery a minute.

**The algorithm** (`explore.mjs`):

- `Track` works out where it is now from the last word and what it was told since, and where it will be when the next order takes hold (without that it overshoots by half a turn).
- **Gentle** (`SPEED`, `TRUST`): 16 cm/s where there may be a wall, 11 where one is likely, and never further than 13 cm beyond the last place it was heard from. Then it stands and waits for the next word. So a wall is felt once or twice, not pushed.
- A wall is where it was told to go on and did not: 12 cm short on the way, or 3.5 cm when it stands. When in doubt it stands until that is clear. Small shortfalls at one place add up.
- A touched wall is drawn on for 1.5 m (`line`): there it goes up to the wall slowly, in one move.
- Stopped on a way it knows, that line costs more, so the next try is beside it; after the third time within 25 cm and two minutes there is no way there any more.
- **Never the same way again**: stopped twice at one place going the same way (`felt`), there is no way there; and near such a place it turns all the way before it drives on.
- Backing off does not move it: something is behind it, too, and it leaves the way it came (`retreat`).
- **It does not get on** (`backed`; `caught` in the code): told to back off twice and not moved by its own word, it keeps away from that place; three times within a minute, and it is paused and the app asks somebody to turn on the light and have a look. Held by something or lost: the two look the same from here. After ten minutes alone it tries to get home.
- "Go home" drives back the way it came to the front of the dock; pressed again, the robot finds its way by itself. When it gives up, the app says so (`arrives` in `robot.mjs`).
- **An older map helps** (`recall` in `scout.mjs`): the map in use (the largest, if that one is only a corner) and the routes of earlier runs close to its floor, laid by the dock and fitted again every minute (`fit` in `atlas.mjs`). They say where to look first and which ways to try, such as a gap of 60 cm between furniture. What is mapped is still only what it drove over and touched, and a hint that proves wrong is dropped.
- Floor is what it drove over, plus gaps up to 40 cm beside its way where no wall was touched.
- It drives straight lanes along the walls' direction (the dock's), and next always to where the most unseen floor per second is. Three rounds: wide, closer, and last every stretch of wall where a door would still fit between two touches.
- Simulated with the robot as measured (flats of about 30 m², 35 minutes): 69 % of the floor without an older map, 81 % with one; with doors of 60 cm 56 % and 73 %. About 1.5 contacts at each place, at most 5 in a row, one place every 25 s.

**The stand-in must be as harsh as the real one**: the first version did well against a friendlier one and pushed the real wall five times. `fake-robot.mjs` and `drive()` in `trial.mjs` have the clock, the lag, the lost and the late messages and a stop at each contact. (`trial.mjs` learned the late ones from the first real cleaning; without them it showed none of its false touches.)

**Files of a drive**: `runs/<id>.drive` (to go on after a cut) and `runs/<id>.told` (a journal: every order, place and touch, for tuning).

**Tried before, and no use**: work mode 21 (unknown to this model in miot-spec.org); "follow the wall" (work mode 5), ignored; "go there" (a tiny area), refused on floor it does not know; steering with no run going on, which gives no place.

## What is tried and what is not (2027-01-02)

- Correcting too long rooms and leaving out lost stretches: tried in tests and on a copy of the real map (with the real runs, and with made-up cleanings), not yet with a new real cleaning.
- **Cleaning by driving: one small area on the real robot** (see "Cleaning rooms"), the whole Room 3 failed. Next, with the user's go-ahead: the fence test ("Why steering fails").
- **Mapping by driving, three real drives.** First: pushed a wall five times (the delays were not known yet), stopped by the user. Second: gentle, but never left the first room (4.5 m², exit of about 60 cm). Third, with the older map as a hint: 12.2 m² in 20 minutes, out of the first room and into the far ones, its route fitting the older map to 94–96 %; then it lost its place in the hall, 14 stops in 100 seconds, ended by hand. **No drive has finished the home yet.**
- Made after that and tried only in tests and by replaying the three drives: asking for help when it does not get on, leaving such a place alone, driving back on "Go home", saying that the dock was not found.
- **The stuck fast mapping and its cure** are tried on the real robot, from the PC app: asked to map, it paused the waiting robot and the quiet clean started.
- **A robot that ran out of battery under a bed** (fault 20, 8 %): "go home" was answered "done" and it did not get home, also after dismissing the warning (`4,3` with `[20]`). Steering messages were still accepted, so drive it out by the stick; on the dock the fault cleared by itself. In that run it had turned for home by itself at under 25 %. The app now also sends it home at 10 % (`LOW` in `robot.mjs`), which matters when it stands somewhere; tried only in tests.
- **The phone on its own**, in an emulator with Android 16: try-out mapping, going on with the screen off in deep sleep, ending itself when idle, an alarm starting it for a set time, the sign-in page up to Xiaomi's own, both languages. **Not tried: a real phone, a real sign-in on a phone, the real robot driven from a phone.**

- **On the real robot and account:** reading state and settings, the run logs and their maps, the saved-map list, giving back the suction, setting the quiet hours, start from the shortcut, answering on the home network. With the earliest page: steering, leaving and returning to the dock, a one-minute clean.
- **Following a run through the account:** on the real account, with a copy of a real run going on (4.4 m² seen over Wi-Fi, 14.3 m² with the updates). Not yet seen on screen in the running app.
- **Only against the pretend robot** (tests, and a headless browser at phone, tablet and PC sizes): mapping, fast mapping, areas, pausing and going on with a mapping, sending no-go zones and walls, deleting the robot's map, resets, schedules, going on after a restart, finding the robot at a new address, and the whole new look in both languages.
- **The exe** (Windows 11, throwaway folder, pretend robot): install, start, second start, install over a running one, closing from the page and by ending the starter, uninstall. Not with the real robot.
- **The apk** (the signed one, in an emulator with Android 16, pretend robot): scanning, typing the address, refusing the camera, mapping, 3D, driving, sideways, Back, saving and opening a map, PC gone, old code, both languages. Not on a real phone, nor on older Android.
- Not tried: a real phone with this version, "Add to Home Screen" (the page is plain http).
