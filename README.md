# GitSync Companion for Obsidian

[![GitHub Release](https://img.shields.io/github/v/release/anonymous5-coder/git-sync-companion)](https://github.com/anonymous5-coder/git-sync-companion/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

A companion for [Obsidian Git](https://github.com/Vinzent03/obsidian-git). It adds a dual-action floating button for local commits and full synchronization, along with configurable startup and app-background actions. GitSync Companion delegates Git operations to Obsidian Git; it is not a separate Git engine or synchronization service.

> **Testing:** v1.2.1 was tested by the maintainer on one Android device running Obsidian 1.15.1 and Obsidian Git 2.44.0. Manual local commit, full remote synchronization, app-switch/background handling, Boot Sync, and GitHub-unavailable failure handling were checked and passed on that device. These results are specific to the tested device and versions; they do not establish compatibility with every Android device or future release. Desktop `quit` handling remains untested.

---

## The Problem It Addresses

Mobile use can make timer-based synchronization less dependable: a short writing session may end or the app may be backgrounded before a scheduled timer runs.

Other situations this plugin is designed to address:

1. **Short mobile sessions:** A user may write a quick note and leave the app before a periodic or debounced sync runs.
2. **Mobile process termination:** In one maintainer measurement on an Android device, the observed process-termination window was about 657 ms, while a local `isomorphic-git` commit took about 1,884 ms. These are device-specific observations, not general benchmarks. GitSync Companion attempts to save the active Markdown view before committing, but Android may terminate Obsidian before the handler runs or finishes. Boot Sync can attempt to process changes that were persisted but remain uncommitted; it cannot recover edits that never reached disk.
3. **Boot-time worktree collisions:** Obsidian Git's `autoPullOnBoot` can pull during startup initialization before local edits are committed. If uncommitted changes remain from an interrupted session, the pull may stop because the worktree is not clean. Companion's Boot Sync is intended to run after Obsidian's layout is ready and to use Obsidian Git's commit-and-sync action.
4. **Mobile navigation friction:** A floating control provides an alternative to opening the command palette or navigating ribbon menus for common commit and sync actions.

---

## Features

### Dual-action floating button (FAB)

- **Short tap:** Requests a local commit through Obsidian Git. This does not require a network connection.
- **Long press:** Requests Obsidian Git's `commitAndSync` action. The exact operation order follows Obsidian Git's configured sync method and settings.
- **Drag:** Move the button to a preferred screen position. Its position is saved and clamped to the visible screen area when the viewport changes.

The default hold duration is **650 ms**. It can be adjusted from **400 to 1200 ms** in 50 ms increments.

The button communicates the plugin's observed state:

- **Orange:** Changes are detected or a local commit could not be confirmed.
- **Blue:** Changes have been committed locally, but may still need to be pushed.
- **Sync animation:** A synchronization operation is in progress.
- **Green checkmark:** Obsidian Git reported a completed synchronization. The success indicator returns to idle after approximately two seconds.

These indicators represent the state Companion can observe through Obsidian Git's interfaces. They are not an independent verification of the remote repository.

### Best-effort app-background and exit action

When Obsidian becomes hidden (for example, when the user switches apps, minimizes the window, or locks the screen), Companion attempts to save the active Markdown view and then performs the configured action if work is pending.

Available actions:

- **Local Commit Only** — attempts a local commit.
- **Full Remote Sync** — attempts Obsidian Git's commit-and-sync action.
- **Disabled** — performs no background/exit action.

On desktop, Companion also registers an Obsidian workspace `quit` handler and gives its work a maximum wait of 10 seconds.

This is best-effort lifecycle handling, not a guarantee that a commit or remote sync will finish before Android terminates the process or the operating system suspends the app. Boot Sync may attempt to process persisted changes on a later launch.

### Boot Sync

When enabled, Companion waits approximately **2 seconds after Obsidian's layout is ready**, then checks whether there are uncommitted changes or local commits waiting to be pushed. If work is detected, it attempts Obsidian Git's commit-and-sync action.

Boot Sync does not run a full sync unconditionally on every launch. Its operation order follows Obsidian Git's configured sync method and settings.

**Important:** If you use Companion's Boot Sync, turn **Auto pull on boot** off in Obsidian Git. This avoids a separate startup pull running before Companion's recovery attempt.

### Haptic feedback

On supported mobile touch interactions, the FAB provides a short vibration for a tap and a double-pattern vibration for a long press. Haptic feedback can be disabled in Companion settings. Desktop mouse interactions do not provide this vibration feedback.

### Settings

The plugin settings include:

- Show floating action button on mobile
- Show floating action button on desktop
- Hold duration for full sync (400–1200 ms)
- Boot-time Git sync
- Action on app exit / background
- Haptic feedback

The mobile FAB is enabled by default; the desktop FAB is disabled by default.

---

## Obsidian Git integration

GitSync Companion requires the **Obsidian Git** community plugin to be installed and enabled.

Companion currently accesses Obsidian Git's internal `promiseQueue`, `gitActions`, and `gitManager` interfaces through a dedicated adapter. These are not a documented public extension API and may change between Obsidian Git releases. The integration has been source-reviewed against Obsidian Git 2.44.0, but source review does not replace runtime testing on the target Obsidian and Obsidian Git versions.

Companion does not implement a second Git engine or maintain an independent Git synchronization queue. It requests local commit and commit-and-sync operations through Obsidian Git's interfaces and uses Obsidian Git's queue for those actions.

## Recommended Obsidian Git settings

The following settings are recommended when using Companion's Boot Sync and FAB to avoid overlapping automatic operations. They are recommendations for this integration, not mandatory settings for Obsidian Git itself.

| Obsidian Git setting | Recommended value | Reason |
| :--- | :--- | :--- |
| **Auto pull on boot** | `OFF` (`false`) | Avoids a separate startup pull before Companion's Boot Sync attempt. |
| **Auto commit-and-sync interval (minutes)** | `0` (disabled) | Avoids a scheduled automatic commit-and-sync routine overlapping with a Companion action. |
| **Auto push interval (minutes)** | `0` (disabled) | Avoids separately scheduled pushes when separate commit/push intervals are configured. |
| **Auto pull interval (minutes)** | `0` (disabled) | Avoids separately scheduled pulls overlapping with a Companion action. |
| **Auto commit-and-sync after stopping file edits** | `OFF` (`false`) | Avoids an additional debounced automatic commit routine. |
| **Pull on commit-and-sync** | `ON` (`true`) | Allows Obsidian Git to include pulling in its configured commit-and-sync operation. |
| **Push on commit-and-sync** | `ON` (`true`) | Allows Obsidian Git to push as part of its configured commit-and-sync operation. |

If you change these settings, make sure they match the synchronization behavior you intend. Companion follows Obsidian Git's configured operation and does not override its sync method.

---

## Network use and remote services

GitSync Companion does not provide or select a separate synchronization service. When you request a full sync, it delegates the operation to the installed Obsidian Git plugin. Obsidian Git connects to the Git remote configured for your vault (for example, GitHub, GitLab, or a self-hosted Git server) to perform the configured fetch, pull, and/or push operations.

The remote destination and authentication are configured through your Git and Obsidian Git setup. A local-only commit does not require network access. Companion's purpose is to invoke and present Obsidian Git operations; it does not require a GitSync Companion account or a separate GitSync Companion server.

---

## Installation

### Method 1: Install from Obsidian Community Plugins (recommended)

1. Open your vault in Obsidian.
2. Go to **Settings → Community plugins**.
3. If community plugins are disabled, enable them.
4. Select **Browse**.
5. Search for **GitSync Companion**.
6. Open the plugin result and select **Install**.
7. After installation, select **Enable**.

You can also open the [GitSync Companion community listing](https://community.obsidian.md/plugins/git-sync-companion) to view the published listing.

### Method 2: Manual installation

1. Download `main.js`, `manifest.json`, and `styles.css` from the [latest GitHub Release](https://github.com/anonymous5-coder/git-sync-companion/releases).
2. Inside your vault, create the plugin folder if it does not already exist:
   ```
   <your-vault>/.obsidian/plugins/git-sync-companion/
   ```
3. Copy the three downloaded files directly into that folder. Do not place them inside an additional nested folder.
4. In Obsidian, open **Settings → Community plugins**.
5. Reload Obsidian if necessary, then enable **GitSync Companion**.

### Required companion plugin

Install and enable [Obsidian Git](https://github.com/Vinzent03/obsidian-git) as well. GitSync Companion depends on Obsidian Git for Git operations; installing Companion alone does not provide repository initialization, remote configuration, authentication, or Git synchronization.

---

## Development

```bash
# Clone repository
git clone https://github.com/anonymous5-coder/git-sync-companion.git
cd git-sync-companion

# Install development dependencies
npm install

# Build
npm run build
```

## License

MIT License. See [LICENSE](LICENSE) for details.
