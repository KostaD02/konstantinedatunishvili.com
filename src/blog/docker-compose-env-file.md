---
layout: "article.njk"
title: How to keep secrets out of your Docker Compose files
description: Move keys, tokens and passwords from docker-compose.yml into a .env file, learn how Docker Compose reads it and avoid the mistakes that start a container with an empty password.
image: "/assets/images/docker-compose-env-file.png"
imageAlt: File with a key illustration
date: 2026-12-19
series: self-hosting
chips: ["Self-host", "Docker"]
tags:
  - post
  - self-host
---

A `docker-compose.yml` with a password inside it is one `git push` away from being public. In the [previous part](/blog/monitor-maintain-home-server/) we learned how to watch the server and keep it healthy. Before we deploy bigger apps, there is one thing to clean up. The Homarr key from the [sixth part](/blog/first-self-hosted-services/) and the tunnel token from the [seventh part](/blog/cloudflare-tunnel-home-server/) are written right inside our `docker-compose.yml` files.

In this article, you will learn what a `.env` file is, how [Docker Compose](https://docs.docker.com/compose/how-tos/environment-variables/variable-interpolation/) reads it and how to move your secrets and other personal values out of the Compose files.

> **TL;DR**: Put `NAME=value` lines in a `.env` file next to `docker-compose.yml` and write `${NAME}` in the Compose file. Check the result with `docker compose config` and apply it with `docker compose up -d`. Share a `.env.example`, never the `.env` itself.

> **Keep in mind**: I edit files with `vim` in this article. If you do not know `vim`, replace it with `nano` in the commands, it is the easiest way. In `nano`, press `Ctrl + O` to save and `Ctrl + X` to exit.

## Why move the values?

A `docker-compose.yml` describes **how** a service runs: the image, the volumes, the ports and the network. A key or a password is a different kind of thing, it is only true for your server. As long as both live in one file, you have three problems:

- **You can not share the file.** My stacks are public on GitHub, and a file with a real token inside can not go there.
- **The same value is repeated.** A database password is needed by the database and by the app that connects to it. The timezone is in almost every stack.
- **It is hard to see what is yours.** When you copy a stack from somewhere, the values you have to change are hidden between the lines you should not touch.

A `.env` file solves all three. It is a plain text file with one `NAME=value` per line, and it sits next to the `docker-compose.yml`. Here is what goes where:

| Goes to `.env`             | Stays in `docker-compose.yml`              |
| -------------------------- | ------------------------------------------ |
| Keys, passwords and tokens | The image and the container name           |
| Your domain or IP address  | Volumes, ports and networks                |
| Your timezone              | Settings that are the same on every server |

## How Compose reads it

When you run a `docker compose` command, Compose looks for a file named `.env` in the same folder. It replaces every `${NAME}` in the Compose file with the value from `.env`, and only after that it creates the containers.

```mermaid
flowchart TB
    accTitle: How a value gets from the .env file into a container
    accDescr: Compose reads the .env file and fills in every placeholder in docker-compose.yml. The container is created from the finished file and never reads the .env file itself.
    E[".env<br/>NAME=value"] -- "fills in the placeholders" --> C["docker-compose.yml<br/>with every value in place"]
    C -- "docker compose up -d" --> K["Container"]
```

Notice that the container never reads `.env` itself. Compose does, and only to fill in the Compose file. We will come back to this, because it is the most common mistake.

## Moving the first secret

Let's start with Homarr. Open its folder and create the file:

```bash
cd /opt/stacks/dashboard/homarr
vim .env
```

Add one line, with the key that is in your `docker-compose.yml` right now:

```ini
SECRET_ENCRYPTION_KEY=REPLACE_WITH_YOUR_OWN_KEY
```

> **Be careful**: do not generate a new key here. Homarr uses this key to encrypt the secrets in its database, so it has to stay the same one.

Now open `docker-compose.yml` and replace the value with its name:

```yaml
environment:
  - SECRET_ENCRYPTION_KEY=${SECRET_ENCRYPTION_KEY}
```

Before we touch the container, ask Compose to show the file the way it sees it:

```bash
docker compose config
```

You should see your key in the `environment` block, in the place of `${SECRET_ENCRYPTION_KEY}`. Now we can apply it:

```bash
docker compose up -d
```

You should see `Container homarr Running`. The finished file is the same as before, so Compose has nothing to recreate.

## It works in the whole file

`${NAME}` is not limited to the `environment` block. Compose replaces it anywhere in the file: in an image tag, a port, a path or a command. Our tunnel token is a part of a command, so let's move it too:

```bash
cd /opt/stacks/network/cloudflare
vim .env
```

```ini
TUNNEL_TOKEN=YOUR_ACCESS_TOKEN
```

Then change the `command` line in its `docker-compose.yml`:

```yaml
command: tunnel run --token ${TUNNEL_TOKEN}
```

Run `docker compose config` and `docker compose up -d` again. The token is out of the Compose file, and the tunnel keeps running.

## The container does not read `.env`

This is the mistake from the diagram. A line in `.env` does nothing on its own. If the Compose file never mentions `${NAME}`, the container never gets that value.

There are two ways to hand a value to a container. The first one passes exactly the variables you list:

```yaml
services:
  app:
    environment:
      - APP_KEY=${APP_KEY}
```

The second one passes **every** line of the file into the container:

```yaml
services:
  app:
    env_file:
      - .env
```

Some official Compose files use `env_file`, the one from Immich is an example. I use the first way where I can, because the Compose file then shows everything the container receives.

## When a value is missing

Delete a line from `.env`, or make a typo in a name, and Compose does not stop. It prints a warning and uses an empty value:

```text
WARN[0000] The "SECRET_ENCRYPTION_KEY" variable is not set. Defaulting to a blank string.
```

The container then starts with an empty key or an empty password. You can tell Compose what to do instead:

| Form                      | When `NAME` is missing or empty            |
| ------------------------- | ------------------------------------------ |
| `${NAME}`                 | A warning and an empty value               |
| `${NAME:?set it in .env}` | An error with your message, nothing starts |
| `${NAME:-default}`        | The value after `:-` is used               |

Use the second form for every secret:

```yaml
environment:
  - SECRET_ENCRYPTION_KEY=${SECRET_ENCRYPTION_KEY:?set it in .env}
```

Now a missing key stops everything before a container is created:

```text
required variable SECRET_ENCRYPTION_KEY is missing a value: set it in .env
```

## One value in many places

A value can also be a part of a longer one. You already saw `${POSTGRES_USER}` in the healthcheck of my kanban board in the previous part. Its `.env` has the database settings once:

```ini
POSTGRES_USER=kan
POSTGRES_PASSWORD=your_secure_password_here
POSTGRES_DB=kan_db
```

The [Compose file](https://github.com/KostaD02/personal-lab/blob/main/stacks/workspace/kan/docker-compose.yml) gives them to the database, and builds the connection string of the app from the same three values:

```yaml
services:
  kan-db:
    environment:
      - POSTGRES_DB=${POSTGRES_DB}
      - POSTGRES_USER=${POSTGRES_USER}
      - POSTGRES_PASSWORD=${POSTGRES_PASSWORD:?set it in .env}

  kan-web:
    environment:
      - POSTGRES_URL=postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@kan-db:5432/${POSTGRES_DB}
```

The password is written once, so the two services can never disagree about it.

A `.env` file only works for the folder it is in. Every stack has its own, so a name like `POSTGRES_PASSWORD` can be used in two stacks with two different values. It also means that a value like the timezone has to be in the `.env` of every stack that needs it.

## Changing a value

Edit the `.env` file and run:

```bash
docker compose up -d
```

Compose notices that the finished file is different and creates the container again. You should see `Recreated` next to the name of the container.

> **Be careful**: `docker compose restart` is not enough. It starts the same container again, with the values it was created with, and your change is ignored.

> **Keep in mind**: some values are only read once. Postgres uses `POSTGRES_PASSWORD` when it creates the database for the first time. Changing it in `.env` later does not change the password of a database that already exists.

## Rules of the file

The format is simple, and three rules cover almost everything:

| Rule                                     | Example                                 |
| ---------------------------------------- | --------------------------------------- |
| One `NAME=value` per line                | `TZ=Asia/Tbilisi`                       |
| A line that starts with `#` is a comment | `# Generate with: openssl rand -hex 32` |
| A value with `$` goes in single quotes   | `DB_PASSWORD='pa$word'`                 |

Without the quotes Compose reads `$word` as one more variable, finds nothing and your password becomes `pa`.

> **Be careful**: a variable from your shell wins over the one in `.env`. Names like `USER`, `HOME` and `PATH` already exist in your shell, so do not use them as names in `.env`.

## Keep it out of git

If you keep your stacks in a git repository, the `.env` files must stay out of it. One line in `.gitignore` covers every folder:

```text
.env
```

Now nobody can see which names a stack needs, and in a year that includes you. For that we keep a second file next to it, `.env.example`, with the same names and without the real values:

```ini
# Generate with: openssl rand -hex 32
SECRET_ENCRYPTION_KEY=REPLACE_WITH_YOUR_OWN_KEY
```

On a new server it becomes the real file with one command, and then you fill in the values:

```bash
cp .env.example .env
```

This is how [my stacks](https://github.com/KostaD02/personal-lab/tree/main/stacks) are published.

> **Be careful**: if a real secret was already pushed, removing it from the file is not enough, it stays in the git history. Create a new token or password and replace the old one.

## It is still a plain text file

A `.env` file separates your values, it does not hide them:

- The file is not encrypted. Anyone who can read `/opt/stacks` can read it.
- `docker compose config` prints every value in clear text. Do not paste its output into an issue or a chat.
- The backup from the [eighth part](/blog/home-server-backups/) copies `/opt/stacks`, so the `.env` files are in every backup set. That is what we want, a restored Homarr needs the same key it was encrypted with.

## Summary

Your secrets and personal values now live in `.env` files, not in the Compose files. We have:

- **One Place**: the secrets and personal values of a stack are in its `.env`, and `docker-compose.yml` only has `${NAME}`.
- **Loud Failures**: `${NAME:?set it in .env}` stops Compose when a secret is missing, so a container never starts with an empty one.
- **Safe Sharing**: git ignores `.env`, and `.env.example` shows which names a stack needs.
- **Controlled Changes**: `docker compose config` shows the result and `docker compose up -d` applies it.

In the next part we will put the server to work: [How to self-host n8n on a home server](/blog/n8n-home-server-setup/). For reference, you can check my project in the [personal-lab repository](https://github.com/KostaD02/personal-lab).

Have fun!
