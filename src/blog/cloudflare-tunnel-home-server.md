---
layout: "article.njk"
title: How to expose a self-hosted service without opening a port
description: Publish a self-hosted service on your own domain with a Cloudflare Tunnel, without port forwarding, and put a login in front of it with Cloudflare Access.
image: "/assets/images/cloudflare-tunnel-home-server.png"
imageAlt: Cloud tunnel illustration
date: 2026-12-11
series: self-hosting
chips: ["Self-host", "Cloudflare", "Docker"]
tags:
  - post
  - self-host
---

Forwarding a port on your router puts a home service, and your home IP address, on the open internet. In the [previous part](/blog/first-self-hosted-services/) we deployed Homarr and MicroBin. Our stacks are running, but they only answer on the LAN. Now it is time to open one of them to the internet. We are going to do it **without forwarding a single port** on your router.

In this article, you will learn what a [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/) is, how to run it as one more stack, how to publish a service on your own domain and how to put a login in front of it.

> **TL;DR**: Run `cloudflared` as a container on `proxy-nw` with the token from the Cloudflare dashboard, add a route that maps a hostname to `http://<container>:<port>`, tell the service its public URL and protect the hostname with Cloudflare Access.

> **Keep in mind**: this is the approach I use. A classic reverse proxy with port forwarding and Let's Encrypt works too, the important part is understanding what the tunnel replaces. I edit files with `vim` in this article. If you do not know `vim`, replace it with `nano` in the commands, it is the easiest way. In `nano`, press `Ctrl + O` to save and `Ctrl + X` to exit.

## What you need

- A domain name that is added to your [Cloudflare](https://www.cloudflare.com/) account, with Cloudflare managing its DNS. The free plan is enough.
- The server from the previous parts, with MicroBin running on the `proxy-nw` network.

In the examples `YOUR_DOMAIN` stands for your domain, for example `example.com`.

## Why not port forwarding?

Port forwarding means opening `80` and `443` on your router and pointing them at the server. That needs a stable public address. It puts your server in front of the whole internet, and it leaves you managing certificates.

A tunnel flips the direction. The server dials **out** to Cloudflare and holds that connection open. Nothing listens for inbound traffic, so there is no port to scan and no firewall rule to write. It also works behind CGNAT, where port forwarding is simply not possible.

## How it works

```mermaid
flowchart LR
    accTitle: How a request reaches the service through the tunnel
    accDescr: The browser talks HTTPS to the Cloudflare edge. The edge pushes the request down a connection that cloudflared opened from inside our server, and cloudflared passes it over the proxy-nw network to the service.
    B["Browser"] -- HTTPS --> CF["Cloudflare edge<br/>TLS terminates here"]
    CF -- "request pushed down the tunnel" --> CD

    subgraph host["Our server"]
        subgraph net["proxy-nw network"]
            CD["cloudflared"] -- HTTP --> S["service:PORT"]
        end
    end

    CD -. "connection opened outbound, from the inside" .-> CF
```

The request hits Cloudflare first. Cloudflare matches the hostname against our routes and pushes it down the open connection to `cloudflared`. From there it reaches the target container **by name**, over our shared `proxy-nw` network.

Two things follow from this, and both bite later:

- **TLS terminates at Cloudflare**, not at our service. The last hop is plain HTTP, which is fine because it never leaves the Docker network.
- **The service never learns its own public URL** unless we tell it.

## Creating the tunnel

The tunnel is created in the Cloudflare dashboard, and the server only gets a token for it.

1. Log in to the [Cloudflare dashboard](https://dash.cloudflare.com/) and go to **Networking > Tunnels**.
2. Select **Create a tunnel** and give it a name, for example the hostname of the server.
3. Cloudflare now shows an install command. Choose **Docker** and you get a `docker run` command that ends with `--token` and a long string.

We do not run that command. We only need the long string after `--token`, so copy it. That token is the only credential the container needs. Leave the page open, we will come back to it.

> **Be careful**: **The Secret Rule**: the tunnel token authenticates our server to Cloudflare. Treat it like a password and keep it out of git.

### Setup

Create the specific directory for the stack:

```bash
mkdir -p /opt/stacks/network/cloudflare
cd /opt/stacks/network/cloudflare
vim docker-compose.yml
```

### Docker Compose configuration

```yaml
services:
  tunnel:
    container_name: cloudflared-tunnel
    image: cloudflare/cloudflared:latest
    restart: unless-stopped
    command: tunnel run --token YOUR_ACCESS_TOKEN
    networks:
      - proxy-nw

networks:
  proxy-nw:
    external: true
```

Replace `YOUR_ACCESS_TOKEN` with the token from the dashboard.

Joining `proxy-nw` is what lets `cloudflared` reach our other containers by name. Without it the tunnel connects to Cloudflare happily, then fails to resolve anything locally. Notice that there is no `ports` block at all, because nothing connects to this container from outside.

### Start it

```bash
docker compose up -d
docker compose logs -f
```

You should see a few `Registered tunnel connection` lines. Press `Ctrl + C` to leave the logs. Back in the dashboard the tunnel now shows as connected, so select **Continue**.

## Exposing a service

Let's take MicroBin from the previous part as the example. Open the tunnel in the dashboard and add a route:

1. Go to **Networking > Tunnels** and select your tunnel.
2. On the **Routes** tab, select **Add route**, then select **Published application**.
3. Enter the subdomain `microbin` and select your domain.
4. In **Service URL** enter `http://microbin:8080`.
5. Select **Add route**.

Notice that the service URL points at the **container name and its internal port**, not at the host IP and not at a published port. We published MicroBin on `8000`, but inside the Docker network it listens on `8080`. Both containers share `proxy-nw`, so Docker's own DNS resolves the name for us.

Cloudflare creates the DNS record for us when the route is added, so there is no CNAME to write by hand. Open `https://microbin.YOUR_DOMAIN` in your browser, from your phone on mobile data if you want to be sure it really comes from outside.

Every other service is one more route with the same pattern:

| Service  | Hostname               | Service URL            |
| -------- | ---------------------- | ---------------------- |
| MicroBin | `microbin.YOUR_DOMAIN` | `http://microbin:8080` |
| Homarr   | `homarr.YOUR_DOMAIN`   | `http://homarr:7575`   |

> **Keep in mind**: our container does **not** need a `ports` block for this to work. The tunnel reaches it over the Docker network, so a service can be public on the internet and still invisible on the LAN.

## Telling the service its public URL

This is the step that is easy to miss. Our container only ever sees a plain HTTP request from `cloudflared`, so anything it generates itself can come out as `http://`, or pointing at an internal address. Webhook URLs, reset links, emails, all wrong.

Most self-hosted apps have settings for this. For MicroBin it is one line in its `docker-compose.yml`:

```yaml
environment:
  - MICROBIN_PUBLIC_PATH=https://microbin.YOUR_DOMAIN/
```

Apply it by running `docker compose up -d` in `/opt/stacks/utility/microbin`.

The names change per application, the pattern does not: **tell it the hostname, tell it the scheme**. Look for a setting like "public URL", "base URL" or "external URL" in the documentation of the app.

## Locking it down

The tunnel publishes our service to the whole internet. Its own login page is now the only barrier, and for anything administrative that is thin. MicroBin does not even have a login page by default.

[Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/) puts authentication **in front of** the hostname, so unauthenticated requests are rejected at the edge and never reach our server at all.

1. In the Cloudflare dashboard, go to **Zero Trust > Access controls > Applications**.
2. Select **Create new application**, then **Self-hosted and private**.
3. Select **Add public hostname** and enter the same subdomain and domain as in the route.
4. Under **Access policies**, create a policy with the action **Allow** and an **Include** rule with the selector **Emails** and your own email address.
5. Select **Create**.

Open the hostname again. This time Cloudflare asks who you are before MicroBin gets to see the request, and only the email addresses in the policy get through.

> **Keep in mind**: the first time you open Zero Trust, Cloudflare asks you to choose a team name and to enter payment details, even for the free plan. On the free plan you will not be charged.

> **Be careful**: **The Second Door**: a `ports` block on the target container also publishes it on the LAN, and that path never passes through Cloudflare. Any Access policy on the hostname does not apply to it. If the tunnel should be the only way in, drop the `ports` block.

## Summary

Your service is now reachable from outside, on your own domain, without an open port. We replaced port forwarding, certificates and dynamic DNS with one outbound connection and a list of routes. We have:

- **Transport Layer**: `cloudflared` dials out and holds the connection, so nothing on the server listens for inbound traffic and CGNAT stops being a problem.
- **Routing Layer**: routes map a hostname to a container name on `proxy-nw`, so services never need a published port to be reachable.
- **Application Layer**: each service is told its own public hostname and scheme, otherwise it hands out internal `http://` links that nobody outside can use.
- **Access Layer**: Cloudflare Access gates the hostname before traffic reaches the host, and a published port is the one door it cannot guard.

In the next part we will make sure a dead disk does not take our data with it: [How to back up a home server and test the restore](/blog/home-server-backups/). For reference, you can check my project in the [personal-lab repository](https://github.com/KostaD02/personal-lab).

Have fun!
