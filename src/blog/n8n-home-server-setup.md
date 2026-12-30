---
layout: "article.njk"
title: How to self-host n8n on a home server
description: Run n8n with Docker Compose on your own server, let it use Docker to manage that server, publish it through a Cloudflare Tunnel and keep the webhooks reachable from outside.
image: "/assets/images/n8n-home-server-setup.png"
imageAlt: n8n logo
date: 2026-12-20
series: self-hosting
chips: ["Self-host", "n8n", "Docker"]
tags:
  - post
  - self-host
---

Checking a backup, reacting to a webhook or sending a message when something breaks are small jobs, but something has to run them. In the [previous part](/blog/docker-compose-env-file/) we moved our secrets into `.env` files. The server is now backed up, monitored and tidy, and so far it has mostly been waiting for us. It is time to put it to work.

In this article, you will learn how to self-host [n8n](https://n8n.io/), a workflow automation tool, how to let it run commands on the server and how to open it to the internet without leaving the door open.

> **TL;DR**: Build a small image on top of `n8nio/n8n` that has the Docker client, give it the Docker socket, keep the hostname and the timezone in `.env` and run `docker compose up -d --build`. Publish it through the tunnel, put Cloudflare Access in front of it and make one exception for the webhook path.

> **Keep in mind**: this is the approach I use. The official image works on its own too, the important part is understanding what the extra pieces are for. I edit files with `vim` in this article. If you do not know `vim`, replace it with `nano` in the commands, it is the easiest way. In `nano`, press `Ctrl + O` to save and `Ctrl + X` to exit.

## What is n8n?

n8n connects things. A workflow starts with a trigger, like a schedule or a request from outside, and then goes through nodes that read, decide and act. In the [ninth part](/blog/monitor-maintain-home-server/) I mentioned that n8n checks my backups and tells me when an app has a new version. All of that needs a running n8n first.

## What you need

- The server from the previous parts, with the tunnel from the [seventh part](/blog/cloudflare-tunnel-home-server/) running.
- A domain in Cloudflare. In the examples `YOUR_DOMAIN` stands for your domain.

## The custom image

We build our own image instead of using `n8nio/n8n` directly. The base image ships **no Docker client**, so we copy the `docker` binary out of `docker:cli`. The `node` user then joins a group whose ID matches the `docker` group of your server, and that matching ID is what makes the mounted socket readable from inside the container.

Find the ID of that group on your server:

```bash
getent group docker
```

You should see something like `docker:x:962:youruser`. The number is what we need.

> **Be careful**: **The Portability Rule**: `962` is the ID on my server, it is not universal. Change the `addgroup -g` value in the Dockerfile below to match yours, otherwise the socket stays unreadable and every Docker command from n8n ends with `permission denied`.

## Setup

Create the specific directory for the stack and the folder for its data:

```bash
mkdir -p /opt/stacks/workspace/n8n
cd /opt/stacks/workspace/n8n
sudo mkdir -p /mnt/data/appdata/n8n/data
sudo chown -R 1000:1000 /mnt/data/appdata/n8n
```

> **Be careful**: do not skip the last line. n8n runs as the user `1000` inside the container. If the folder belongs to root, n8n can not write its settings and it restarts forever with `EACCES: permission denied`.

### The Dockerfile

```bash
vim Dockerfile
```

```dockerfile
FROM docker:cli as dockercli

FROM n8nio/n8n:latest

USER root

COPY --from=dockercli /usr/local/bin/docker /usr/local/bin/docker

RUN addgroup -g 962 docker_host && \
    addgroup node docker_host

USER node
```

### The values

The hostname and the timezone go to `.env`, as we learned in the previous part:

```bash
vim .env
```

```ini
N8N_HOST=n8n.YOUR_DOMAIN
TZ=Asia/Tbilisi
```

### Docker Compose configuration

```bash
vim docker-compose.yml
```

```yaml
services:
  n8n:
    build: .
    container_name: n8n
    environment:
      - N8N_HOST=${N8N_HOST}
      - N8N_PORT=5678
      - N8N_SECURE_COOKIE=true
      - N8N_PROTOCOL=https
      - TZ=${TZ}
      - WEBHOOK_URL=https://${N8N_HOST}/
      - N8N_ENABLE_EXECUTE_COMMAND=true
      - N8N_BLOCK_ENV_ACCESS_IN_NODE=false
      - NODES_EXCLUDE=[]
    volumes:
      - /mnt/data/appdata/n8n/data:/home/node/.n8n
      - /opt/stacks:/opt/stacks:ro
      - /var/run/docker.sock:/var/run/docker.sock
    ports:
      - 5678:5678
    restart: unless-stopped
    networks:
      - proxy-nw

networks:
  proxy-nw:
    external: true
```

Here is what the settings do:

- **Public URL**: we set `N8N_HOST`, `N8N_PROTOCOL` and `WEBHOOK_URL` ourselves. The container only ever sees a plain HTTP request from `cloudflared`, so it can not work out its own public address. `WEBHOOK_URL` matters most. It is baked into every webhook URL the editor shows you, so a wrong value hands out links that point nowhere.
- **Timezones**: `TZ` sets the clock of the container. It does **not** set the timezone our Schedule nodes run in, that is what `GENERIC_TIMEZONE` controls. My stack sets only `TZ`. If you want your schedules in your own timezone, add `- GENERIC_TIMEZONE=${TZ}` to the list.
- **Commands**: n8n 2 ships with the **Execute Command** node disabled. `NODES_EXCLUDE=[]` turns it back on, and this is the node that runs `docker` for us.
- **Volumes**: `/opt/stacks` is mounted read-only, so a workflow can read the files of our stacks. The socket is what lets it control Docker.

> **Be careful**: **The Midnight Trap**: with `GENERIC_TIMEZONE` unset, n8n falls back to its own default of `America/New_York`, no matter what `TZ` says. A workflow set to 09:00 fires at 09:00 New York time instead. Set both variables to the same value.

### Start it

The first start builds the image, so it takes a minute:

```bash
docker compose up -d --build
docker compose logs -f
```

You should see `Editor is now accessible via:` in the logs. Press `Ctrl + C` to leave them. Now check that n8n can talk to Docker:

```bash
docker exec n8n docker ps
```

You should see the list of your containers, the same one you get on the server itself.

## Opening it to the internet

n8n is useful when other services can call it, so we publish it the same way as in the seventh part. In the Cloudflare dashboard, add a route to the tunnel:

1. Go to **Networking > Tunnels** and select your tunnel.
2. On the **Routes** tab, select **Add route**, then select **Published application**.
3. Enter the subdomain `n8n` and select your domain.
4. In **Service URL** enter `http://n8n:5678`.
5. Select **Add route**.

Then put a login in front of it. Create an Access application for `n8n.YOUR_DOMAIN` with an **Allow** policy for your email address, exactly as in [Locking it down](/blog/cloudflare-tunnel-home-server/#locking-it-down).

> **Be careful**: **The Thin Barrier**: with the socket mounted, anyone who can create or edit a workflow here effectively has root on the server. The login page of n8n is not enough on its own, put the Access policy in front of the hostname.

### A door for webhooks

Now we have a new problem. GitHub, Telegram and every other service that calls a webhook can not log in with your email. Cloudflare stops them at the edge, and the workflow never starts.

The fix is one exception. Create a **second** Access application for the same hostname, this time with a path:

1. In the Cloudflare dashboard, go to **Zero Trust > Access controls > Applications**.
2. Select **Create new application**, then **Self-hosted and private**.
3. Select **Add public hostname**, enter the subdomain `n8n`, your domain and the path `webhook/*`.
4. Under **Access policies**, create a policy with the action **Bypass** and an **Include** rule with the selector **Everyone**.
5. Select **Create**.

The more specific rule wins. Everything under `/webhook/` is now open, and the editor is still behind the login.

> **Keep in mind**: the exception is only for `/webhook/`. The test addresses of n8n start with `/webhook-test/`, so they stay behind the login and only work from your own browser.

> **Be careful**: an open path means the address is the only lock. Give every webhook a long random path, not something like `/webhook/github`.

## First login

Open `https://n8n.YOUR_DOMAIN` in your browser. Cloudflare asks who you are, and after that n8n asks you to create the owner account. That account is the second lock, so give it a real password.

## LAN only alternative

There is a simpler version of this stack, [docker-compose-easy.yml](https://github.com/KostaD02/personal-lab/blob/main/stacks/workspace/n8n/docker-compose-easy.yml). It uses the official image, serves plain HTTP on the address of the server and needs no domain. I do not run this one. It is there if you want n8n on the LAN first and a domain later.

> **Be careful**: **The Cookie Trap**: n8n only sends its login cookie over a secure connection. On plain HTTP the login silently fails, so you also need `N8N_SECURE_COOKIE=false`. Set it on a LAN-only instance and nowhere else, because the session cookie then travels in clear text.

## What we just allowed

This instance is deliberately permissive:

| Setting                              | What it grants                                               |
| ------------------------------------ | ------------------------------------------------------------ |
| `/var/run/docker.sock` mounted       | Full control of the Docker engine, which is root on the host |
| `N8N_ENABLE_EXECUTE_COMMAND=true`    | The Execute Command node runs shell commands                 |
| `NODES_EXCLUDE=[]`                   | No nodes are disabled                                        |
| `N8N_BLOCK_ENV_ACCESS_IN_NODE=false` | Workflows read the environment variables of the container    |
| `/opt/stacks` mounted read-only      | Workflows read every stack file on the server                |

That is the point, it lets our workflows manage the server itself. It also raises the stakes of the login page a long way. If you only want to connect online services with each other, remove the socket and the `NODES_EXCLUDE` line, and use the official image.

## Summary

n8n now runs on your server and is open to the internet, without leaving the door open. We have:

- **Image Layer**: the official image plus the Docker client, in a group that matches the `docker` group of our server.
- **Data Layer**: workflows and credentials in `/mnt/data/appdata/n8n`, where the backup from the [eighth part](/blog/home-server-backups/) already finds them.
- **Network Layer**: a route in the tunnel, a login in front of the editor and one open door for webhooks.
- **Control Layer**: the Docker socket and the Execute Command node, so a workflow can act on the server.

The server finally has something to do. In the next part we will give n8n its first real job: [How to set up an automatic pull request reviewer with n8n](/blog/n8n-auto-pr-review/). For reference, you can check my project in the [personal-lab repository](https://github.com/KostaD02/personal-lab).

Have fun!
