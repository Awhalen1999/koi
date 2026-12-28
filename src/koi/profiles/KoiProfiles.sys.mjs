/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* Profiles, the app-wide half (koi-profiles.js is each window's): a
 * profile's colour, which is its icon's and nothing else's, and making a new
 * profile, from the switcher, the menu bar or Settings. The colour is kept in
 * the profile's theme fields, which Firefox paints the Dock badge and its
 * pages' pictures from. */

import { SelectableProfileService } from "resource:///modules/profiles/SelectableProfileService.sys.mjs";

// The folder colours but purple, a private window's.
const COLORS = [
  "gray",
  "blue",
  "cyan",
  "orange",
  "yellow",
  "pink",
  "green",
  "red",
];

export const KoiProfiles = {
  COLORS,

  // Written into a new profile's prefs, so its first window opens the editor.
  NEW_PREF: "koi.profiles.new",

  // The first profile's name.
  MAIN: "Main",

  colorOf(profile) {
    return (
      COLORS.find(color => profile.theme.themeId == `koi-${color}`) ?? "gray"
    );
  },

  /**
   * @param {SelectableProfile} profile
   * @param {string} color One of COLORS.
   * @param {Window} window Any with koi-theme.css, to read the colour from.
   */
  setColor(profile, color, window) {
    const style = window.getComputedStyle(window.document.documentElement);
    return profile.setThemeAsync({
      themeId: `koi-${color}`,
      themeBg: style.getPropertyValue(`--koi-folder-${color}`),
      themeFg: style.getPropertyValue("--koi-ground"),
    });
  },

  /**
   * Makes a profile and opens its Koi. It takes a colour at random, so two
   * icons are told apart. The first one, which Firefox makes from this
   * profile, gets Koi's gray and is Main, as the setup calls it. Nothing asks
   * at launch: Firefox turns its profile chooser on with the first new
   * profile, and without it the last profile used opens.
   *
   * @param {Window} window As for setColor.
   */
  async create(window) {
    const service = SelectableProfileService;
    const profile = await service.createNewProfile(false, null, "koi");
    await service.setShowProfileSelectorWindow(false);
    if (!service.currentProfile.theme.themeId.startsWith("koi-")) {
      await service.currentProfile.setNameAsync(this.MAIN);
      await this.setColor(service.currentProfile, "gray", window);
    }
    await this.setColor(
      profile,
      COLORS[1 + Math.floor(Math.random() * (COLORS.length - 1))],
      window
    );
    await IOUtils.writeUTF8(
      PathUtils.join(profile.path, "prefs.js"),
      `user_pref("${this.NEW_PREF}", true);\n`,
      { mode: "append" }
    );
    service.launchInstance(profile);
  },
};
