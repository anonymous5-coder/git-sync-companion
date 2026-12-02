# GitSync Companion for Obsidian

[![GitHub Release](https://img.shields.io/github/v/release/anonymous5-coder/git-sync-companion)](https://github.com/anonymous5-coder/git-sync-companion/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

A companion for [Obsidian Git](https://github.com/Vinzent03/obsidian-git), with a dual-action floating button for local commits and full synchronization, plus configurable startup and app-background actions.

> **Testing:** v1.2.0 was tested by the maintainer on one Android device running Obsidian 1.15.1 with the then-current installed Obsidian Git version. Manual local commit, full remote synchronization, app-switch/background handling, Boot Sync, and GitHub-unavailable failure handling were checked and passed on that device. These results are specific to the tested device and versions; they do not establish compatibility with every Android device or future release. Desktop `quit` handling remains untested.

---

## The Problem It Solves

If you use `obsidian-git` on Android or iOS:
1. **The Mobile Timer Myth:** Ticking timers (whether 60-second debounce or 6-second pre-commits) fail on mobile because users don't wait for timers—they write quick thoughts and pocket or swipe the phone away.
2. **Mobile Process Termination:** One owner measurement on an Android device observed a process-termination window of about 657ms and a local `isomorphic-git` commit taking about 1,884ms; these are device-specific measurements, not general benchmarks. GitSync Companion attempts to save the active Markdown view before committing, but Android may terminate Obsidian before the handler runs or finishes. Boot Sync can retry work that was already persisted; it cannot recover edits that never reached disk.
3. **Boot-Time Worktree Collisions:** Obsidian Git's `autoPullOnBoot` pulls during startup initialization before local edits are committed. If uncommitted changes exist from an interrupted session, pull halts with worktree errors.
4. **Navigation Friction:** Opening the command palette or pulling ribbon menus on small mobile screens creates cognitive and physical drag.

---

## Key Features (The "Handy / Intentional" Architecture)

* 🔘 **Dual-Action Floating Action Button (FAB):**
  * **Short Tap (< `holdDuration`, default 650ms): Instant Local Commit.**
    - Staged and committed directly to local `.git/objects` (fast local commit without network; ~1.9s measured on mobile scoped storage).
    - Does not require network access; it commits through the local Obsidian Git repository.
    - Turns **🔵 Blue ("Committed Locally / Safe to Exit")** with a crisp single haptic buzz (`40ms` on mobile touch) when committed (or stays **🟠 Orange** if edits arrive mid-commit or on skip/error, and returns to clean **⚪ Idle** if nothing to commit and nothing unpushed).
  * **Long Press / Hold ($\ge$ `holdDuration`, default 650ms): Full Remote Sync.**
    - Delegates to Obsidian Git's `commitAndSync` action. The exact commit/pull order follows Obsidian Git's configured sync method and pull-before-push setting.
    - Button pulses with accent glow while holding $\to$ dual haptic buzz (`[50, 50, 100]` on mobile touch) $\to$ spinning sync animation $\to$ **🟢 Green Checkmark** (or **🔵 Blue** if offline with unpushed commits).
  * **Touch Dragging (> 8px displacement):**
    - Freely drag and reposition the button anywhere on screen. Position persists across app restarts and automatically clamps during screen rotation.

* 🛡️ **Best-Effort Local Exit Commit:**
  - When Obsidian is minimized or switched (`document.visibilityState === "hidden"`, plus `workspace.on("quit")` via `Tasks` with a 10s cap on desktop), GitSync Companion flushes the active markdown editor and runs a local commit (or full sync if configured).
  - This is best-effort lifecycle handling, not a guarantee that a commit completes before Android terminates the process. Boot Sync can attempt to process changes that remain uncommitted on a later launch.

* 🔄 **Boot Sync:**
  - When enabled, attempts to run about `2000ms` after `workspace.onLayoutReady`, provided the Git status check detects uncommitted or unpushed work.
  - Delegates to Obsidian Git's `commitAndSync` action. Its configured sync method determines the operation order.
  - Merge conflicts, authentication failures, network errors, and plugin/API incompatibilities can prevent synchronization from completing.

* 📳 **Haptic Feedback:** Crisp vibrations for single tap (40ms) and long hold (50ms, 50ms, 100ms).

* ⚙️ **Transparent, Flat Settings:** Direct, clean controls for Mobile FAB, Desktop FAB, Hold Duration slider (400–1200ms), Boot Sync, Exit Action, and Haptics.

---

## Obsidian Git integration

GitSync Companion requires the Obsidian Git community plugin to be installed and enabled. The integration currently uses Obsidian Git's internal `promiseQueue`, `gitActions`, and `gitManager` interfaces; these are not a documented public extension API and may change between releases. The integration has been source-reviewed against Obsidian Git 2.44.0, but this does not replace runtime testing on the target Obsidian and Obsidian Git versions.

### Network use and remote services

GitSync Companion does not provide or select a separate synchronization service. When you request a full sync, it delegates the operation to the installed Obsidian Git plugin. Obsidian Git connects to the Git remote configured for your vault (for example, GitHub, GitLab, or a self-hosted Git server) to perform the configured fetch, pull, and/or push operations. The remote destination and authentication are configured through your Git/Obsidian Git setup. A local-only commit does not require a network connection. GitSync Companion's purpose is to invoke and present these Obsidian Git operations; it does not require a GitSync Companion account or a separate GitSync Companion server.

## Recommended Obsidian Git Settings

To ensure GitSync Companion and Obsidian Git work in harmony:

| Obsidian Git Setting | Recommended Value | Reason |
| :--- | :--- | :--- |
| **Pull on startup** | `OFF` (`false`) | Avoids a separate startup pull before GitSync Companion's boot-sync attempt. |
| **Auto commit-and-sync interval (minutes)** | `0` (Disabled) | Disables scheduled automatic commits and syncs. |
| **Auto push interval (minutes)** | `0` (Disabled) | Disables scheduled pushes when separate commit/push intervals are enabled. |
| **Auto pull interval (minutes)** | `0` (Disabled) | Disables scheduled pulls that could overlap with a Companion sync. |
| **Auto commit-and-sync after stopping file edits** | `OFF` (`false`) | Avoids an additional debounced automatic commit routine. |
| **Pull on commit-and-sync** | `ON` (`true`) | Keeps pull enabled as part of Obsidian Git's sync action. |
| **Push on commit-and-sync** | `ON` (`true`) | Allows Obsidian Git to push after its commit-and-sync operation. |

---

## Installation

### Method 1: Manual Installation
1. Download `main.js`, `manifest.json`, and `styles.css` from the [Latest Release](https://github.com/anonymous5-coder/git-sync-companion/releases).
2. Copy the files into your vault under:
   ```
   <your-vault>/.obsidian/plugins/git-sync-companion/
   ```
3. In Obsidian, go to **Settings** $\to$ **Community plugins** and enable **GitSync Companion**.

---

## Development

```bash
# Clone repository
git clone https://github.com/anonymous5-coder/git-sync-companion.git
cd git-sync-companion

# Install dev dependencies
npm install

# Build
npm run build
```

---

## License

MIT License. See [LICENSE](LICENSE) for details.
