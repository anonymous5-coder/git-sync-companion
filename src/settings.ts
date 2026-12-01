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

    containerEl.createEl("h2", { text: "GitSync Companion Settings" });
    containerEl.createEl("p", {
      text: "Handy mobile companion for Obsidian Git. Tap the button to save locally, hold to trigger a full remote sync. Protects edits on exit before Android may kill the app.",
      cls: "setting-item-description",
    });

    new Setting(containerEl)
      .setName("Show floating action button on mobile")
      .setDesc("Displays a draggable sync button on screen. Tap to commit locally, Hold to full sync.")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.showFabOnMobile).onChange(async (val) => {
          this.plugin.settings.showFabOnMobile = val;
          await this.plugin.saveSettings();
          this.plugin.initFab();
        })
      );

    new Setting(containerEl)
      .setName("Show floating action button on desktop")
      .setDesc("Enable the floating sync button on desktop environments.")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.showFabOnDesktop).onChange(async (val) => {
          this.plugin.settings.showFabOnDesktop = val;
          await this.plugin.saveSettings();
          this.plugin.initFab();
        })
      );

    new Setting(containerEl)
      .setName("Hold duration for full sync (ms)")
      .setDesc("How long to hold the button to trigger a full remote sync (Commit 1st -> Pull 2nd -> Push 3rd). A quick tap (< hold duration) saves locally.")
      .addSlider((slider) =>
        slider
          .setLimits(400, 1200, 50)
          .setValue(this.plugin.settings.holdDuration || 650)
          .setDynamicTooltip()
          .onChange(async (val) => {
            this.plugin.settings.holdDuration = val;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Boot-time Gold-Standard sync")
      .setDesc("Automatically runs the unified sequence (Commit 1st -> Pull 2nd -> Push 3rd) on app startup. (Requires setting 'Auto pull on boot' to OFF in Obsidian Git).")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.bootSync).onChange(async (val) => {
          this.plugin.settings.bootSync = val;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName("Action on app exit / background")
      .setDesc("Choose what happens when Obsidian is minimized, switched, or closed. 'Local Commit Only' runs a local commit first; it completes on app switch/background but may be cut short by a swipe-out. The flush saves your text first and the boot sync commits leftovers on next launch.")
      .addDropdown((dropdown) =>
        dropdown
          .addOption("commit", "Local Commit Only (Recommended - best-effort local commit)")
          .addOption("sync", "Full Remote Sync (Commit & Push)")
          .addOption("disabled", "Disabled")
          .setValue(this.plugin.settings.exitAction || "commit")
          .onChange(async (val) => {
            this.plugin.settings.exitAction = val as ExitAction;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Haptic feedback")
      .setDesc("Vibrate briefly on tap (single buzz) and hold (dual buzz).")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.hapticFeedback).onChange(async (val) => {
          this.plugin.settings.hapticFeedback = val;
          await this.plugin.saveSettings();
        })
      );
  }
}
