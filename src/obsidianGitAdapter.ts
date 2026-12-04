type UnknownRecord = Record<string, unknown>;

interface QueueLike {
  addTask(task: () => Promise<unknown>, onFinished?: (result: unknown) => void): void;
}

interface CommitOptions {
  fromAuto: boolean;
  mode: "all";
}

interface CommitAndSyncOptions {
  fromAutoBackup: boolean;
}

interface GitActionsLike {
  commit(options: CommitOptions): Promise<unknown>;
  commitAndSync(options: CommitAndSyncOptions): Promise<unknown>;
}

interface GitManagerLike {
  canPush?: () => Promise<unknown>;
  status?: () => Promise<unknown>;
}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasMethod<T extends string>(
  value: UnknownRecord | null,
  method: T
): boolean {
  return value !== null && typeof value[method] === "function";
}

export class ObsidianGitAdapter {
  private readonly queue: QueueLike | null;
  private readonly actions: UnknownRecord | null;
  private readonly manager: UnknownRecord | null;

  private constructor(plugin: UnknownRecord) {
    const queue = plugin.promiseQueue;
    this.queue =
      isRecord(queue) && typeof queue.addTask === "function"
        ? (queue as unknown as QueueLike)
        : null;

    const actions = plugin.gitActions;
    this.actions = isRecord(actions) ? actions : null;

    const manager = plugin.gitManager;
    this.manager = isRecord(manager) ? manager : null;
  }

  static fromApp(app: unknown): ObsidianGitAdapter | null {
    if (!isRecord(app)) return null;

    const plugins = app.plugins;
    if (!isRecord(plugins) || typeof plugins.getPlugin !== "function") {
      return null;
    }

    const getPlugin = plugins.getPlugin as (id: string) => unknown;
    const plugin = getPlugin.call(plugins, "obsidian-git");
    return isRecord(plugin) ? new ObsidianGitAdapter(plugin) : null;
  }

  get hasGitManager(): boolean {
    return this.manager !== null;
  }

  get supportsCommit(): boolean {
    return this.queue !== null && hasMethod(this.actions, "commit");
  }

  get supportsCommitAndSync(): boolean {
    return this.queue !== null && hasMethod(this.actions, "commitAndSync");
  }

  async commit(options: CommitOptions): Promise<unknown> {
    if (!this.supportsCommit || !this.queue || !this.actions) {
      throw new Error("Obsidian Git commit interface is unavailable.");
    }

    const actions = this.actions as unknown as GitActionsLike;
    return this.enqueue(() => Promise.resolve(actions.commit(options)));
  }

  async commitAndSync(options: CommitAndSyncOptions): Promise<unknown> {
    if (!this.supportsCommitAndSync || !this.queue || !this.actions) {
      throw new Error("Obsidian Git commit-and-sync interface is unavailable.");
    }

    const actions = this.actions as unknown as GitActionsLike;
    return this.enqueue(() => Promise.resolve(actions.commitAndSync(options)));
  }

  async canPush(): Promise<boolean | undefined> {
    if (!hasMethod(this.manager, "canPush") || !this.manager) {
      return undefined;
    }

    const manager = this.manager as unknown as GitManagerLike;
    const result = await manager.canPush?.();
    return typeof result === "boolean" ? result : undefined;
  }

  async status(): Promise<unknown> {
    if (!hasMethod(this.manager, "status") || !this.manager) {
      throw new Error("Obsidian Git status interface is unavailable.");
    }

    const manager = this.manager as unknown as GitManagerLike;
    return manager.status?.();
  }

  private enqueue(task: () => Promise<unknown>): Promise<unknown> {
    const queue = this.queue;
    if (!queue) {
      return Promise.reject(new Error("Obsidian Git promise queue is unavailable."));
    }

    return new Promise((resolve, reject) => {
      try {
        queue.addTask(task, (result) => resolve(result));
      } catch (error: unknown) {
        reject(error instanceof Error ? error : new Error(errorMessage(error)));
      }
    });
  }
}

export function hasUncommittedChanges(status: unknown): boolean {
  // Obsidian Git 2.43.0 exposes untracked files in "changed"; staged
  // tracked files are reported separately in "staged". There is no
  // "not_added" array in the GitManager.status() result.
  if (
    !isRecord(status) ||
    !Array.isArray(status.changed) ||
    !Array.isArray(status.staged)
  ) {
    throw new Error("Obsidian Git returned an unexpected repository status shape.");
  }

  return status.changed.length > 0 || status.staged.length > 0;
}

export function isRecordValue(value: unknown): value is UnknownRecord {
  return isRecord(value);
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
