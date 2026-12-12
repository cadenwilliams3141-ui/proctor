# Proctor uploader (sim rig)

Copy this folder anywhere on the rig and double-click `run.bat`.

- Finds the iRacing telemetry folder automatically (including Documents
  relocated into OneDrive). Asks once and remembers in `config.json` only if
  auto-discovery fails.
- Waits for iRacing to finish writing each `.ibt` before uploading.
- Keeps a local ledger (`.processed.json`) so restarts don't re-upload;
  the server dedupes by SHA-256 as a backstop.
- Logs to the console and `uploader.log`.

## After each stint

iRacing closes the `.ibt` when you get out of the car. From there:

1. **Keeping the service awake.** While a file is growing, the uploader pings the ingest service every
   5 minutes. Render's free plan puts it to sleep after 15 idle minutes, and waking it costs time just
   when you want the card. The pings stop when iRacing stops writing, so nothing is kept awake
   overnight. (The free hours are shared with another service in the same Render account.)
2. **Waiting for the file to finish.** It waits until the size has held still for 5 seconds. There is
   no upper limit while the file is still growing. Until 2026-12-12 any stint longer than 30 minutes
   was given up on and only sent after a restart.
3. **Compressing.** The file is gzipped before sending, but only if the service says it can read gzip
   (`/health` → `gzip: true`). An older service gets the file as it is.
4. **Following the parse.** It polls until the service has read the file, then writes one line per
   stint to `uploader.log`:

       ...ibt: ready 73 s after the file closed — settle 5.2 s, compress 2.1 s (112.4 MB -> 28.1 MB, 4.0x), send 21.4 s, queue+parse 44.7 s

   It also sends the rig's part of that timing to the service. The Sessions screen then shows it under
   the file, and the web page on the rig monitor uses it.
5. **On the rig monitor.** An open Proctor page that is showing your newest stint switches to the new
   one as soon as it is read. The setting is the "Watching for new stints" button at the top right.

Each side times only what it can see on its own clock. The rig reports durations; the server stamps
when it received the file, started reading it and finished.

Two settings in `config.json` (both written with their defaults on first run):

- `compress` (default `true`): set it to `false` to send files as they are.
- `gzip_level` (default `6`): 1 is fastest, 9 is smallest. The log line above shows what each costs.

## Re-ingesting after the analysis changes

`reingest.bat` (or `python reingest.py`) re-sends every `.ibt` in the folder
with `force=true`, waits for each parse to finish, and prints what happened.

Run it whenever the analysis modules change. A session parsed before a module
existed carries no results for that module, and the screens report it missing
until the file goes through again.

    reingest.bat                     every .ibt in the folder
    python reingest.py --dry-run     list what would be sent, send nothing
    python reingest.py --newest 5    only the five most recent files
    python reingest.py --match mugello

It has to run here, on the rig, and that is not an oversight: the ingest
service never stores the `.ibt` bytes. `ingest_files` keeps a filename, a
SHA-256 and a status; the bytes arrive in the POST body and are gone when the
request ends. There is no reprocess-by-id endpoint because there would be
nothing for it to read. `force=true` only means "do not skip this upload just
because you have seen these bytes before" — the file still has to be attached.

Each file replaces that session's rows inside one transaction, so a failure
leaves the existing data alone rather than half-replacing it. Files written in
the last two minutes are skipped in case iRacing is still writing them
(`--include-fresh` overrides).

## Filling in the track surface

The Racing line view draws the road itself, not just your line through it. That
comes from `PlayerTrackSurface` — the sim reports, at every tick, whether the
car is on the racing surface, so the furthest out that flag stayed true is a
measurement of where the track reached.

It builds up on its own: every session you upload at a circuit widens its stored
boundary, and nothing ever narrows it. No calibration is required.

If you want a track filled in properly in one go, drive **two slow laps: one
along the left edge, one along the right**. Speed does not matter, staying near
the edge does. Upload them like any other session. That is the same trick the Z1
Analyzer asks for, and it takes the measured width from "wherever I happened to
drive" to within a metre of the real road.

Two things it will never be: it is a floor rather than an edge (the flag follows
the car's reference point, so real asphalt continues a little past it), and road
nobody has driven is drawn as a gap rather than guessed at.
