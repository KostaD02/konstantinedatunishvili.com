---
layout: "article.njk"
title: How to add storage that survives a reboot
description: Partition, format and permanently mount a second drive on a home server, using its UUID and fstab.
image: "/assets/images/home-server-storage.png"
imageAlt: Storage illustration
date: 2026-12-08
chips: ["Self-host", "Linux", "Storage"]
tags:
  - post
  - tech
  - self-host
---

This is the fourth part of the [self-hosting series](/tags/self-host).
In the [previous part](/blog/keep-home-server-running/) we made sure the server stays online 24/7. Now it needs space. The system lives on the SSD, but Docker volumes, backups and media need a drive of their own.

In this article, you will learn how to partition, format and mount a second drive at `/mnt/data`, so it is there again after every reboot.

> **TL;DR**: Find the drive with `lsblk`, create a GPT partition with an `ext4` filesystem, then mount it by UUID in `/etc/fstab` with the `nofail` option. Test it with `mount -a` before you reboot.

> **Keep in mind**: if your server only has one drive, you can skip the partitioning. You are already using its full capacity at the root partition (`/`). Just create the folder with `sudo mkdir -p /mnt/data` and `sudo chown $USER:$USER /mnt/data`, so the paths in the next parts still work.

> **Keep in mind**: we edit files with `vim` in this article. If you do not know `vim`, replace it with `nano` in the commands, it is the easiest way. In `nano`, press `Ctrl + O` to save and `Ctrl + X` to exit.

## Find the drive

Before we can mount a drive, we have to identify it. List all block devices:

```bash
lsblk -o NAME,SIZE,MODEL,MOUNTPOINTS
```

Look for the drive that matches the size of your second drive and note its **NAME**, for example `sdb`. The drive that shows mount points like `/` and `/boot` is your system drive, leave that one alone.

A name like `/dev/sdb` is fine for the next few commands, but it can change if you swap SATA ports. That is why we will mount the drive by its UUID later. The UUID is baked into the partition itself, so it never changes.

## Partition and format

If the drive is brand new, or it has a non-Linux filesystem like NTFS, it needs to be initialized.

> **Be careful**: these steps permanently erase all data on the target drive. Verify the device name (for example `/dev/sdb`) multiple times!

First, create the partition table. We use GPT because it is the modern standard for drives of any size:

```bash
sudo parted /dev/sdb mklabel gpt
```

Then create a single partition that uses 100% of the drive:

```bash
sudo parted /dev/sdb mkpart primary ext4 0% 100%
```

Now format the new partition (`/dev/sdb1`) as `ext4`. The label `DATA` makes it easier to recognize later:

```bash
sudo mkfs.ext4 -L "DATA" /dev/sdb1
```

Formatting generates a unique ID. Read it with:

```bash
lsblk -f
```

Copy the **UUID** shown next to `sdb1`, we need it in a moment.

## Create the mount point

A drive has to be attached to a directory to be accessible. We will use `/mnt/data`:

```bash
sudo mkdir -p /mnt/data
```

> **Be careful**: do not move files into `/mnt/data` until the drive is mounted. Anything written there while the drive is unmounted lands on your SSD and becomes "invisible" once the drive is attached on top of it.

## Mount it on every boot

The `/etc/fstab` file tells the operating system which drives to mount at boot. Open it:

```bash
sudo vim /etc/fstab
```

Add the following lines to the end of the file, replacing the UUID with your own:

```
# /dev/sdb1
UUID=<YOUR_UUID> /mnt/data ext4 defaults,noatime,nofail 0 2
```

| Option     | Description                                                                                |
| ---------- | ------------------------------------------------------------------------------------------ |
| `defaults` | Standard options (read-write, exec and so on)                                              |
| `noatime`  | Disables "last accessed" timestamps, which reduces disk wear and improves performance      |
| `nofail`   | **Crucial.** Prevents the system from hanging at boot if the drive is disconnected or dead |
| `0 2`      | `0` disables dump backups, `2` sets the order for filesystem error checking                |

## Test before you reboot

> **Be careful**: never reboot immediately. A typo in `fstab` can break your boot process.

First let the system check the file for mistakes:

```bash
sudo findmnt --verify
```

Then reload the daemon and mount everything that `fstab` lists:

```bash
sudo systemctl daemon-reload
sudo mount -a
```

Check that the drive is mounted:

```bash
df -h | grep /mnt/data
```

You should see one line with the size of your drive.

## Set the ownership

A freshly formatted drive belongs to `root`. Now that it is mounted, give it to your user:

```bash
sudo chown $USER:$USER /mnt/data
```

This has to happen after mounting. The ownership is stored on the drive's own filesystem, not on the empty folder underneath it, so a `chown` before mounting would be lost.

Test that you can write to it:

```bash
touch /mnt/data/test_write && rm /mnt/data/test_write
```

No output means it worked. As a final check, reboot the server and run `df -h | grep /mnt/data` again. The drive should be back without you doing anything.

## Summary

In this guide, we covered how to turn a blank second drive into permanent storage for the server. We have:

- Created a **GPT** partition table and an **ext4** filesystem.
- Mounted the drive by **UUID** in `/etc/fstab`, with `nofail` so a missing drive never blocks the boot.
- Tested the configuration **before** rebooting.

The server has been expanded from a single boot drive to a dual-volume system, and `/mnt/data` is where everything from the next parts will live. In the next part we will configure Docker: [How to configure Docker for a home server](/blog/docker-home-server-setup/). For reference, you can check my project [here](https://github.com/KostaD02/personal-lab).

Have fun!
