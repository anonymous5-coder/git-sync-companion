import { App, Plugin, Notice, Platform, MarkdownView, Tasks } from "obsidian";
import { GitSyncCompanionSettings, DEFAULT_SETTINGS, SyncState } from "./types";
import { GitSyncCompanionSettingTab } from "./settings";
// Keep undocumented Obsidian Git runtime access behind the validated adapter boundary.
import { ObsidianGitAdapter, errorMessage, hasUncommittedChanges, isRecordValue } from "./obsidianGitAdapter";

const SVG_NS = "http://www.w3.org/2000/svg";

type InternalWorkspaceEvent =
  | "editor-change"
  | "obsidian-git:refs-changed"
  | "obsidian-git:head-change";

type WorkspaceEventRegistrar = (
  eventName: string,
  callback: () => void
) => ReturnType<App["workspace"]["on"]>;

interface SaveableView {
  save: () => unknown;
}

// Obsidian Git and editor-change emit workspace events outside Obsidian's public event typings.
// Keep this compatibility boundary narrow and validate the runtime method before invoking it.
function registerInternalWorkspaceEvent(
  workspaceValue: unknown,
  eventName: InternalWorkspaceEvent,
  callback: () => void
): ReturnType<App["workspace"]["on"]> {
  if (!isRecordValue(workspaceValue) || typeof workspaceValue.on !== "function") {
    throw new Error("Obsidian workspace event registration is unavailable.");
  }

  const register = workspaceValue.on as WorkspaceEventRegistrar;
  return register.call(workspaceValue, eventName, callback);
}

function hasSaveMethod(value: unknown): value is SaveableView {
  return isRecordValue(value) && typeof value.save === "function";
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function createFabIcon(kind: "sync" | "check"): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", kind === "check" ? "2.5" : "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");

  if (kind === "check") {
    const polyline = document.createElementNS(SVG_NS, "polyline");
    polyline.setAttribute("points", "20 6 9 17 4 12");
    svg.appendChild(polyline);
  } else {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute(
      "d",
      "M21.5 2v6h-6M2.5 22v-6h6M2 11.5a10 10 0 0 1 18.8-4.3M22 12.5a10 10 0 0 1-18.8 4.2"
    );
    svg.appendChild(path);
  }

  return svg;
}

export default class GitSyncCompanionPlugin extends Plugin {
  settings: GitSyncCompanionSettings;
  syncState: SyncState = "idle";
  isDirty = false;
  isCommittedLocally = false;
  isSyncing = false;
  hasEditsDuringSync = false;
  changeCount = 0;
  pendingLocalCommits = 0;
  pendingCommitStartChangeCount: number | null = null;

  fabEl: HTMLElement | null = null;
  successResetTimer: number | null = null;
  bootSyncTimer: number | null = null;
  handleResize: (() => void) | null = null;
  handleVisibilityChange: (() => void) | null = null;

  async onload() {
    await this.loadSettings();

    // 1. Settings Tab
    this.addSettingTab(new GitSyncCompanionSettingTab(this.app, this));

    // 2. Commands
    this.addCommand({
      id: "sync-now",
      name: "Sync Git now (Commit & Push)",
      callback: () => this.runDetachedTask("Sync command", () => this.triggerCommitAndSync("command"), true),
    });

    this.addCommand({
      id: "commit-local-now",
      name: "Commit locally now (Instant save)",
      callback: () => this.runDetachedTask("Local commit command", () => this.triggerLocalCommit("command"), true),
    });

    this.addCommand({
      id: "toggle-fab",
      name: "Toggle floating sync button",
      callback: () => this.toggleFab(),
    });

    // 3. Vault & Editor Modification Listeners (Mark dirty state immediately on keystroke)
    this.registerEvent(this.app.vault.on("modify", () => this.onVaultChange("modify")));
    this.registerEvent(this.app.vault.on("create", () => this.onVaultChange("create")));
    this.registerEvent(this.app.vault.on("delete", () => this.onVaultChange("delete")));
    this.registerEvent(this.app.vault.on("rename", () => this.onVaultChange("rename")));
    this.registerEvent(
      registerInternalWorkspaceEvent(this.app.workspace, "editor-change", () =>
        this.onVaultChange("editor")
      )
    );

    // 4. Hook obsidian-git events for visual badge updates
    this.registerEvent(
      registerInternalWorkspaceEvent(this.app.workspace, "obsidian-git:refs-changed", () =>
        this.runDetachedTask("Git refs refresh", () => this.onGitRefsChanged())
      )
    );
    this.registerEvent(
      registerInternalWorkspaceEvent(this.app.workspace, "obsidian-git:head-change", () =>
        this.runDetachedTask("Git head refresh", () => this.onGitRefsChanged())
      )
    );

    // 5. Local-Only Exit Sentry (App Switch, Screen Lock, Minimize, Swipe-Out)
    this.handleVisibilityChange = () => {
      if (document.visibilityState !== "hidden") return;
      this.runDetachedTask("Background lifecycle action", async () => {
        await this.flushActiveEditor();
        if (this.settings.exitAction === "commit" && this.isDirty) {
          await this.triggerLocalCommit("lifecycle-exit");
        } else if (this.settings.exitAction === "sync" && (this.isDirty || this.isCommittedLocally)) {
          await this.triggerCommitAndSync("lifecycle-exit");
        }
      });
    };

    document.addEventListener("visibilitychange", this.handleVisibilityChange);

    this.registerEvent(
      this.app.workspace.on("quit", (tasks: Tasks) => {
        const runQuitWork = async () => {
          let timeoutId: number | null = null;
          const work = (async () => {
            await this.flushActiveEditor();
            if (this.settings.exitAction === "commit" && this.isDirty) {
              await this.triggerLocalCommit("desktop-quit");
            } else if (this.settings.exitAction === "sync" && (this.isDirty || this.isCommittedLocally)) {
              await this.triggerCommitAndSync("desktop-quit");
            }
          })().catch((err) => {
            console.error("[GitSync Companion] Quit handler error:", err);
          });

          try {
            const timeoutPromise = new Promise<void>((resolve) => {
              timeoutId = window.setTimeout(resolve, 10000);
            });
            await Promise.race([work, timeoutPromise]);
          } finally {
            if (timeoutId !== null) {
              window.clearTimeout(timeoutId);
            }
          }
        };

        if (tasks && typeof tasks.add === "function") {
          tasks.add(runQuitWork);
        } else {
          this.runDetachedTask("Quit handler", runQuitWork);
        }
      })
    );

    // Dynamic Orientation & Viewport Resize Clamping
    this.handleResize = () => {
      if (this.fabEl) {
        const maxBottom = window.innerHeight - 60;
        const maxRight = window.innerWidth - 60;
        const currentBottom = parseInt(this.fabEl.style.bottom || "85", 10);
        const currentRight = parseInt(this.fabEl.style.right || "20", 10);
        const clampedBottom = Math.max(10, Math.min(maxBottom, currentBottom));
        const clampedRight = Math.max(10, Math.min(maxRight, currentRight));
        this.fabEl.style.bottom = `${clampedBottom}px`;
        this.fabEl.style.right = `${clampedRight}px`;
      }
    };
    window.addEventListener("resize", this.handleResize);

    // 6. Initialize UI & Unified Gold-Standard Boot Engine
    this.app.workspace.onLayoutReady(() => {
      this.initFab();
      if (this.settings.bootSync) {
        // Wait 2.0s for obsidian-git to initialize repository
        this.bootSyncTimer = window.setTimeout(() => {
          this.bootSyncTimer = null;
          this.runDetachedTask("Boot sync", () => this.runBootSync());
        }, 2000);
      }
    });
  }

  // Run asynchronous work from callbacks that do not observe returned promises.
  // Both synchronous throws and asynchronous rejections are handled at this boundary.
  runDetachedTask(label: string, task: () => Promise<unknown>, notify = false): void {
    const reportError = (error: unknown) => {
      console.error(`[GitSync Companion] ${label} failed:`, error);
      if (notify) {
        new Notice(`GitSync Companion: ${label} failed. Check the console for details.`, 4000);
      }
    };

    try {
      void task().catch(reportError);
    } catch (error) {
      reportError(error);
    }
  }

  // Helper: Flush active editor in-memory buffer to disk
  async flushActiveEditor(): Promise<void> {
    const activeView: unknown = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (hasSaveMethod(activeView)) {
      await activeView.save();
    }
  }

  clearSuccessResetTimer(): void {
    if (this.successResetTimer !== null) {
      window.clearTimeout(this.successResetTimer);
      this.successResetTimer = null;
    }
  }

  onVaultChange(type: string) {
    this.changeCount++;
    this.isDirty = true;
    this.isCommittedLocally = false;
    if (this.isSyncing) {
      this.hasEditsDuringSync = true;
    } else {
      this.syncState = "dirty";
      this.updateFabUI();
    }
  }

  // Idea I1 & I5: Fast Local Commit (Zero Network, Offline Durability)
  async triggerLocalCommit(source = "manual") {
    if (this.isSyncing) return;
    await this.flushActiveEditor();

    const gitAdapter = ObsidianGitAdapter.fromApp(this.app);
    if (!gitAdapter) return;

    const isUserTap = source !== "lifecycle-exit" && source !== "desktop-quit";
    const changeCountBefore = this.changeCount;
    if (this.pendingLocalCommits === 0) {
      this.pendingCommitStartChangeCount = changeCountBefore;
    }
    this.pendingLocalCommits++;

    const markDirty = () => {
      this.isDirty = true;
      this.isCommittedLocally = false;
      this.syncState = "dirty";
      this.updateFabUI();
    };

    const markCommitted = () => {
      this.isDirty = false;
      this.isCommittedLocally = true;
      this.syncState = "committed";
      this.updateFabUI();
    };

    try {
      const res: unknown = gitAdapter.supportsCommit
        ? await gitAdapter.commit({ fromAuto: !isUserTap, mode: "all" })
        : { status: "unsupported-api" };

      const outcome =
        isRecordValue(res) && res.status === "success" ? res.value : res;
      const commitStatus = isRecordValue(outcome) ? outcome.status : undefined;

      if (this.changeCount !== changeCountBefore) {
        markDirty();
        return;
      }

      if (commitStatus === "committed") {
        markCommitted();
        if (isUserTap) {
          new Notice("GitSync: Saved locally", 1500);
        }
        return;
      }

      if (commitStatus === "nothing-to-commit") {
        let canPush: boolean | null = null;
        try {
          canPush = (await gitAdapter.canPush()) === true;
        } catch (error) {
          console.warn("[GitSync Companion] Could not verify pending remote commits after a no-op local commit:", error);
        }

        if (this.changeCount !== changeCountBefore) {
          markDirty();
        } else if (canPush === true) {
          markCommitted();
        } else if (canPush === false) {
          this.isDirty = false;
          this.isCommittedLocally = false;
          if (this.syncState !== "success") {
            this.syncState = "idle";
            this.updateFabUI();
          }
        } else if (isUserTap) {
          new Notice("GitSync: Local commit status could not be confirmed.", 3000);
        }
        return;
      }

      markDirty();
      if (isUserTap) {
        const reason = isRecordValue(outcome) && typeof outcome.reason === "string" ? ` (${outcome.reason})` : "";
        new Notice(
          commitStatus === "skipped"
            ? `GitSync: Local commit skipped${reason}`
            : "GitSync: Local commit failed",
          3000
        );
      }
    } catch (err: unknown) {
      console.error("[GitSync Companion] Local commit failed:", err);
      markDirty();
      if (isUserTap) {
        new Notice(`GitSync: Local commit failed (${errorMessage(err)})`, 3000);
      }
    } finally {
      this.pendingLocalCommits = Math.max(0, this.pendingLocalCommits - 1);
      if (this.pendingLocalCommits === 0) {
        this.pendingCommitStartChangeCount = null;
      }
    }
  }

  // Idea I1: Full synchronization delegated to Obsidian Git's configured commitAndSync action.
  async triggerCommitAndSync(source = "manual") {
    if (this.isSyncing) {
      return;
    }
    await this.flushActiveEditor();

    // A success timeout from an earlier refs event must not overwrite this sync state.
    this.clearSuccessResetTimer();
    this.isSyncing = true;
    this.hasEditsDuringSync = false;
    this.syncState = "syncing";
    this.updateFabUI();

    const gitAdapter = ObsidianGitAdapter.fromApp(this.app);
    if (!gitAdapter) {
      new Notice("GitSync Companion: 'obsidian-git' is not active.");
      this.isSyncing = false;
      this.syncState = this.isDirty ? "dirty" : "idle";
      this.updateFabUI();
      return;
    }

    let syncCompleted = false;
    let localCommitCompleted = false;

    try {
      new Notice("GitSync: Syncing with GitHub...", 2000);

      // Use Obsidian Git's serialized action queue so the result can be awaited.
      // The command-only fallback cannot expose completion or failure reliably.
      if (!gitAdapter.supportsCommitAndSync) {
        throw new Error(
          "The installed Obsidian Git build does not expose the internal action interfaces required by GitSync Companion. This build is not compatible with the current integration."
        );
      }

      const actionResult: unknown = await gitAdapter.commitAndSync({
        fromAutoBackup: source.startsWith("lifecycle") || source === "desktop-quit" || source === "boot-sync",
      });

      if (isRecordValue(actionResult) && actionResult.status === "success") {
        const outcome = actionResult.value;
        const outcomeStatus = isRecordValue(outcome) ? outcome.status : undefined;
        const commitResult = isRecordValue(outcome) ? outcome.commit : undefined;
        localCommitCompleted =
          isRecordValue(commitResult) && commitResult.status === "committed";

        if (outcomeStatus === "synced" || outcomeStatus === "nothing-to-push") {
          syncCompleted = true;
        } else if (outcomeStatus === "commit-only") {
          new Notice("GitSync: Local commit completed, but pushing is disabled in Obsidian Git.", 4000);
        } else if (outcomeStatus === "skipped") {
          const reason = isRecordValue(outcome) ? outcome.reason : undefined;
          new Notice(
            reason === "push-skipped"
              ? "GitSync: Local commit may be saved, but remote push was skipped. Check Obsidian Git settings."
              : "GitSync: Commit was skipped. Review Obsidian Git's notice for details.",
            4000
          );
        } else {
          new Notice("GitSync: Obsidian Git did not confirm a completed sync.", 4000);
        }
      } else {
        new Notice(
          isRecordValue(actionResult) && actionResult.status === "cancelled"
            ? "GitSync: Synchronization was cancelled."
            : "GitSync: Obsidian Git reported a synchronization failure.",
          4000
        );
      }
    } catch (err: unknown) {
      console.error("[GitSync Companion] Sync failed:", err);
      new Notice(`GitSync error: ${errorMessage(err)}`, 4000);
    } finally {
      this.isSyncing = false;

      if (this.hasEditsDuringSync) {
        this.isDirty = true;
        this.isCommittedLocally = false;
        this.syncState = "dirty";
        this.updateFabUI();
      } else if (syncCompleted) {
        this.isDirty = false;
        this.isCommittedLocally = false;
        this.showSuccessFeedback();
      } else {
        // A confirmed local commit remains safe even if remote push was skipped.
        // On other failures, inspect the Git state without claiming remote success.
        let canPush = false;
        try {
          canPush = (await gitAdapter.canPush()) === true;
        } catch (error) {
          console.warn("[GitSync Companion] Could not verify pending remote commits after synchronization:", error);
        }

        if (localCommitCompleted || canPush) {
          this.isDirty = false;
          this.isCommittedLocally = true;
          this.syncState = "committed";
          this.updateFabUI();
        } else {
          this.syncState = this.isDirty ? "dirty" : this.isCommittedLocally ? "committed" : "idle";
          this.updateFabUI();
        }
      }
    }
  }

  // Idea I2: Boot Sync
  // Uses the same queued Obsidian Git commitAndSync action as the hold-sync FAB action.
  // Obsidian Git controls the operation order through its configured sync method and settings.
  async runBootSync() {
    if (!this.settings.bootSync) return;
    const gitAdapter = ObsidianGitAdapter.fromApp(this.app);
    if (!gitAdapter?.hasGitManager) return;

    try {
  
      // Pre-flight check: determine what work exists
      let hasUncommitted = false;
      let hasUnpushed = false;
      let preflightFailed = false;
      try {
        const status = await gitAdapter.status();
        hasUncommitted = hasUncommittedChanges(status);
      } catch (error) {
        preflightFailed = true;
        console.warn("[GitSync Companion] Boot Sync could not inspect uncommitted changes:", error);
      }
      try {
        hasUnpushed = (await gitAdapter.canPush()) === true;
      } catch (error) {
        preflightFailed = true;
        console.warn("[GitSync Companion] Boot Sync could not inspect pending remote commits:", error);
      }

      if (!hasUncommitted && !hasUnpushed && !preflightFailed) {
        return;
      }

      // Show notice based on what needs syncing
      if (preflightFailed) {
        new Notice("GitSync: Boot sync — preflight incomplete; attempting configured sync...", 3000);
      } else if (hasUncommitted && hasUnpushed) {
        new Notice("GitSync: Boot sync — securing edits & pushing pending commits...", 3000);
      } else if (hasUncommitted) {
        new Notice("GitSync: Boot sync — securing uncommitted edits...", 3000);
      } else {
        new Notice("GitSync: Boot sync — pushing pending commits...", 3000);
      }

      // Delegate to the same atomic commitAndSync used by FAB hold-sync.
      // The native action runs inside Obsidian Git's serial promise queue; its configured
      // sync method and settings determine the operation order.
      await this.triggerCommitAndSync("boot-sync");

    } catch (err: unknown) {
      console.error("[GitSync Companion] Boot sync error:", err);
      new Notice(`GitSync Boot error: ${errorMessage(err)}`, 4000);
    }
  }

  async onGitRefsChanged() {
    // If GitSync Companion is actively running a sync operation,
    // ignore intermediate events to avoid flipping FAB state mid-sync.
    if (this.isSyncing) return;

    const refsStartChangeCount = this.changeCount;
    const commitStartChangeCount =
      this.pendingLocalCommits > 0 ? this.pendingCommitStartChangeCount : null;
    if (commitStartChangeCount !== null && this.changeCount !== commitStartChangeCount) {
      return;
    }

    const gitAdapter = ObsidianGitAdapter.fromApp(this.app);
    if (!gitAdapter) return;

    try {
      // canPush() only describes local commits relative to the upstream ref.
      // It does not prove that the working tree or index is clean.
      const status = await gitAdapter.status();
      const hasUncommitted = hasUncommittedChanges(status);
      if (
        this.isSyncing ||
        this.changeCount !== refsStartChangeCount ||
        (commitStartChangeCount !== null && this.changeCount !== commitStartChangeCount)
      ) {
        return;
      }

      if (hasUncommitted) {
        this.isDirty = true;
        this.isCommittedLocally = false;
        this.syncState = "dirty";
        this.updateFabUI();
        return;
      }

      const canPush = (await gitAdapter.canPush()) === true;
      if (
        this.isSyncing ||
        this.changeCount !== refsStartChangeCount ||
        (commitStartChangeCount !== null && this.changeCount !== commitStartChangeCount)
      ) {
        return;
      }

      if (canPush) {
        // Local commits exist, unpushed -> maintain Blue "Committed" badge.
        this.isDirty = false;
        this.isCommittedLocally = true;
        this.syncState = "committed";
        this.updateFabUI();
        return;
      }

      // A clean working tree with no unpushed commits is synchronized.
      this.isDirty = false;
      this.isCommittedLocally = false;
      this.showSuccessFeedback();
    } catch (error) {
      console.warn("[GitSync Companion] Could not verify repository state after Git refs changed:", error);
    }
  }

  showSuccessFeedback() {
    if (!this.fabEl) return;

    this.clearSuccessResetTimer();
    this.syncState = "success";
    this.updateFabUI();

    const timer = window.setTimeout(() => {
      if (this.successResetTimer !== timer) return;
      this.successResetTimer = null;

      // A stale callback must never replace a newer state such as syncing or dirty.
      if (this.isSyncing || this.syncState !== "success") return;

      this.syncState = "idle";
      this.updateFabUI();
    }, 2000);
    this.successResetTimer = timer;
  }

  updateFabUI() {
    if (!this.fabEl) return;

    switch (this.syncState) {
      case "syncing":
        this.fabEl.className = "gitsync-fab gitsync-fab-syncing";
        this.fabEl.replaceChildren(createFabIcon("sync"));
        break;
      case "dirty":
        this.fabEl.className = "gitsync-fab gitsync-fab-dirty";
        this.fabEl.replaceChildren(createFabIcon("sync"));
        this.fabEl.createDiv({ cls: "gitsync-fab-badge-orange" });
        break;
      case "committed":
        this.fabEl.className = "gitsync-fab gitsync-fab-committed";
        this.fabEl.replaceChildren(createFabIcon("sync"));
        this.fabEl.createDiv({ cls: "gitsync-fab-badge-blue" });
        break;
      case "success":
        this.fabEl.className = "gitsync-fab gitsync-fab-success";
        this.fabEl.replaceChildren(createFabIcon("check"));
        break;
      case "idle":
      default:
        this.fabEl.className = "gitsync-fab gitsync-fab-idle";
        this.fabEl.replaceChildren(createFabIcon("sync"));
        break;
    }
  }

  // Idea I1: The Dual-Action FAB (Short Tap = Local Commit, Long Press = Full Sync, Drag = Reposition)
  initFab() {
    const shouldShow = Platform.isMobileApp
      ? this.settings.showFabOnMobile
      : this.settings.showFabOnDesktop;

    if (!shouldShow) {
      this.destroyFab();
      return;
    }

    if (this.fabEl) return;

    const fab = document.body.createDiv({ cls: "gitsync-fab gitsync-fab-idle" });
    fab.setAttribute("aria-label", "GitSync: Tap to commit locally, Hold to full sync");
    fab.replaceChildren(createFabIcon("sync"));

    const { bottom, right } = this.settings.fabPosition || { bottom: 85, right: 20 };
    fab.style.bottom = `${bottom}px`;
    fab.style.right = `${right}px`;

    let startX = 0;
    let startY = 0;
    let initialBottom = bottom;
    let initialRight = right;
    let isDragging = false;
    let holdTimer: number | null = null;
    let holdFired = false;
    const DRAG_THRESHOLD = 8;

    const clearHold = () => {
      if (holdTimer) {
        window.clearTimeout(holdTimer);
        holdTimer = null;
      }
      fab.classList.remove("gitsync-fab-holding");
    };

    // --- Touch Handlers (Mobile) ---
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const touch = e.touches[0];
      startX = touch.clientX;
      startY = touch.clientY;
      const rect = fab.getBoundingClientRect();
      initialBottom = window.innerHeight - rect.bottom;
      initialRight = window.innerWidth - rect.right;
      isDragging = false;
      holdFired = false;

      clearHold();
      fab.classList.add("gitsync-fab-holding");

      const duration = this.settings.holdDuration || 650;
      holdTimer = window.setTimeout(() => {
        if (!isDragging) {
          holdFired = true;
          clearHold();
          if (this.settings.hapticFeedback && navigator.vibrate) {
            try {
              navigator.vibrate([50, 50, 100]); // Dual buzz for full sync
            } catch {
              // Haptic feedback is optional; a vibration failure must not block synchronization.
            }
          }
          this.runDetachedTask("FAB hold sync", () => this.triggerCommitAndSync("fab-hold"), true);
        }
      }, duration);
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const touch = e.touches[0];
      const deltaX = startX - touch.clientX;
      const deltaY = startY - touch.clientY;

      if (!isDragging && (Math.abs(deltaX) > DRAG_THRESHOLD || Math.abs(deltaY) > DRAG_THRESHOLD)) {
        isDragging = true;
        clearHold();
      }

      if (isDragging) {
        e.preventDefault();
        let newBottom = initialBottom + deltaY;
        let newRight = initialRight + deltaX;

        const maxBottom = window.innerHeight - 60;
        const maxRight = window.innerWidth - 60;
        newBottom = Math.max(10, Math.min(maxBottom, newBottom));
        newRight = Math.max(10, Math.min(maxRight, newRight));

        fab.style.bottom = `${newBottom}px`;
        fab.style.right = `${newRight}px`;
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      const wasHolding = !isDragging && !holdFired;
      clearHold();

      if (isDragging) {
        const rect = fab.getBoundingClientRect();
        this.settings.fabPosition = {
          bottom: Math.round(window.innerHeight - rect.bottom),
          right: Math.round(window.innerWidth - rect.right),
        };
        this.runDetachedTask("Saving FAB position", () => this.saveSettings(), true);
      } else if (wasHolding) {
        // Short Tap: Local Commit Only
        if (this.settings.hapticFeedback && navigator.vibrate) {
          try {
            navigator.vibrate(40); // Single buzz for local commit
          } catch {
            // Haptic feedback is optional; a vibration failure must not block local commit.
          }
        }
        this.runDetachedTask("FAB local commit", () => this.triggerLocalCommit("fab-tap"), true);
      }
      isDragging = false;
      holdFired = false;
    };

    const onTouchCancel = () => {
      clearHold();
      isDragging = false;
      holdFired = false;
    };

    fab.addEventListener("touchstart", onTouchStart, { passive: false });
    fab.addEventListener("touchmove", onTouchMove, { passive: false });
    fab.addEventListener("touchend", onTouchEnd, { passive: false });
    fab.addEventListener("touchcancel", onTouchCancel, { passive: false });

    // --- Mouse Handlers (Desktop fallback) ---
    let mouseStartX = 0;
    let mouseStartY = 0;
    let mouseDragging = false;
    let mouseHoldFired = false;
    let mouseHoldTimer: number | null = null;

    const onMouseDown = (e: MouseEvent) => {
      if (Platform.isMobileApp || e.button !== 0) return;
      mouseStartX = e.clientX;
      mouseStartY = e.clientY;
      const rect = fab.getBoundingClientRect();
      initialBottom = window.innerHeight - rect.bottom;
      initialRight = window.innerWidth - rect.right;
      mouseDragging = false;
      mouseHoldFired = false;

      if (mouseHoldTimer) window.clearTimeout(mouseHoldTimer);
      fab.classList.add("gitsync-fab-holding");

      const duration = this.settings.holdDuration || 650;
      mouseHoldTimer = window.setTimeout(() => {
        if (!mouseDragging) {
          mouseHoldFired = true;
          fab.classList.remove("gitsync-fab-holding");
          this.runDetachedTask("FAB hold sync", () => this.triggerCommitAndSync("fab-hold"), true);
        }
      }, duration);

      const onMouseMove = (moveEvent: MouseEvent) => {
        const deltaX = mouseStartX - moveEvent.clientX;
        const deltaY = mouseStartY - moveEvent.clientY;
        if (!mouseDragging && (Math.abs(deltaX) > DRAG_THRESHOLD || Math.abs(deltaY) > DRAG_THRESHOLD)) {
          mouseDragging = true;
          if (mouseHoldTimer) window.clearTimeout(mouseHoldTimer);
          fab.classList.remove("gitsync-fab-holding");
        }
        if (mouseDragging) {
          let newBottom = initialBottom + deltaY;
          let newRight = initialRight + deltaX;
          const maxBottom = window.innerHeight - 60;
          const maxRight = window.innerWidth - 60;
          fab.style.bottom = `${Math.max(10, Math.min(maxBottom, newBottom))}px`;
          fab.style.right = `${Math.max(10, Math.min(maxRight, newRight))}px`;
        }
      };

      const onMouseUp = () => {
        window.removeEventListener("mousemove", onMouseMove);
        window.removeEventListener("mouseup", onMouseUp);
        if (mouseHoldTimer) window.clearTimeout(mouseHoldTimer);
        fab.classList.remove("gitsync-fab-holding");

        if (mouseDragging) {
          const rect = fab.getBoundingClientRect();
          this.settings.fabPosition = {
            bottom: Math.round(window.innerHeight - rect.bottom),
            right: Math.round(window.innerWidth - rect.right),
          };
          this.runDetachedTask("Saving FAB position", () => this.saveSettings(), true);
        } else if (!mouseHoldFired) {
          this.runDetachedTask("FAB local commit", () => this.triggerLocalCommit("fab-click"), true);
        }
        mouseDragging = false;
        mouseHoldFired = false;
      };

      window.addEventListener("mousemove", onMouseMove);
      window.addEventListener("mouseup", onMouseUp);
    };

    fab.addEventListener("mousedown", onMouseDown);

    document.body.appendChild(fab);
    this.fabEl = fab;
    this.updateFabUI();
  }

  destroyFab() {
    if (this.fabEl) {
      this.fabEl.remove();
      this.fabEl = null;
    }
  }

  toggleFab() {
    if (Platform.isMobileApp) {
      this.settings.showFabOnMobile = !this.settings.showFabOnMobile;
    } else {
      this.settings.showFabOnDesktop = !this.settings.showFabOnDesktop;
    }
    this.runDetachedTask("Saving FAB settings", () => this.saveSettings(), true);
    this.initFab();
    new Notice(`Floating Git Sync Button: ${this.fabEl ? "Enabled" : "Disabled"}`);
  }

  async loadSettings(): Promise<void> {
    const rawSettings: unknown = await this.loadData();
    const loaded = isRecordValue(rawSettings) ? { ...rawSettings } : {};

    // Backward compatibility migration from v1.1.0.
    if (loaded.exitAction === undefined) {
      if (loaded.autoSyncOnExit === false) {
        loaded.exitAction = "disabled";
      } else if (loaded.autoSyncOnExit === true) {
        loaded.exitAction = "commit";
      }
    }
    if (loaded.bootSync === undefined && loaded.bootAutoRecovery !== undefined) {
      loaded.bootSync = loaded.bootAutoRecovery;
    }

    const savedFabPosition = isRecordValue(loaded.fabPosition)
      ? loaded.fabPosition
      : null;

    this.settings = {
      showFabOnMobile:
        typeof loaded.showFabOnMobile === "boolean"
          ? loaded.showFabOnMobile
          : DEFAULT_SETTINGS.showFabOnMobile,
      showFabOnDesktop:
        typeof loaded.showFabOnDesktop === "boolean"
          ? loaded.showFabOnDesktop
          : DEFAULT_SETTINGS.showFabOnDesktop,
      holdDuration: isFiniteNumber(loaded.holdDuration)
        ? loaded.holdDuration
        : DEFAULT_SETTINGS.holdDuration,
      bootSync:
        typeof loaded.bootSync === "boolean"
          ? loaded.bootSync
          : DEFAULT_SETTINGS.bootSync,
      exitAction:
        loaded.exitAction === "commit" ||
        loaded.exitAction === "sync" ||
        loaded.exitAction === "disabled"
          ? loaded.exitAction
          : DEFAULT_SETTINGS.exitAction,
      hapticFeedback:
        typeof loaded.hapticFeedback === "boolean"
          ? loaded.hapticFeedback
          : DEFAULT_SETTINGS.hapticFeedback,
      fabPosition:
        savedFabPosition &&
        isFiniteNumber(savedFabPosition.bottom) &&
        isFiniteNumber(savedFabPosition.right)
          ? {
              bottom: savedFabPosition.bottom,
              right: savedFabPosition.right,
            }
          : { ...DEFAULT_SETTINGS.fabPosition },
    };
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  onunload() {

    if (this.handleVisibilityChange) {
      document.removeEventListener("visibilitychange", this.handleVisibilityChange);
    }

    if (this.handleResize) {
      window.removeEventListener("resize", this.handleResize);
    }

    this.clearSuccessResetTimer();

    if (this.bootSyncTimer !== null) {
      window.clearTimeout(this.bootSyncTimer);
      this.bootSyncTimer = null;
    }

    this.destroyFab();
  }
}
