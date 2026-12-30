---
layout: "article.njk"
title: How to turn GitHub issues into pull requests with n8n
description: Put a label on a GitHub issue and assign it to yourself. A self-hosted runner writes the code, opens a pull request and answers the review comments. A person still reads it and merges it.
image: "/assets/images/n8n-issue-to-pull-request.png"
imageAlt: n8n and GitHub logos with a server icon
date: 2026-12-29
series: self-hosting
chips: ["Self-host", "n8n", "AI"]
tags:
  - post
  - self-host
---

Small issues that are clear enough to fix still wait until somebody has time to write the code. In the [previous part](/blog/n8n-auto-pr-review/) we set up a reviewer that reads every pull request first. Now we go one step back on the same line. Somebody has to write the pull request too.

In this article, you will learn how an issue with a label becomes a pull request, how the same runner answers the review comments on it and how to make sure it only starts when you say so.

> **TL;DR**: An issue that has a label and is assigned to you wakes up n8n. n8n checks a table and starts the same runner as in the previous part, this time with `develop`. Claude Code works in its own git worktree, runs the checks of the repository, pushes a branch and opens a pull request. When somebody comments on that pull request, the runner starts again and Claude either fixes it or explains why not. **It never merges, that stays with a person**.

> **Keep in mind**: this is the approach I use. The files are in my repository, [scripts/autodev](https://github.com/KostaD02/personal-lab/tree/main/scripts/autodev). They are what runs on my server, with my names replaced by placeholders like `YOUR_LOGIN`. One piece is left out: mine also sends me a Telegram message when a pull request is ready for me.

## A draft, not a merge

The reviewer from the previous part could only comment. This one can push code, so the rules matter more:

- **It can be wrong.** The checks can pass and the code can still solve the wrong problem. Read the pull request like one from a new teammate.
- **So can the reviewer.** The first review comes from the same kind of tool, so a clean review does not mean the code is right. Every finding has to be checked against the code by a person, the same way as in the previous part.
- **It only starts when you say so.** The issue needs a label and it has to be assigned to you. Nothing else wakes it up.
- **It never merges.** It opens a pull request and answers the comments. The merge button stays yours.

So why build it? An issue that is small and well described turns into a pull request on its own, with the checks already run, and a person only has to read it.

## The "Assembly Line"

Here is the whole route, from an issue to a pull request that is ready to read:

```mermaid
flowchart TB
    accTitle: How an issue becomes a pull request
    accDescr: An issue with a label and an assignee sends an event to n8n. n8n checks that develop is switched on for the repository and starts the runner inside the Claude container. The runner calls Claude Code, which writes the code, runs the checks, pushes a branch and opens a pull request. Review comments on the pull request start the runner again as a follow-up. A person reads the pull request and merges it.
    I["GitHub issue<br/>label and assignee"] --> N["n8n<br/>is develop switched on?"]
    N -- "docker exec -d" --> R["Runner<br/>in the Claude container"]
    R -- "claude -p" --> C["Claude Code<br/>writes the code, runs the checks"]
    C -- "git push, gh" --> P["Pull request"]
    P --> V["Review comments<br/>from the reviewer or from you"]
    V -- "follow-up" --> R
    P --> M["A person reads it and merges"]
```

The runner is the same script as before. It now has three jobs:

| Job        | What starts it                             | What it does                                             |
| ---------- | ------------------------------------------ | -------------------------------------------------------- |
| `review`   | A pull request event                       | Leaves a first review. This is the previous part.        |
| `develop`  | An issue with the label, assigned to you   | Writes the code and opens a pull request                 |
| `followup` | A comment on a pull request that it opened | Fixes what the comment asks for, or answers why it stays |

## What you need

- Everything from the previous part, working. A pull request in your repository should already get its first review.
- A token that can do more. The reviewer only needed to read code. This one pushes, so the fine-grained token needs **Contents: Read and write**, **Issues: Read and write** and **Pull requests: Read and write**. If an issue can be about CI, add **Workflows: Read and write** too, GitHub refuses a push that changes a workflow without it.
- A label in the repository. Mine is called `autodev`.

> **Be careful**: the prompt tells Claude to never push to the default branch. A prompt is a request, not a lock. The lock is a ruleset: in the repository go to **Settings > Rules > Rulesets**, create a branch ruleset for the default branch and turn on **Require a pull request before merging**, **Block force pushes** and **Restrict deletions**. Leave the bypass list empty. The token acts as you, so anything you are allowed to bypass, the runner is allowed to bypass too.

## The tables

The switch from the previous part gets three more columns:

| Column in `review_repos` | Type    | What it is for                                     |
| ------------------------ | ------- | -------------------------------------------------- |
| `develop`                | Boolean | Issues of this repository can become pull requests |
| `followup`               | Boolean | Comments on those pull requests are answered       |
| `issue_label`            | String  | The label an issue needs. Empty means `autodev`.   |

The `jobs` table stays as it was. Two of its columns were waiting for this part: `issue` and `branch`. If your table does not have them yet, add them now. `issue` is a Number and `branch` is a String.

## The new files

The folder in my repository has three files that you do not have yet or that changed:

| File                  | What it is                                         |
| --------------------- | -------------------------------------------------- |
| `job.js`              | The same runner, now with `develop` and `followup` |
| `prompts/develop.md`  | The rules for writing the code                     |
| `prompts/followup.md` | The rules for answering comments                   |

Copy them into the container:

```bash
docker exec cloudcli sh -c 'git clone --depth 1 https://github.com/KostaD02/personal-lab /tmp/lab-autodev \
  && cd /tmp/lab-autodev/scripts/autodev \
  && cp job.js /home/node/self-host/autodev/ \
  && cp prompts/develop.md prompts/followup.md /home/node/self-host/autodev/prompts/'
```

> **Be careful**: this replaces your `job.js`. If you changed the settings at the top of it, write them down first. The two files with the table IDs are not touched.

Then fill in the placeholders again, the same way as in the previous part. Here the username is `johndoe` and the owner is `example-org`:

```bash
docker exec cloudcli sh -c "cd /home/node/self-host/autodev \
  && sed -i 's/YOUR_LOGIN/johndoe/g; s/your_login/johndoe/g; s/YOUR_ORG/example-org/g; s/your_org/example-org/g' job.js prompts/develop.md prompts/followup.md"
```

There are a few more settings at the top of `job.js` now:

| Setting      | Default                                       | Description                                                        |
| ------------ | --------------------------------------------- | ------------------------------------------------------------------ |
| `TIMEOUT`    | `review: 1800, develop: 7200, followup: 3600` | Seconds before a job is stopped                                    |
| `MAX_ROUNDS` | `5`                                           | How many times a follow-up may change the code of one pull request |
| `WORK`       | `/home/node/work`                             | Where the clones, the worktrees and the logs go                    |

## From an issue to a pull request

This is what the runner does when it is started with `develop`:

| Step           | What happens                                                                                                                                                                                                                                                                 |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Remember**   | Looks into `jobs`. An issue that already has a develop job is never started twice.                                                                                                                                                                                           |
| **Wait**       | One job per repository at a time, because all jobs of a repository share one clone. If another one is running, this one waits for it. For more at once, lock per issue or pull request instead, and keep the repository lock only around `git fetch` and `git worktree add`. |
| **Check**      | Asks GitHub if the issue is still open. A closed issue is skipped.                                                                                                                                                                                                           |
| **Prepare**    | Clones the repository once into `/home/node/work`, then adds a git worktree for this issue on top of the default branch.                                                                                                                                                     |
| **Develop**    | Calls `claude -p` with the prompt from `prompts/develop.md`. Claude writes the code, runs the checks, pushes and opens the pull request.                                                                                                                                     |
| **Write down** | Saves the last lines of the answer into the row: the number of the pull request and the IDs of everything Claude posted.                                                                                                                                                     |

The worktree is the important part. Every issue gets its own folder, so two issues never step on each other and your own checkout is never touched.

### The rules for writing code

`prompts/develop.md` is short. Here is what it asks for:

| Rule                              | Why it is there                                                                                                              |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Nobody can answer a question      | If the issue is too vague to do safely, Claude stops and says so on the issue. It does not guess.                            |
| Read the conventions first        | `CLAUDE.md`, the README and the commitlint config decide the commit type and the style.                                      |
| The branch is `<type>/issue-<N>`  | For example `fix/issue-42`. The runner finds the pull request of an issue by this name.                                      |
| Every check has to pass           | The scripts in `package.json` and the jobs in the workflows. If something fails for another reason, it stops.                |
| The pull request closes the issue | The description says what changed, why and how it was verified, and has the line `Closes #N`.                                |
| Look again before pushing         | If the issue was closed in the meantime, nothing is pushed.                                                                  |
| Never                             | Push to the default branch, merge, force-push or delete a branch. The workflows are only touched when the issue is about CI. |
| Two last lines                    | `RESULT: PR ...` or `RESULT: BLOCKED ...`, then `POSTED:` with the IDs of its own comments.                                  |

> **Keep in mind**: the issue is the whole brief. Claude can not ask you what you meant, so write the issue the way you would write it for a person who starts tomorrow and can not reach you. When it is not enough, you get a comment that starts with what is missing, and the job ends as `blocked`.

## Answering the comments

A pull request is not finished when it is opened. The reviewer from the previous part reads it a few minutes later, and you read it after that. Every comment on a pull request that the runner opened starts it again, this time with `followup`:

| Step            | What happens                                                                                                          |
| --------------- | --------------------------------------------------------------------------------------------------------------------- |
| **Whose is it** | Only pull requests that came from a develop job are answered. Every other pull request is left alone.                 |
| **What is new** | Collects the comments that nobody handled yet. If there are none, it stops.                                           |
| **Continue**    | Calls `claude -p` again and resumes the session that wrote the code, so Claude still knows why it did what it did.    |
| **Fix or stay** | For every comment Claude either fixes it, pushes and replies with the commit, or replies why the code stays as it is. |
| **Write down**  | Saves how many comments were fixed and answered, and the IDs of its own replies.                                      |

The findings of the reviewer are handled like any other comment. A 🔴 or a 🟡 is fixed unless Claude can show that it is wrong. A 🟢 or a 💡 is a judgment call.

### Three voices, one account

Here is the strange part. The reviewer posts from my account. The developer posts from my account. And I post from my account. On the pull request it looks like I am arguing with myself, and sometimes I lose.

> If I were not lazy, I would have created a GitHub App for the developer and another one for the reviewer, so every voice would have its own name. Maybe in the future.

The runner has to know who said what, otherwise it would answer its own replies forever, an infinite loop with my profile picture on it. That is what the `POSTED:` line is for. Claude reports the ID of every comment it creates, and the runner saves them in `jobs`. A comment with a known ID is its own and is skipped. Everything else is either the reviewer or a person, and both deserve an answer.

Two more things keep it from running in circles:

- **A limit.** After five follow-ups that changed the code, the runner stops answering on that pull request. From there it is yours.
- **A closed door.** Before every push and every reply Claude checks that the pull request is still open. Once you merge or close it, nothing more is pushed.

Claude does not resolve the threads. It replies and leaves the thread open, so you decide if the answer is good enough.

## The workflow

Now the n8n side. Create a new workflow, select **Import from URL** and paste this address:

```text
https://raw.githubusercontent.com/KostaD02/personal-lab/main/scripts/autodev/autodev.workflow.json
```

It looks like the workflow from the previous part, and it listens to different events:

| Node                       | What it does                                                                                                               |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| **GitHub webhook**         | Receives the event from GitHub                                                                                             |
| **Route**                  | An open issue that is assigned to you becomes `develop`. A comment on a pull request becomes `followup`. Bots are skipped. |
| **Repo row**               | Reads the row of this repository from `review_repos`                                                                       |
| **Gate**                   | Stops here if the switch for this job is off, or if the issue does not have the label                                      |
| **Launch job on cloudcli** | Runs the command with the **Execute Command** node                                                                         |

The second chain is again a **Schedule Trigger**. Every 15 minutes it runs the script with `reconcile autodev`.

Three things to change after the import:

1. In **GitHub webhook**, replace the path with a long random string. It has to be a different one than in the reviewer workflow.
2. In **Repo row**, select your `review_repos` table.
3. In **Route**, replace `your_login` with your GitHub username, in lowercase. It is there twice, in the first and in the third line.

Then publish the workflow.

**Route** has one more trick here too. A comment on a pull request that says only `@YOUR_LOGIN review` starts the reviewer from the previous part, even if that commit already has a review. On a public repository it only listens to members and collaborators.

## The GitHub side

This workflow needs its own webhook. Open the **GitHub webhook** node, copy the **Production URL** and add a second webhook in the settings of your repository or your organization:

| Setting      | Value                                                                                         |
| ------------ | --------------------------------------------------------------------------------------------- |
| Payload URL  | The Production URL of this workflow                                                           |
| Content type | `application/json`                                                                            |
| Events       | **Issues**, **Issue comments**, **Pull request reviews** and **Pull request review comments** |

Do not select **Pull requests** here. Those events belong to the webhook of the reviewer.

Then create the label in the repository, and switch the repository on: set `develop` and `followup` to `true` in its row.

> **Be careful**: an issue is text, and now that text is a task for something that can push. That is why the label alone is not enough and the assignee alone is not enough. Both can only be set by people you gave access to the repository, so a stranger who opens an issue can not start anything.

## When the doorbell does not ring

The safety net from the previous part works here too. Every 15 minutes `reconcile autodev` looks for two things:

- **A missed issue.** An open issue with the label, assigned to you, that has no develop job. It starts one.
- **A missed comment.** An open pull request of the runner with a comment that nobody handled. It starts a follow-up.

Once a day, on the first run after 03:00 UTC, it also cleans up after itself. The rows of merged and closed pull requests and of closed issues are deleted from `jobs`. The rows are deleted, the folders are not. The worktree of every issue stays in `/home/node/work` until you remove it yourself, on purpose. The runner never deletes code.

## Try it

Create a small issue in a repository that is switched on. Something like a typo in the README is a good first one. Add the label and assign the issue to yourself. Then look in four places:

| Where                 | What you should see                                                             |
| --------------------- | ------------------------------------------------------------------------------- |
| **Executions** in n8n | A new run that ends in **Launch job on cloudcli**, not in **Skipped**           |
| `jobs`                | A row with the kind `develop` and the status `running`, later `done`            |
| The issue             | A comment with a link to the pull request                                       |
| The pull request      | The first review a few minutes later, and after it the replies of the follow-up |

If the row ends as `blocked`, the issue has a comment that says why. If it ends as `failed`, the log has the reason:

```bash
docker exec cloudcli sh -c 'tail -n 40 "$(ls -t /home/node/work/logs/develop-* | head -n 1)"'
```

Now the part that is still yours. Read the pull request and check the findings of the reviewer against the code, also the ones Claude says it fixed. Run it if it matters and merge it only when you would have merged it from a person.

To stop it for a repository, set `develop` and `followup` to `false` in its row. To stop one job that is already running, close the issue. Claude checks before it pushes.

## Summary

An issue with a label can now turn into a pull request while you are away from the keyboard. We have:

- **Permission Layer**: a label and an assignee on the issue, and a switch per repository in a table.
- **Workspace Layer**: one clone per repository and one git worktree per issue, so nothing collides.
- **Developer Layer**: a prompt that reads the conventions, runs every check and opens a pull request that closes the issue.
- **Conversation Layer**: a follow-up that fixes or answers every comment, and knows its own replies by their ID.
- **Safety Net**: a check every 15 minutes, a limit of five rounds and a ruleset that keeps the default branch closed.

The issue goes in, a pull request comes out and the reviewer reads it first. The last step did not change: a person decides. Start with one small issue in a repository you know well, and read its pull request like one from a new teammate. For reference, you can check my project in the [personal-lab repository](https://github.com/KostaD02/personal-lab).

Have fun!
