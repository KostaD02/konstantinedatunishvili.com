---
layout: "article.njk"
title: How to monitor and maintain a home server
description: See what a home server is doing with a few commands and Glances, catch broken containers and failed backups, and keep it healthy with a simple update and cleanup routine.
image: "/assets/images/monitor-maintain-home-server.png"
imageAlt: Activity monitor illustration
date: 2026-12-13
series: self-hosting
chips: ["Self-host", "Monitoring", "Docker"]
tags:
  - post
  - self-host
---

A home server rarely breaks loudly: a container stops, a backup fails or the disk fills up, and nobody notices. In the [previous part](/blog/home-server-backups/) we made sure our data survives a dead disk. We built an "Immortal" node in the [third part](/blog/keep-home-server-running/), but immortal does not mean healthy. The server now runs on its own, so you can easily forget about it until something breaks.

In this article, you will learn how to see what the server is doing (observability) and how to keep it healthy over time (maintainability).

> **TL;DR**: A few commands answer most questions (`docker ps`, `docker stats`, `df -h`, `systemctl --failed`). Glances puts the whole machine on one page. Healthchecks show which container really works. Update with `docker compose pull`, clean up old images and look at the backup `STATUS` file.

> **Keep in mind**: this is the approach I use. There are bigger monitoring stacks, like Prometheus with Grafana, and they work too, the important part is knowing what to look at. I edit files with `vim` in this article. If you do not know `vim`, replace it with `nano` in the commands, it is the easiest way. In `nano`, press `Ctrl + O` to save and `Ctrl + X` to exit.

## What to look at

For one home server, four questions are enough:

| Question                                | Where to look                     |
| --------------------------------------- | --------------------------------- |
| Is everything running?                  | `docker ps`                       |
| Is the server running out of something? | Glances, `df -h`                  |
| Is a container up but broken?           | Healthchecks and logs             |
| Did the backup run?                     | The `STATUS` file from the backup |

## The "Pulse Check"

Before we install anything, let's check if the patient is alive. Most answers are one command away. Start with the containers:

```bash
docker ps -a
```

Look at the `STATUS` column. `Up 3 days` is what you want to see. `Restarting` means the container keeps crashing and Docker keeps starting it again. `Exited` means it stopped and nothing brought it back.

A few more commands you will use all the time:

| Command                    | What it answers                                       |
| -------------------------- | ----------------------------------------------------- |
| `docker stats --no-stream` | CPU and memory of every container, right now          |
| `df -h / /mnt/data`        | Free space on the system drive and on the data drive  |
| `free -h`                  | Memory of the whole server                            |
| `uptime`                   | How long the server has been up, and the load average |
| `systemctl --failed`       | Services that failed to start                         |
| `journalctl -p err -b`     | Every error the system logged since the last boot     |

## Glances

Commands are good when you already know where to look. For the rest we will use [Glances](https://nicolargo.github.io/glances/). It shows the CPU, memory, load, disks, network, sensors, processes and containers of the whole machine on one page.

### Setup

Create the specific directory for the stack, and one more for its configuration:

```bash
mkdir -p /opt/stacks/monitoring/glances
sudo mkdir -p /mnt/data/appdata/glances
```

Glances reads its settings from a file. The image ships with a default one, so we will copy it out and start from there:

```bash
docker run --rm nicolargo/glances:latest-full cat /etc/glances/glances.conf | sudo tee /mnt/data/appdata/glances/glances.conf > /dev/null
```

> **Be careful**: this file has to exist before the first start. If it does not, Docker creates a folder with that name instead, and Glances starts with its defaults without complaining.

Then create the stack file:

```bash
cd /opt/stacks/monitoring/glances
vim docker-compose.yml
```

### Docker Compose configuration

Based on the [official documentation](https://glances.readthedocs.io/en/latest/docker.html):

```yaml
services:
  glances:
    image: nicolargo/glances:latest-full
    container_name: glances
    restart: always
    pid: "host"
    network_mode: "host"
    volumes:
      - "/var/run/docker.sock:/var/run/docker.sock:ro"
      - "/etc/os-release:/etc/os-release:ro"
      - "/mnt/data/appdata/glances/glances.conf:/glances/conf/glances.conf"
      - "/:/rootfs:ro"
    environment:
      - GLANCES_OPT=-C /glances/conf/glances.conf -w
      - TZ=Asia/Tbilisi
      - PYTHONPYCACHEPREFIX=/tmp/py_caches
    tmpfs:
      - /tmp
```

This stack looks different from the previous ones, because Glances has to see the host and not only itself. Here is what it does:

- **pid**: `host` lets it see every process of the server, not just its own.
- **network_mode**: `host` lets it see the real network interfaces. That is also why there is no `ports` block and no `proxy-nw` here. Glances listens directly on port `61208` of the server.
- **Volumes**: the Docker socket gives it the list of your containers and `/etc/os-release` the name of the host system. `/:/rootfs:ro` is a read-only view of the host's disks. That is why the mount points in Glances start with `/rootfs`.
- **GLANCES_OPT**: `-C` is the path of our configuration file and `-w` starts the web interface.
- **TZ**: replace it with your own timezone.
- **PYTHONPYCACHEPREFIX** and **tmpfs**: keep Python's cache files in memory instead of on the disk.

> **Be careful**: as with Homarr, access to the Docker socket is the same as full control of the server. The `:ro` at the end does not change that, it only protects the socket file itself.

### Start it

We can start the container using the following command:

```bash
docker compose up -d
```

Check that it is running:

```bash
docker compose ps
```

You should see `(healthy)` in the status after about a minute. Try to open it in your browser: `http://192.168.1.22:61208` (replace it with your IP address).

Every value changes its color when it passes its careful, warning or critical threshold. One look is enough to see if something is off.

### Put a password on it

Right now everybody in your network can open that page. Glances even says so itself in its log, so we must put a password on it. Generate a password hash:

```bash
docker exec -it glances glances --set-password
```

It asks you for the password twice. You should see a line that starts with `pbkdf2_sha256`, copy it. Then open the configuration:

```bash
sudo vim /mnt/data/appdata/glances/glances.conf
```

In the `[outputs]` section, find these two lines, uncomment them (remove the `#`) and set them like this:

```ini
password=PASTE_THE_HASH_HERE
webui_allowed_hosts=localhost,192.168.1.22
```

- `password` turns the login on.
- `webui_allowed_hosts` makes Glances answer only when it is opened by one of these addresses, so use the IP address of your server. Keep `localhost` in the list, the container uses it to check its own health.

Restart the container to apply the change:

```bash
docker compose restart
```

Your browser now asks you for a username and a password. The username is `glances`.

### Change the thresholds

The same file decides when a value counts as a problem for you. Every section has `careful`, `warning` and `critical` lines, for example `[fs]` for the disks:

```ini
[fs]
careful=50
warning=70
critical=90
```

On a media server a data drive that is 60% full is normal, so you can raise these numbers. Restart the container after every change.

### Ask it from the terminal

Everything on the page is also available as JSON:

```bash
curl -u glances http://192.168.1.22:61208/api/5/mem/percent
```

It asks you for the password. Anything that can make an HTTP request can now read the state of your server. You can find the full list of addresses on `http://192.168.1.22:61208/docs`.

## Containers that are up, but broken

`Up` only means that the process is running. A database that is still starting, or an app that answers every request with an error, is also `Up`. The lights are on, but nobody is home.

This is what a **healthcheck** is for. It is a command that Docker runs inside the container every few seconds, and the result shows up in `docker ps`. Here is the database of my kanban board, from [my stacks](https://github.com/KostaD02/personal-lab/blob/main/stacks/workspace/kan/docker-compose.yml):

```yaml
services:
  kan-db:
    image: postgres:15
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U ${POSTGRES_USER} -d ${POSTGRES_DB}"]
      interval: 5s
      timeout: 5s
      retries: 10

  kan-migrate:
    image: ghcr.io/kanbn/kan-migrate:latest
    depends_on:
      kan-db:
        condition: service_healthy
```

`pg_isready` asks Postgres if it accepts connections. After ten failed answers in a row the container is marked as `unhealthy`. The second service uses that too, it waits until the database is `healthy` before it starts.

With a healthcheck `docker ps` shows `Up 3 days (healthy)`. You do not always have to write one yourself. Many images ship with their own, Glances is one of them.

To see only the containers that need your attention:

```bash
docker ps --filter health=unhealthy
docker ps -a --filter status=restarting
docker ps -a --filter status=exited
```

> **Keep in mind**: Docker does not restart an `unhealthy` container on its own. `restart: unless-stopped` only reacts when the process exits. The health status is information for you and for `depends_on`.

## Logs

When a container misbehaves, its logs are the first place you should look. Run this inside the folder of the stack:

```bash
docker compose logs -f --tail 100
```

Or from anywhere, by container name and only for the last hour:

```bash
docker logs --since 1h homarr
```

The system has its own logs. Docker itself and the backup from the previous part write there:

```bash
journalctl -u docker --since today
journalctl -u server-backup -n 50
```

> **Keep in mind**: in the [fifth part](/blog/docker-home-server-setup/) we capped the logs at 30 MB per container. A noisy container overwrites its own history fast, so look soon after something goes wrong.

## Did the backup run?

In the previous part we learned that a backup can fail without anyone noticing. The script leaves its result in one file, so check it:

```bash
sudo cat /var/backups/server/STATUS
systemctl list-timers server-backup.timer
```

The first one should start with `OK` and show you a date from last night. The second one shows you when the timer ran last and when it runs next.

The script also writes the same result as JSON to `/opt/stacks/.backup-status.json`, so a tool can read it. That is what the next section is about.

## The "No News Is Good News" policy

Everything so far has one weak point, you have to remember to look. On my server I do not have to. It sends me a message on Telegram when something is wrong, and it stays quiet when everything is fine.

```mermaid
flowchart LR
    accTitle: How the server tells me when something is wrong
    accDescr: The backup script every night and a temperature timer every 10 minutes write status files into /opt/stacks. n8n reads them every 10 minutes, asks Glances for the busiest containers and sends a Telegram message only when something is wrong.
    subgraph server["My server"]
        BK["Backup script<br/>every night"] --> BS[".backup-status.json"]
        TT["Temperature timer<br/>every 10 minutes"] --> HT[".host-temps.json"]

        subgraph stacks["/opt/stacks, read-only for n8n"]
            BS
            HT
        end

        BS --> N["n8n<br/>checks every 10 minutes"]
        HT --> N
        G["Glances"] -. "busiest containers" .-> N
    end

    N --> T["Telegram<br/>a message only when<br/>something is wrong"]
```

Here is how it works:

1. **The host writes small status files.** The backup script writes its result after every run. A second timer writes the temperatures of the CPU, the memory and both drives every 10 minutes.
2. **The files live in `/opt/stacks`.** n8n has that folder mounted as read-only, so it can read the files, but it can not change them.
3. **n8n reads them every 10 minutes** and runs a few checks.
4. **I get a message only when a check fails.**

These are the checks:

| Check             | When I get a message                                                                 |
| ----------------- | ------------------------------------------------------------------------------------ |
| Backup            | It failed, the newest one is older than 26 hours or the status file is missing       |
| Temperature       | A sensor passes its warning or critical limit, or it is 15 degrees hotter than usual |
| Temperature timer | Its file is older than 30 minutes, which means the timer itself stopped              |

For a temperature message n8n also asks Glances which containers use the most CPU at that moment, so I can see who is heating up the server.

To avoid spam, a failed backup is reported once a day. A temperature is reported when it changes its state, and again every two hours while it is still too high.

Silence can also mean that the monitoring itself is broken. That is why I also get one digest every Sunday, with the backup, the temperatures and the containers that are down.

> **Keep in mind**: the scripts on the host never send anything themselves. n8n comes and reads the files. A script that died can not tell you that it died, but a file that stopped changing is easy to notice.

All of this needs n8n, and we do not have it yet. We will self-host it in one of the next parts and then build this monitoring step by step later in the series.

## Maintenance

Seeing a problem is one half. The other half is keeping the services up to date and the disk clean.

### Update the containers

Our stacks use the `latest` tag, so you update a service with two commands inside its folder:

```bash
cd /opt/stacks/dashboard/homarr
docker compose pull
docker compose up -d
```

`pull` downloads the newest image. `up -d` recreates only the containers whose image changed. Your data stays where it is, in `/mnt/data/appdata`.

> **Be careful**: big apps sometimes change things between versions. Before you update something that holds important data, read its release notes and run a backup first with `sudo systemctl start server-backup.service`.

How do I know that there is something to update? I do not check it by hand. Every Sunday n8n compares the image of each of my services with the registry and with the latest release of the project on GitHub. Then it sends me the list of apps that have a newer version, with a short summary of what changed. I read it and decide what to pull. This is one more thing we will build later in the series.

### Clean up old images

Every update leaves the previous image behind. We will check how much space Docker takes and then remove the leftovers. It asks you to confirm with `y`:

```bash
docker system df
docker image prune
```

> **Be careful**: do not add `--volumes` and do not run `docker volume prune -a` out of habit. They delete volumes that no container is using at that moment, and a stopped stack is exactly that.

### My routine

This is everything that runs on my server, and most of it runs without me:

| When              | What                                                                 |
| ----------------- | -------------------------------------------------------------------- |
| Every night       | The backup runs on its own                                           |
| Every 10 minutes  | n8n checks the backup and the temperatures                           |
| Every Sunday      | n8n sends me the digest and the list of apps that have a new version |
| From time to time | I update the containers and clean up the old images                  |

## Summary

You can now see what the server is doing and keep it healthy. We have:

- **Host Layer**: Glances shows the CPU, memory, disks and network of the whole machine on one page, behind a password.
- **Container Layer**: healthchecks tell a working container from one that is only running, and the logs explain why.
- **Data Layer**: the backup `STATUS` file answers if last night's backup is really there.
- **Maintenance Layer**: containers are updated on purpose, and the old images are cleaned up after that.

The server is not a "Black Box" anymore. In the next part we will move the keys and tokens out of our Compose files: [How to keep secrets out of your Docker Compose files](/blog/docker-compose-env-file/). For reference, you can check my project in the [personal-lab repository](https://github.com/KostaD02/personal-lab).

Have fun!
