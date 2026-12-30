---
layout: "article.njk"
title: How to keep a home server running 24/7
description: BIOS power recovery, GRUB kernel parameters and systemd settings that stop a home server from sleeping or dropping off the network.
image: "/assets/images/keep-home-server-running.png"
imageAlt: Power button illustration
date: 2026-12-07
series: self-hosting
chips: ["Self-host", "Linux", "systemd"]
tags:
  - post
  - self-host
---

A home server is only useful while it is on, and a fresh Linux install does not stay on by itself. In the [previous part](/blog/install-arch-linux-home-server/) we installed Arch Linux and connected to the server over SSH. The problem is that a fresh install still behaves like a desktop. It goes to sleep when nobody touches it, it stays off after a power cut and it saves power on the network card.

In this article, you will learn how to configure the BIOS, the kernel and [systemd](https://systemd.io/) so the server stays online 24/7 and comes back by itself after a power outage.

> **TL;DR**: Turn on AC power recovery in the BIOS, add `consoleblank=0 pcie_aspm=off` to GRUB, mask the sleep targets, tell `logind` to ignore the power button and the lid, and turn off Wi-Fi power saving.

> **Keep in mind**: if you do not need 24/7 uptime, or you prefer to put the machine to sleep yourself, you can skip this part. Just expect SSH disconnects and unexpected shutdowns. I edit files with `vim` in this article. If you do not know `vim`, replace it with `nano` in the commands, it is the easiest way. In `nano`, press `Ctrl + O` to save and `Ctrl + X` to exit.

## BIOS: the "Stay Alive" foundation

Before the OS even loads, the hardware must be told never to accept a powered-down state.

### How to enter the BIOS

There are two easy ways. The first one is to press the BIOS key while the machine boots:

| Vendor                  | Key                           |
| ----------------------- | ----------------------------- |
| ASUS                    | `Del` or `F2`                 |
| MSI / Gigabyte / ASRock | `Delete`                      |
| HP                      | `F10` (sometimes `Esc` first) |
| Dell                    | `F2` or `F12`                 |
| Lenovo                  | `F2` or `Fn + F2`             |

The second one is to ask the running system to reboot straight into it:

```bash
systemctl reboot --firmware-setup
```

### What to change

| Setting           | Value    | Purpose                                                                    |
| ----------------- | -------- | -------------------------------------------------------------------------- |
| AC Power Recovery | Power On | Starts the server by itself when the power comes back after an outage      |
| ErP Ready         | Disabled | Prevents the motherboard from cutting power to networking for "efficiency" |
| Fast Boot         | Disabled | Ensures all hardware (including that Wi-Fi card) is properly initialized   |

> **Keep in mind**: the names differ between vendors. AC Power Recovery is also called "Restore on AC Power Loss" or "AC Back".

## Kernel stability via GRUB

By default the kernel saves power on the PCIe bus, which is where the Wi-Fi card lives. On a desktop nobody notices. On a server it causes latency and can make the machine "ghost", which means it stops answering on the network until something wakes it up. We turn that off with two kernel parameters.

Open the GRUB configuration:

```bash
sudo vim /etc/default/grub
```

Find the `GRUB_CMDLINE_LINUX_DEFAULT` line and add `consoleblank=0` and `pcie_aspm=off`. It should look like this:

```bash
GRUB_CMDLINE_LINUX_DEFAULT="loglevel=3 consoleblank=0 pcie_aspm=off"
```

- `consoleblank=0` disables console blanking, so the screen never powers down on its own.
- `pcie_aspm=off` disables Active State Power Management for PCIe, so the Wi-Fi card stays at full power.

Rebuild the GRUB config:

```bash
sudo grub-mkconfig -o /boot/grub/grub.cfg
```

Kernel parameters only apply on the next boot. We will reboot once, at the end.

## The "Anti-Nap" protocol

Even with the hardware and the kernel prepared, systemd will still try to put the machine down for a nap. We must explicitly forbid it, in two places.

### Mask the sleep targets

Masking is the strongest way to disable a unit. It links the unit to `/dev/null`, so nothing can start it:

```bash
sudo systemctl mask sleep.target suspend.target hibernate.target hybrid-sleep.target
```

Verify the status:

```bash
systemctl status sleep.target
```

You should see `Loaded: masked`.

### Configure the login daemon

The login daemon handles the physical triggers: the power button, the laptop lid and the idle timeout. We need to tell it to ignore everything.

```bash
sudo vim /etc/systemd/logind.conf
```

In the `[Login]` section, uncomment these lines (remove the `#`) and set them to `ignore`:

```ini
[Login]
HandlePowerKey=ignore
HandleLidSwitch=ignore
HandleLidSwitchExternalPower=ignore
IdleAction=ignore
IdleActionSec=0
```

This also applies after the reboot at the end.

> **Be careful**: with `HandlePowerKey=ignore` a short press of the power button does nothing anymore. To shut the server down, run `sudo poweroff` over SSH.

## Disable Wi-Fi power saving

> **Keep in mind**: this step is only needed if the server uses Wi-Fi. With an Ethernet cable you can skip it.

By default NetworkManager lets the Wi-Fi card save energy by pulsing its power. For a server this is a disaster. It introduces latency spikes and the interface can become unreachable until the server itself sends a packet. We force NetworkManager to keep the radio at 100% power at all times.

Create a configuration file:

```bash
sudo vim /etc/NetworkManager/conf.d/wifi-powersave-off.conf
```

Set the following value:

```ini
[connection]
wifi.powersave = 2
```

NetworkManager uses numbers for this setting:

| Value | Meaning                          |
| ----- | -------------------------------- |
| `0`   | Use the default                  |
| `1`   | Do not touch the current setting |
| `2`   | Disable power saving             |
| `3`   | Enable power saving              |

Restart NetworkManager to apply the change. If you are connected over Wi-Fi, your SSH session can freeze for a few seconds:

```bash
sudo systemctl restart NetworkManager
```

To verify it, install the `iw` utility and ask the interface. `iw dev` shows the interface name, usually `wlan0`:

```bash
sudo pacman -S iw
iw dev
iw dev wlan0 get power_save
```

The output should be `Power save: off`.

## Reboot and check

Now reboot, so the kernel parameters and the login daemon settings take effect:

```bash
sudo reboot
```

Connect again and check the kernel command line:

```bash
ssh <username>@192.168.1.22
cat /proc/cmdline
```

You should see `consoleblank=0` and `pcie_aspm=off` in the output.

The last thing to test is the power recovery. Shut the server down with `sudo poweroff`, unplug the power cable for ten seconds and plug it back in. The server should start on its own, without anyone pressing the button.

## Summary

The server has moved from a "desktop-first" energy-saving configuration to a "server-first" mode that never stops. We have:

- **Hardware Layer**: BIOS settings make the server resume immediately when the power comes back, without human intervention.
- **Kernel Layer**: GRUB parameters stop the PCIe bus from entering low-power states that disrupt remote access.
- **System Layer**: systemd masking and the `logind` overrides create a "Never Sleep" policy, where the power button, the lid and inactivity are non-events.
- **Network Layer**: Wi-Fi power management is off, so the server stays responsive and SSH does not time out.

The server is now a reliable, 24/7 "Immortal" node. In the next part we will give it more space: [How to add storage that survives a reboot](/blog/home-server-storage/). For reference, you can check my project in the [personal-lab repository](https://github.com/KostaD02/personal-lab).

Have fun!
