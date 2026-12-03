/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* Profiles, Chrome's way: each profile is its own copy of Koi, with its own
 * Dock tile. Firefox's selectable profiles do the work:
 * SelectableProfileService (SPS) launches the instances, keeps the shared
 * database and badges the Dock, and the menu bar's Profiles menu is
 * Firefox's. This module bends SPS to Koi once per process by wrapping its
 * exported instance, not by patching it, and reads the group for Koi's
 * pill, switcher and pages:
 *
 *   - The startup chooser stays off. Firefox turns it on when the second
 *     profile is created (bug 1933911); in Koi, a single-profile user's
 *     start does not change, and only Koi's own switch may turn it on.
 *   - Koi's profile page gets the user's Chrome pictures through an actor
 *     (KoiProfilesPage.sys.mjs).
 *   - A profile's picture is the file Firefox keeps for a custom one, read
 *     by URL (a blob URL per read would leak), or Firefox's glyph, which
 *     takes its colours from the page (context-fill, context-stroke).
 *   - A profile's colour is one of Koi's folder colours, kept in its theme
 *     fields (themeId koi-<name>) so Firefox's own surfaces, the Dock badge
 *     and the menu bar's glyphs, draw it too. Firefox would write the active
 *     Firefox theme over it on every theme or appearance change; Koi shows
 *     no Firefox themes, so that write is turned off. */

import { SelectableProfileService } from "resource:///modules/profiles/SelectableProfileService.sys.mjs";

// Koi's folder colours (--koi-folder-<name>, koi-theme.css) in the page's
// order. Not gray or purple: their tint would pass for a private window's.
const COLORS = ["blue", "cyan", "orange", "yellow", "pink", "green", "red"];
const THEME_PREFIX = "koi-";
// "None": Firefox's default theme, as a new profile has it.
const DEFAULT_THEME_ID = "default-theme@mozilla.org";

// Firefox's own setter: Koi's chooser switch is the one caller allowed to
// turn the chooser on.
const setShowSelector = SelectableProfileService.setShowProfileSelectorWindow;
SelectableProfileService.setShowProfileSelectorWindow = function (show) {
  return show ? Promise.resolve() : setShowSelector.call(this, show);
};
// Its observers call it through the instance, so this reaches them.
SelectableProfileService.updateProfileThemeColors = () => {};

const PAGE = "chrome://browser/content/koi-profiles/KoiProfilesPage.sys.mjs";
ChromeUtils.registerWindowActor("KoiProfilesPage", {
  parent: { esModuleURI: PAGE },
  child: { esModuleURI: PAGE, events: { DOMDocElementInserted: {} } },
  matches: ["about:editprofile", "about:newprofile"],
  remoteTypes: ["privilegedabout"],
});

function colorOf(profile) {
  const { themeId } = profile.theme;
  return COLORS.find(name => themeId == THEME_PREFIX + name) ?? null;
}

function picture(profile) {
  const path = profile.getAvatarPath(48);
  return profile.hasCustomAvatar ? PathUtils.toFileURI(path) : path;
}

export const KoiProfiles = {
  /**
   * The group's profiles, in its order, as Koi draws them. Empty while
   * profiles are off or before the first new one.
   *
   * @returns {Promise<Array<{id: number, name: string, current: boolean,
   *   picture: string, color: string|null}>>}
   */
  async profiles() {
    // Idempotent, as Firefox's own callers rely on (CustomIconManager). It
    // stays uninitialized while profiles are off and until the first one is
    // created.
    await SelectableProfileService.init();
    if (!SelectableProfileService.initialized) {
      return [];
    }
    const current = SelectableProfileService.currentProfile;
    return (await SelectableProfileService.getAllProfiles()).map(profile => ({
      id: profile.id,
      name: profile.name,
      current: profile.id == current?.id,
      picture: picture(profile),
      color: colorOf(profile),
    }));
  },

  /**
   * The page's Color row: the choices, this profile's, and the ones other
   * profiles have.
   *
   * @returns {Promise<{names: string[], current: string|null,
   *   taken: string[]}>}
   */
  async colors() {
    await SelectableProfileService.init();
    const current = SelectableProfileService.currentProfile;
    const others = (await SelectableProfileService.getAllProfiles()).filter(
      profile => profile.id != current.id
    );
    return {
      names: COLORS,
      current: colorOf(current),
      taken: others.map(colorOf).filter(Boolean),
    };
  },

  /**
   * Gives this instance's profile a colour, or None.
   *
   * @param {string|null} name one of COLORS
   */
  async setColor(name) {
    if (name && !COLORS.includes(name)) {
      throw new Error(`Not a profile colour: ${name}`);
    }
    let theme;
    if (name) {
      // The values live in koi-theme.css, which every browser window has.
      const win = Services.wm.getMostRecentBrowserWindow();
      const style = win.getComputedStyle(win.document.documentElement);
      theme = {
        themeId: THEME_PREFIX + name,
        themeBg: style.getPropertyValue(`--koi-folder-${name}`).trim(),
        // Koi's dark ink keeps a glyph legible on the pastel.
        themeFg: style.getPropertyValue("--koi-solid").trim(),
      };
    } else {
      theme = {
        themeId: DEFAULT_THEME_ID,
        ...SelectableProfileService.getColorsForDefaultTheme(),
      };
    }
    await SelectableProfileService.currentProfile.setThemeAsync(theme);
  },

  /**
   * Turns the startup chooser on or off: the Choose a Profile window's
   * switch (koi-choose-profile.mjs).
   *
   * @param {boolean} show
   */
  setChooserAtStartup(show) {
    return setShowSelector.call(SelectableProfileService, show);
  },

  /**
   * Brings a running profile's window forward, or starts it.
   *
   * @param {number} id
   */
  async launch(id) {
    SelectableProfileService.launchInstance(
      await SelectableProfileService.getProfile(id)
    );
  },
};
