import { App, PluginSettingTab, Setting } from "obsidian";
import type GitSyncCompanionPlugin from "./main";
import type { ExitAction } from "./types";

export class GitSyncCompanionSettingTab extends PluginSettingTab {
  plugin: GitSyncCompanionPlugin;

  constructor(app: App, plugin: GitSyncCompanionPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl("p", {
      text: "Companion for Obsidian Git. Tap to commit locally or hold to run its commit-and-sync action. Background and quit commits are best-effort; Android may terminate the app before they finish.",
      cls: "setting-item-description",
    });

    new Setting(containerEl)
      .setName("Show floating action button on mobile")
      .setDesc("Displays a draggable sync button on screen. Tap to commit locally, Hold to full sync.")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.showFabOnMobile).onChange((val) => {
          this.plugin.settings.showFabOnMobile = val;
          this.plugin.runDetachedTask("Saving mobile FAB setting", async () => {
            await this.plugin.saveSettings();
            this.plugin.initFab();
          }, true);
        })
      );

    new Setting(containerEl)
      .setName("Show floating action button on desktop")
      .setDesc("Enable the floating sync button on desktop environments.")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.showFabOnDesktop).onChange((val) => {
          this.plugin.settings.showFabOnDesktop = val;
          this.plugin.runDetachedTask("Saving desktop FAB setting", async () => {
            await this.plugin.saveSettings();
            this.plugin.initFab();
          }, true);
        })
      );

    new Setting(containerEl)
      .setName("Hold duration for full sync (ms)")
      .setDesc("How long to hold the button to run Obsidian Git's commit-and-sync action. The exact operation order follows its sync settings. A quick tap (< hold duration) commits locally.")
      .addSlider((slider) =>
        slider
          .setLimits(400, 1200, 50)
          .setValue(this.plugin.settings.holdDuration || 650)
          .setDynamicTooltip()
          .onChange((val) => {
            this.plugin.settings.holdDuration = val;
            this.plugin.runDetachedTask("Saving hold duration", () => this.plugin.saveSettings(), true);
          })
      );

    new Setting(containerEl)
      .setName("Boot-time Git sync")
      .setDesc("Attempts Obsidian Git's commit-and-sync action about 2 seconds after startup when changes need syncing. Requires 'Auto pull on boot' to be OFF in Obsidian Git.")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.bootSync).onChange((val) => {
          this.plugin.settings.bootSync = val;
          this.plugin.runDetachedTask("Saving Boot Sync setting", () => this.plugin.saveSettings(), true);
        })
      );

    new Setting(containerEl)
      .setName("Action on app exit / background")
      .setDesc("Choose what happens when Obsidian is minimized, switched, or closed. The plugin attempts to save the active Markdown view and run the selected action, but Android may terminate the process before either operation completes. Boot Sync may retry persisted changes on the next launch.")
      .addDropdown((dropdown) =>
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

    new Setting(containerEl)
      .setName("Haptic feedback")
      .setDesc("Vibrate briefly on tap (single buzz) and hold (dual buzz).")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.hapticFeedback).onChange((val) => {
          this.plugin.settings.hapticFeedback = val;
          this.plugin.runDetachedTask("Saving haptic feedback setting", () => this.plugin.saveSettings(), true);
        })
      );
  }
}
