---
layout: "article.njk"
title: How to configure Docker for a home server
description: Move Docker's data to the data drive, keep container logs from eating the disk and lay out one folder and one network for every self-hosted stack.
image: "/assets/images/docker-home-server-setup.png"
imageAlt: Container illustration
date: 2026-12-09
series: self-hosting
chips: ["Self-host", "Docker", "Linux"]
tags:
  - post
  - self-host
---

Out of the box, Docker keeps its data on the system drive and lets container logs grow until the disk is full. Now that the OS is breathing and the storage is mounted, it is time to set up the core of this setup: [Docker](https://www.docker.com/). Containerizing services ensures that configuration remains isolated and the host system stays clean.

We already installed Docker in the [second part](/blog/install-arch-linux-home-server/), and in the [previous part](/blog/home-server-storage/) we mounted the data drive. In this article, you will learn how to make Docker use that drive, how to prevent logs from consuming the entire root partition, and how to lay out the folders and the network that every later stack will use.

> **TL;DR**: Point `data-root` at the data drive and cap the logs in `/etc/docker/daemon.json`, restart Docker, keep every stack in `/opt/stacks/<category>/<app>` and create one external network called `proxy-nw`.

> **Keep in mind**: I edit files with `vim` in this article. If you do not know `vim`, replace it with `nano` in the commands, it is the easiest way. In `nano`, press `Ctrl + O` to save and `Ctrl + X` to exit.

## Check the installation

Docker Engine and Docker Compose were part of the extra packages in the install. Check that both are there:

```bash
docker --version
docker compose version
```

If you missed them, here is the command:

```bash
sudo pacman -S docker docker-compose
```

To manage Docker as a non-root user, your user has to be in the `docker` group. We did that inside chroot too, but if `docker ps` asks for `sudo`, run:

```bash
sudo usermod -aG docker $USER
newgrp docker
```

## Daemon optimization

By default, Docker does not limit log sizes, which can lead to significant disk usage over time. It also keeps everything it downloads on the system drive. We will configure the daemon to rotate logs and to store its data on the data drive.

First create the directory where Docker will store its data:

```bash
sudo mkdir -p /mnt/data/docker
```

Then create the configuration file:

```bash
sudo vim /etc/docker/daemon.json
```

Insert the following configuration:

```json
{
  "data-root": "/mnt/data/docker",
  "log-driver": "json-file",
  "log-opts": {
    "max-size": "10m",
    "max-file": "3"
  }
}
```

| Option       | Value              | What it does                                              |
| ------------ | ------------------ | --------------------------------------------------------- |
| `data-root`  | `/mnt/data/docker` | Where Docker keeps its images, containers and volumes     |
| `log-driver` | `json-file`        | The default log driver, set explicitly                    |
| `max-size`   | `10m`              | A log file is rotated when it reaches 10 MB               |
| `max-file`   | `3`                | Only 3 files are kept, so one container tops out at 30 MB |

### Wait for the data drive

There is one trap here. We mounted the data drive with `nofail`, so the server boots even when that drive is missing. Docker would then start anyway and quietly create a fresh, empty data folder on the SSD, and all your containers would look like they vanished.

Tell Docker that it needs the mount:

```bash
sudo systemctl edit docker
```

Add these two lines in the editor that opens, then save:

```ini
[Unit]
RequiresMountsFor=/mnt/data
```

Now Docker refuses to start when `/mnt/data` is not mounted, which is exactly what we want.

### Apply and verify

Docker is already running since the install, so it has to be restarted to pick up the new configuration:

```bash
sudo systemctl restart docker
```

Check that it worked:

```bash
docker info | grep -E "Docker Root Dir|Logging Driver"
```

You should see `/mnt/data/docker` and `json-file`.

> **Keep in mind**: the log limits only apply to containers created after this change. We have none yet, so everything we deploy from now on is covered.

## Standardized directory structure

Maintaining a consistent directory structure is vital for long-term management. All Docker configurations live in a dedicated path, `/opt/stacks`, which keeps the configuration separate from the application data.

Create it and give it to your user, so you do not need `sudo` for every new stack:

```bash
sudo mkdir -p /opt/stacks
sudo chown $USER:$USER /opt/stacks
```

Every service gets its own folder, grouped by category:

```text
/opt/stacks/
├── dashboard/
│   └── homarr/
│       └── docker-compose.yml
├── media/
│   └── immich/
│       └── docker-compose.yml
├── utility/
│   └── microbin/
│       └── docker-compose.yml
├── workspace/
│   └── excalidraw/
│       └── docker-compose.yml
└── tools/
    └── it-tools/
        └── docker-compose.yml
```

The data of each service goes to `/mnt/data/appdata/<app>`, never into the stack folder. That way you can delete a stack without taking its data with it. Create that folder too:

```bash
sudo mkdir -p /mnt/data/appdata
```

> **Be careful**: keep your own data out of `/mnt/data/docker`. That folder belongs to Docker. It can treat the folders it finds in there as its own volumes, and a `docker volume prune --all` would then delete them.

> **Keep in mind**: this directory structure is specific to my setup. You can change it to your liking.

The full list of my stacks is in the [personal-lab](https://github.com/KostaD02/personal-lab/tree/main/stacks) repository.

## Shared network

To allow containers in different categories to communicate, specifically for a reverse proxy to reach various applications, we must create a persistent external bridge network:

```bash
docker network create proxy-nw
```

In every `docker-compose.yml` from now on, this network is referenced as an external one, which is what connects the stacks to each other:

```yaml
networks:
  proxy-nw:
    external: true
```

Check that it exists:

```bash
docker network ls
```

## Summary

Docker is now a structured environment instead of a basic runtime. We have:

- Moved Docker's data to the **data drive** and made Docker wait for it.
- Capped the logs at **30 MB per container**.
- Created **one folder per stack** under `/opt/stacks`.
- Created **one shared network**, `proxy-nw`, for all stacks.

Nothing is running yet, but everything is ready for it. In the next part we will deploy the first two services: [How to deploy your first self-hosted services](/blog/first-self-hosted-services/). For reference, you can check my project in the [personal-lab repository](https://github.com/KostaD02/personal-lab).

Have fun!
