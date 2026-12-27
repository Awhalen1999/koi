/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* First launch, the app-wide half (koi-onboarding.js draws the pages): which
 * window has the setup, the extensions it recommends, and the default
 * browser. What comes over from other browsers is KoiImport.sys.mjs. */

import { ExtensionPermissions } from "resource://gre/modules/ExtensionPermissions.sys.mjs";
import { KoiProfiles } from "chrome://browser/content/koi-profiles/KoiProfiles.sys.mjs";
import { PrivateBrowsingUtils } from "resource://gre/modules/PrivateBrowsingUtils.sys.mjs";
import { ShellService } from "moz-src:///browser/components/shell/ShellService.sys.mjs";

const lazy = {};

ChromeUtils.defineESModuleGetters(lazy, {
  AddonManager: "resource://gre/modules/AddonManager.sys.mjs",
});

// False while a profile's setup is unfinished, so quitting half way comes
// back to it, and true from then on. koi-onboarding.js reads it first.
const DONE = "koi.onboarding.done";

// The add-ons site's name for each, and its id.
const EXTENSIONS = {
  "ublock-origin": "uBlock0@raymondhill.net",
  "privacy-badger17": "jid1-MnnxcxisBPnSXQ@jetpack",
};

let claimed = false;

export const KoiOnboarding = {
  /**
   * Whether this window has the setup: the first ordinary window of a new
   * profile. One made from Koi opens on its editor instead (koi-profiles.js),
   * and one from before there was a setup never sees it.
   *
   * @param {Window} window A browser window, as its scripts first run.
   */
  claim(window) {
    const { appinfo, prefs } = Services;
    if (!prefs.prefHasUserValue(DONE)) {
      prefs.setBoolPref(
        DONE,
        !!appinfo.lastAppVersion || prefs.prefHasUserValue(KoiProfiles.NEW_PREF)
      );
    }
    if (
      claimed ||
      prefs.getBoolPref(DONE) ||
      !window.toolbar.visible ||
      PrivateBrowsingUtils.isWindowPrivate(window)
    ) {
      return false;
    }
    claimed = true;
    return true;
  },

  finish() {
    Services.prefs.setBoolPref(DONE, true);
  },

  /**
   * Adds one of EXTENSIONS, in private windows too, unless it is already here.
   *
   * @param {string} name
   */
  async addExtension(name) {
    const id = EXTENSIONS[name];
    if (await lazy.AddonManager.getAddonByID(id)) {
      return;
    }
    await ExtensionPermissions.add(id, {
      permissions: ["internal:privateBrowsingAllowed"],
      origins: [],
    });
    const install = await lazy.AddonManager.getInstallForURL(
      `https://addons.mozilla.org/firefox/downloads/latest/${name}/latest.xpi`
    );
    await install.install();
  },

  get isDefault() {
    return ShellService.isDefaultBrowser(false);
  },

  /** macOS asks the user itself, and tells Koi nothing: see isDefault. */
  makeDefault() {
    return ShellService.setDefaultBrowser(false);
  },
};
