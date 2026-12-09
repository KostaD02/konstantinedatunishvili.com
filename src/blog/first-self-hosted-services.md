---
layout: "article.njk"
title: How to deploy your first self-hosted services
description: Deploy a dashboard and a pastebin with Docker Compose, and learn the four steps that repeat for every other self-hosted service.
image: "/assets/images/first-self-hosted-services.png"
imageAlt: Dashboard illustration
date: 2026-12-10
chips: ["Self-host", "Docker"]
tags:
  - post
  - tech
  - self-host
---

This is the sixth part of the [self-hosting series](/tags/self-host).
With the Docker engine optimized and the directory structure ready from the [previous part](/blog/docker-home-server-setup/), we will deploy our first two services. [Homarr](https://homarr.dev/) (dashboard) will serve as our central command center, and [MicroBin](https://microbin.eu/) will provide a self-hosted "pastebin" for quick data sharing.

In this article, you will learn how to deploy a service with [Docker Compose](https://docs.docker.com/compose/), step by step, and how to repeat the same process for anything else you want to host.

> **TL;DR**: Every service is the same four steps. Create a folder in `/opt/stacks`, write a `docker-compose.yml`, run `docker compose up -d` and open the port in your browser.

> **Keep in mind**: these are stacks which I want to use. You can install whatever you want. The important part is that you understand the process and can replicate it for other services. I edit files with `vim` in this article. If you do not know `vim`, replace it with `nano` in the commands, it is the easiest way. In `nano`, press `Ctrl + O` to save and `Ctrl + X` to exit.

## Homarr

Homarr is a sleek, modern dashboard for your home lab. It allows you to organize all your future services in one place.

### Setup

Create the specific directory for the stack:

```bash
mkdir -p /opt/stacks/dashboard/homarr
cd /opt/stacks/dashboard/homarr
vim docker-compose.yml
```

### Docker Compose configuration

Based on the [official documentation](https://homarr.dev/docs/getting-started/installation/docker/):

```yaml
services:
  homarr:
    container_name: homarr
    image: ghcr.io/homarr-labs/homarr:latest
    restart: unless-stopped
    volumes:
      - /mnt/data/appdata/homarr:/appdata
      - /var/run/docker.sock:/var/run/docker.sock
    environment:
      - SECRET_ENCRYPTION_KEY=REPLACE_WITH_YOUR_OWN_KEY
    ports:
      - "7575:7575"
    networks:
      - proxy-nw

networks:
  proxy-nw:
    external: true
```

The `SECRET_ENCRYPTION_KEY` is a randomly generated string of 64 characters. You can generate one with:

```bash
openssl rand -hex 32
```

Here is what the rest does:

- **Volumes**: `/mnt/data/appdata/homarr:/appdata` is where Homarr stores its configuration and data. The left side is a folder on the host, the right side is the path inside the container. It specifically stores the data on my second drive. I would recommend storing the data on a separate drive if you have one.
- **Networks**: `proxy-nw` is the external network we created in the previous part. Homarr uses it to communicate with other services.
- **Ports**: `7575:7575` maps port `7575` on the host to port `7575` in the container. You can change the left side if you want to.

The host port doesn't have to match the container port. It's just a mapping.

> **Be careful**: the `/var/run/docker.sock` line lets Homarr talk to Docker, so it can show and control your containers. That is the same as full control of the server. Remove that line if you do not need the Docker integration.

### Start it

We can start the container using the following command:

```bash
docker compose up -d
```

Check that it is running:

```bash
docker compose ps
```

Try to open it in your browser: `http://192.168.1.22:7575` (replace it with your IP address and port).

## MicroBin

MicroBin is a tiny, self-hosted implementation of a pastebin. It is highly efficient and perfect for moving snippets of code or configuration files between your workstation and the server.

### Setup

Create the directory for the tool:

```bash
mkdir -p /opt/stacks/utility/microbin
cd /opt/stacks/utility/microbin
vim docker-compose.yml
```

### Docker Compose configuration

Based on the [official documentation](https://microbin.eu/docs/installation-and-configuration/docker):

```yaml
services:
  microbin:
    container_name: microbin
    image: danielszabo99/microbin:latest
    restart: unless-stopped
    volumes:
      - /mnt/data/appdata/microbin:/app/microbin_data
    ports:
      - "8000:8080"
    networks:
      - proxy-nw

networks:
  proxy-nw:
    external: true
```

This time the two ports are different. MicroBin listens on `8080` inside the container, and we reach it on `8000` from outside.

> **Be careful**: the right side of a volume has to be the folder the application really writes to. MicroBin keeps its data in `/app/microbin_data`. Point the volume anywhere else and everything still seems to work, but your pastes live inside the container and disappear the next time it is recreated.

### Start it

```bash
docker compose up -d
```

Try to open it in your browser: `http://192.168.1.22:8000` (replace it with your IP address and port).

## The same process for everything else

Both services followed the same four steps, and so will every other one:

1. Create a folder in `/opt/stacks/<category>/<app>`.
2. Write a `docker-compose.yml`, usually starting from the official documentation of the app.
3. Run `docker compose up -d`.
4. Open the port in your browser.

A few commands you will use all the time. Run them inside the folder of the stack:

| Command                                       | What it does                                                    |
| --------------------------------------------- | --------------------------------------------------------------- |
| `docker compose ps`                           | Shows if the containers are running                             |
| `docker compose logs -f`                      | Follows the logs, the first place to look when something breaks |
| `docker compose pull && docker compose up -d` | Updates the service to the newest image                         |
| `docker compose down`                         | Stops and removes the containers, the data stays                |

## Summary

In this guide, we covered how to deploy a service with Docker Compose. We have successfully deployed two services on our Arch Linux server: Homarr (dashboard) and MicroBin (pastebin). They are now reachable in the browser, but only from inside your network.

You can add more services by following the same process. Check out my stacks [here](https://github.com/KostaD02/personal-lab/tree/main/stacks). In the next part we will make a service reachable from outside, without opening a single port: [How to expose a self-hosted service without opening a port](/blog/cloudflare-tunnel-home-server/).

Have fun!
