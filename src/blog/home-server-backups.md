---
layout: "article.njk"
title: How to back up a home server and test the restore
description: Back up a Docker home server to a second disk with database dumps, SQLite snapshots and hardlinked rsync sets on a systemd timer, then prove it by restoring.
image: "/assets/images/home-server-backups.png"
imageAlt: Backup illustration
date: 2026-12-12
chips: ["Self-host", "Backup", "Linux"]
tags:
  - post
  - self-host
---

This is the eighth part of the [self-hosting series](/tags/self-host).
In the [previous part](/blog/cloudflare-tunnel-home-server/) we opened a service to the internet. Now it is time to protect the data behind it.

In this article, you will learn how to implement a backup strategy that is **verified by restore**, not by exit code. It combines **engine-level database dumps**, **SQLite online snapshots** and **hardlinked rsync sets** on a **separate physical disk**, scheduled by **systemd**. Every run either produces a complete set and promotes it to `latest`, or moves itself aside as `FAILED_*` so a half backup can never be mistaken for a real one.

> **TL;DR**: Run one script as root from a systemd timer. It dumps every database through its own engine, snapshots SQLite files, copies the rest with `rsync --link-dest` to another disk and marks the set as `latest` only when every step passed. Then restore a database from it, because that is the only test that counts.

> **Be careful**: **The Golden Rule**: a backup is not a backup until you have tested the restore process. If you just let scripts run without checking them, you are gambling with your system data.

> **Keep in mind**: I edit files with `vim` in this article. If you do not know `vim`, replace it with `nano` in the commands, it is the easiest way. In `nano`, press `Ctrl + O` to save and `Ctrl + X` to exit.

## The lesson

The first version of my backup was a cron job running as my normal user. The data folder was owned by root with mode `0710`, so the script could not even enter the directory. Its `[ -e ]` check reported "not found", it skipped every target, and then logged **"Backup Completed Successfully"** 26 times in a row. For more than two months there was no backup at all. Everything below exists because of that.

## Design principles

| Principle                     | Why                                                                                                                            |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| **Different physical disk**   | App data lives on the data drive (`/mnt/data`). Backups go to the system drive. A copy on the same disk dies with the disk.    |
| **Run as root**               | App data belongs to root or to whatever user the container runs as. Anything else silently skips it (see the lesson above).    |
| **Dump through the engine**   | A file copy of a running Postgres/Mongo data directory is not reliably restorable. `pg_dumpall` and `mongodump` are.           |
| **Hardlink against `latest`** | `rsync --link-dest` means unchanged files cost zero bytes. The first run copies everything, every run after only what changed. |
| **Promote only on success**   | `latest` only moves when every phase passed. Partial sets are renamed `FAILED_*` and never used as a link source.              |
| **Prune never eats `latest`** | Retention is by count, and the set `latest` points at is always kept, even if it is the oldest.                                |

## System snapshots (Btrfs)

> **Keep in mind**: this step is optional. I keep this section for completeness, but snapper is currently `disabled` on my server. The rsync sets below are the real backup, snapshots are a convenience "Undo" for the root partition.

Since the operating system resides on a Btrfs partition, we can leverage its copy-on-write (CoW) capabilities to take instantaneous snapshots. These consume zero additional space until files are modified.

```bash
sudo pacman -S snapper
sudo snapper -c root create-config /
sudo systemctl enable --now snapper-cleanup.timer
```

If `create-config` complains that `/.snapshots` already exists, the [Arch wiki](https://wiki.archlinux.org/title/Snapper) explains how to handle it.

## Environment setup

`rsync` copies the file trees, `sqlite3` takes consistent snapshots of the many small `.db` files that self-hosted apps love (Vaultwarden, Homarr, n8n, Jellyfin, the \*arr suite).

```bash
sudo pacman -S rsync sqlite
```

Create the destination on the **system drive**, readable by root only:

```bash
sudo mkdir -p /var/backups/server
sudo chmod 700 /var/backups/server
```

> **Be careful**: the system drive has to be big enough to hold a full copy of your app data. If it is not, plug in another disk and use a folder on it as the destination.

## The backup script

The script is about 250 lines, so I will not paste it here. It lives in my repository: [server-backup.sh](https://github.com/KostaD02/personal-lab/blob/main/scripts/server-backup.sh).

### Get the script

```bash
sudo curl -fsSL https://raw.githubusercontent.com/KostaD02/personal-lab/main/scripts/server-backup.sh -o /usr/local/sbin/server-backup.sh
sudo chmod 750 /usr/local/sbin/server-backup.sh
```

> **Be careful**: this script will run as root every night. Open it and read it before the first run, do not trust a script from the internet blindly.

### What each phase does

| Phase                   | What happens                                                                                                                                                                                                                             |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Preconditions**       | Refuses to run unless it is root, `/mnt/data` is really mounted, the app data directory exists and the destination has at least `MIN_FREE_GB` free. A lock file prevents overlapping runs.                                               |
| **1. Database dumps**   | Looks at `docker ps` and dumps every Postgres, MySQL/MariaDB and Mongo container it finds. Discovery is by image name, so a database you add next month is picked up automatically. Each dump is checked for its "dump complete" marker. |
| **2. SQLite snapshots** | Finds every `.db` / `.sqlite` file in the app data, checks the 15-byte `SQLite format 3` header (BoltDB and H2 also use `.db`), takes an online `.backup` and runs `PRAGMA integrity_check` on the result.                               |
| **3. File trees**       | `rsync -aHAX` of every `TARGETS` entry into the new set, hardlinked against `latest` so unchanged files are free. Exit code `24` (file vanished during copy) is tolerated, anything else fails the run.                                  |
| **4. Manifests**        | A gzip'd list of every media file (size + path) and the explicit pacman package list. Media is not copied, but you will know exactly what was lost.                                                                                      |
| **5. Promote**          | If every phase passed: write `_COMPLETE`, point `latest` at the new set, write `STATUS` and a machine-readable status JSON. Otherwise rename the set to `FAILED_*` and leave `latest` alone.                                             |
| **6. Prune**            | Keep the newest `KEEP` good sets and `KEEP_FAILED` failed sets. The set `latest` points at is never deleted.                                                                                                                             |

### Configuration

Open the script, everything you can tune is at the top:

```bash
sudo vim /usr/local/sbin/server-backup.sh
```

| Variable      | Default                                               | Description                                                                                                  |
| ------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `BACKUP_ROOT` | `/var/backups/server`                                 | Destination. Must be on a different disk than the data.                                                      |
| `KEEP`        | `8`                                                   | Number of good sets to keep. With hardlinks, 8 sets cost roughly 1 full copy plus changes.                   |
| `KEEP_FAILED` | `2`                                                   | Number of `FAILED_*` sets to keep for debugging.                                                             |
| `MIN_FREE_GB` | `60`                                                  | Abort before starting if the destination has less free space than this.                                      |
| `TARGETS`     | volumes, stacks, home, etc, root                      | `name:path` pairs. The name becomes the folder inside the set.                                               |
| `EXCLUDES`    | node_modules, lost+found, sockets, `YOUR_PRIVATE_DIR` | Passed straight to rsync. Put any directory that holds credentials you do not want inside a backup set here. |

### Make it yours

The script is the one that runs on my server, so three lines in it are about my setup and not yours. Change them before the first run, otherwise the run ends as `FAILED`:

- **The home folder**: in `TARGETS`, replace `home:/home/kostad` with the home folder of your own user.
- **The sanity check**: the line that looks for `volumes/immich/library` makes sure my largest dataset really is inside the set. Point it at a folder you cannot afford to lose, or put a `#` in front of the line.
- **The database rule**: the line with `no database dumps were produced at all` fails the run when it finds no database container. With only Homarr and MicroBin there is none yet, both use SQLite. Put a `#` in front of that line, and remove it again on the day you deploy your first Postgres, MySQL or Mongo.

### What is NOT backed up

`/mnt/data/media` is not backed up. On my server it does not fit on any other disk in the machine, and it is re-downloadable. The script says so in the log on **every** run, and stores a manifest so a loss is at least knowable. If that ever changes, add `"media:/mnt/data/media"` to `TARGETS` and point `BACKUP_ROOT` at a disk that can hold it.

> **Be careful**: there is also **no offsite copy** yet. A dead motherboard or a fire takes both disks. That is a known gap, not an oversight.

## Scheduling via systemd

Cron is gone. A systemd timer gives us `Persistent=true` (a missed 02:00 run executes at next boot), `RequiresMountsFor` (no run against an unmounted `/mnt/data`), journal logging and a limit on how long a run may take.

### The service

```bash
sudo vim /etc/systemd/system/server-backup.service
```

```ini
[Unit]
Description=Server backup to /var/backups/server (separate physical disk)
Requires=docker.service
After=docker.service
RequiresMountsFor=/mnt/data

[Service]
Type=oneshot
ExecStart=/usr/local/sbin/server-backup.sh
Nice=10
IOSchedulingClass=best-effort
IOSchedulingPriority=7
TimeoutStartSec=4h
```

| Option                  | Description                                                                                                                     |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| **Requires / After**    | Docker must be up, otherwise `docker ps` finds nothing and phase 1 fails.                                                       |
| **RequiresMountsFor**   | The unit will not start if `/mnt/data` is not mounted.                                                                          |
| **Nice / IOScheduling** | Low priority for CPU and disk, so Jellyfin and friends do not notice the backup running.                                        |
| **TimeoutStartSec=4h**  | A `oneshot` service has no time limit by default. A full first run takes a while, but a run that hangs should not hang forever. |

### The timer

```bash
sudo vim /etc/systemd/system/server-backup.timer
```

```ini
[Unit]
Description=Daily server backup

[Timer]
OnCalendar=*-*-* 02:00:00
Persistent=true
RandomizedDelaySec=300
Unit=server-backup.service

[Install]
WantedBy=timers.target
```

| Option                 | Description                                                                            |
| ---------------------- | -------------------------------------------------------------------------------------- |
| **OnCalendar**         | Every day at 02:00.                                                                    |
| **Persistent**         | If the server was off at 02:00, the run happens as soon as it boots.                   |
| **RandomizedDelaySec** | Up to 5 minutes of jitter, so it does not collide with other 02:00 jobs to the second. |

### Enable and verify

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now server-backup.timer
systemctl list-timers server-backup.timer
```

You should see the `NEXT` column pointing at the coming 02:00.

## Validation and testing

Verify your "Undo" button works before you actually need it.

### Manual execution

Run the service by hand and watch it. The first command returns immediately because of `--no-block`, the second one follows the log until you press `Ctrl + C`:

```bash
sudo systemctl start --no-block server-backup.service
journalctl -u server-backup -f
```

When it finishes, check the result from every angle:

```bash
sudo cat /var/backups/server/STATUS
sudo ls -la /var/backups/server
sudo tail -40 /var/log/server-backup.log
```

You should see `OK` in `STATUS`, a `latest` symlink pointing at today's set and a `_db` folder inside it, with one dump per database container and a `sqlite` folder full of snapshots. If `STATUS` says `FAILED`, the log tells you which phase and why.

### Restore test (Postgres)

A dump that "looks fine" proves nothing. Restore it into a throwaway container and compare row counts with the live database. My example is the database of my kanban board, a container named `kan-db` with the user `kan` and the database `kan_db`. Replace the names with yours, and use the same Postgres version as the live container.

```bash
docker run -d --name restore-test -e POSTGRES_PASSWORD=test postgres:15
sleep 5
sudo zcat /var/backups/server/latest/_db/kan-db.sql.gz | docker exec -i restore-test psql -U postgres
```

Count rows in every table on both sides and diff:

```bash
Q="SELECT schemaname||'.'||relname, n_live_tup FROM pg_stat_user_tables ORDER BY 1;"
docker exec kan-db       psql -U kan      -d kan_db -Atc "$Q" > /tmp/live.txt
docker exec restore-test psql -U postgres -d kan_db -Atc "$Q" > /tmp/restored.txt
diff /tmp/live.txt /tmp/restored.txt && echo "RESTORE OK"
docker rm -f restore-test
```

No output from `diff` means every table came back with the same number of rows. A table that changed after the backup ran will show up here, and that is expected.

### Restore test (SQLite)

Snapshots live under `_db/sqlite/` with the path flattened (`/` becomes `__`). Compare one against the live file, here it is Vaultwarden:

```bash
sudo ls /var/backups/server/latest/_db/sqlite/
sudo sqlite3 /var/backups/server/latest/_db/sqlite/vaultwarden__db.sqlite3 .dump > /tmp/snap.sql
sudo sqlite3 -readonly /mnt/data/appdata/vaultwarden/db.sqlite3 .dump > /tmp/live.sql
diff /tmp/snap.sql /tmp/live.sql && echo "SNAPSHOT OK"
```

### Pruning simulation

Retention is by count, not age. Create more fake sets than `KEEP` and confirm the oldest go while `latest` stays:

```bash
for d in 2020-01-0{1..9}; do sudo mkdir -p /var/backups/server/$d; done
sudo systemctl start server-backup.service
sudo ls /var/backups/server/
sudo grep prune /var/log/server-backup.log
```

The oldest `2020-*` folders should be gone and the set behind `latest` untouched. The log has one `prune: removing` line for each of them. The fake folders that are left would disappear over the next nights, but there is no reason to wait. They are empty, so `rmdir` is enough:

```bash
sudo rmdir /var/backups/server/2020-*
```

## Disaster recovery

The scenarios below assume the system drive survived and `/var/backups/server/latest` is readable.

If the system drive is the thing that died, the sets died with it, but the app data on the data drive is still there. Reinstall Arch as in the [second part](/blog/install-arch-linux-home-server/), mount the data drive again and bring your stack files back from wherever you keep a copy. A private git repository is a good place for them.

### Restore a Postgres database

Stop the app (not the database), load the dump, start the app:

```bash
cd /opt/stacks/workspace/kan
docker compose stop web
sudo zcat /var/backups/server/latest/_db/kan-db.sql.gz | docker exec -i kan-db psql -U kan -d postgres
docker compose start web
```

`pg_dumpall --clean --if-exists` drops and recreates every database, so this replaces whatever is in the container. Two errors in the output are normal: `current user cannot be dropped` and `role "kan" already exists`. Postgres just refuses to remove the user we are logged in as.

### Restore a SQLite database

Stop the container, copy the snapshot over the live file, remove stale sidecars, start again:

```bash
cd /opt/stacks/utility/vaultwarden
docker compose stop
sudo cp /var/backups/server/latest/_db/sqlite/vaultwarden__db.sqlite3 /mnt/data/appdata/vaultwarden/db.sqlite3
sudo rm -f /mnt/data/appdata/vaultwarden/db.sqlite3-wal /mnt/data/appdata/vaultwarden/db.sqlite3-shm
docker compose start
```

### Restore an app data folder

For everything that is not a database (configs, uploads, the Immich library):

```bash
cd /opt/stacks/media/immich
docker compose stop
sudo rsync -aHAX --delete /var/backups/server/latest/volumes/immich/ /mnt/data/appdata/immich/
docker compose start
```

> **Be careful**: `--delete` makes the live directory identical to the backup. Anything created after the backup is gone. Drop the flag if you only want to fill in missing files.

### Restore the package list

After a fresh install, bring back every package you had explicitly installed:

```bash
sudo cat /var/backups/server/latest/_pacman-explicit.txt | sudo pacman -S --needed -
```

## Summary

In this guide, we covered how to replace a backup that **claimed** success with one that **proves** it. We have:

- **Data Layer**: databases are dumped through their own engines and SQLite files are snapshotted online, so every copy is restorable, not just present.
- **Storage Layer**: sets live on a different physical disk, hardlinked against each other, so eight generations cost about one full copy.
- **Integrity Layer**: a set is promoted to `latest` only when every phase passed. Partial sets are quarantined as `FAILED_*`, and pruning can never delete the last good one.
- **Scheduling Layer**: a systemd timer with `Persistent=true` and a 4-hour limit, so missed nights are caught up and a stuck run does not block the next one.

In the next part we will learn how to keep an eye on the server and keep it healthy: [How to monitor and maintain a home server](/blog/monitor-maintain-home-server/). For reference, you can check my project [here](https://github.com/KostaD02/personal-lab).

Have fun!
