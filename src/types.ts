export interface FabPosition {
  bottom: number;
  right: number;
}

export type SyncState = "idle" | "dirty" | "committed" | "syncing" | "success";

export type ExitAction = "commit" | "sync" | "disabled";

export interface GitSyncCompanionSettings {
  showFabOnMobile: boolean;
  showFabOnDesktop: boolean;
  holdDuration: number;
  bootSync: boolean;
  exitAction: ExitAction;
  hapticFeedback: boolean;
  fabPosition: FabPosition;
}

export const DEFAULT_SETTINGS: GitSyncCompanionSettings = {
  showFabOnMobile: true,
  showFabOnDesktop: false,
  holdDuration: 650,
  bootSync: true,
  exitAction: "commit",
  hapticFeedback: true,
  fabPosition: { bottom: 85, right: 20 },
};
