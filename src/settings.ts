import { App, PluginSettingTab } from "obsidian";
import type { SettingDefinitionItem } from "obsidian";
import type GitSyncCompanionPlugin from "./main";
import type { ExitAction } from "./types";

export class GitSyncCompanionSettingTab extends PluginSettingTab {
  plugin: GitSyncCompanionPlugin;

  constructor(app: App, plugin: GitSyncCompanionPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    return [
      {
        name: "Show floating action button on mobile",
        desc: "Displays a draggable sync button on screen. Tap to commit locally, Hold to full sync.",
        render: (setting) => {
          setting.addToggle((toggle) =>
            toggle.setValue(this.plugin.settings.showFabOnMobile).onChange((val) => {
              this.plugin.settings.showFabOnMobile = val;
              this.plugin.runDetachedTask("Saving mobile FAB setting", async () => {
                await this.plugin.saveSettings();
                this.plugin.initFab();
              }, true);
            })
          );
        },
      },
      {
        name: "Show floating action button on desktop",
        desc: "Enable the floating sync button on desktop environments.",
        render: (setting) => {
          setting.addToggle((toggle) =>
            toggle.setValue(this.plugin.settings.showFabOnDesktop).onChange((val) => {
              this.plugin.settings.showFabOnDesktop = val;
              this.plugin.runDetachedTask("Saving desktop FAB setting", async () => {
                await this.plugin.saveSettings();
                this.plugin.initFab();
              }, true);
            })
          );
        },
      },
      {
        name: "Hold duration for full sync (ms)",
        desc: "How long to hold the button to run Obsidian Git's commit-and-sync action. The exact operation order follows its sync settings. A quick tap (< hold duration) commits locally.",
        render: (setting) => {
          setting.addSlider((slider) =>
            slider
              .setLimits(400, 1200, 50)
              .setValue(this.plugin.settings.holdDuration || 650)
              .onChange((val) => {
                this.plugin.settings.holdDuration = val;
                this.plugin.runDetachedTask("Saving hold duration", () => this.plugin.saveSettings(), true);
              })
          );
        },
      },
      {
        name: "Boot-time Git sync",
        desc: "Attempts Obsidian Git's commit-and-sync action about 2 seconds after startup when changes need syncing. Requires 'Auto pull on boot' to be OFF in Obsidian Git.",
        render: (setting) => {
          setting.addToggle((toggle) =>
            toggle.setValue(this.plugin.settings.bootSync).onChange((val) => {
              this.plugin.settings.bootSync = val;
              this.plugin.runDetachedTask("Saving Boot Sync setting", () => this.plugin.saveSettings(), true);
            })
          );
        },
      },
      {
        name: "Action on app exit / background",
        desc: "Choose what happens when Obsidian is minimized, switched, or closed. The plugin attempts to save the active Markdown view and run the selected action, but Android may terminate the process before either operation completes. Boot Sync may retry persisted changes on the next launch.",
        render: (setting) => {
          setting.addDropdown((dropdown) =>
            dropdown
              .addOption("commit", "Local Commit Only (Recommended - best-effort local commit)")
              .addOption("sync", "Full Remote Sync (Commit & Push)")
              .addOption("disabled", "Disabled")
              .setValue(this.plugin.settings.exitAction || "commit")
              .onChange((val) => {
                this.plugin.settings.exitAction = val as ExitAction;
                this.plugin.runDetachedTask("Saving exit action setting", () => this.plugin.saveSettings(), true);
              })
          );
        },
      },
      {
        name: "Haptic feedback",
        desc: "Vibrate briefly on tap (single buzz) and hold (dual buzz).",
        render: (setting) => {
          setting.addToggle((toggle) =>
            toggle.setValue(this.plugin.settings.hapticFeedback).onChange((val) => {
              this.plugin.settings.hapticFeedback = val;
              this.plugin.runDetachedTask("Saving haptic feedback setting", () => this.plugin.saveSettings(), true);
            })
          );
        },
      },
    ];
  }
}
