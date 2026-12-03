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
 *     start does not change.
 *   - Koi's profile page gets the user's Chrome pictures through an actor
 *     (KoiProfilesPage.sys.mjs).
 *   - A profile's picture is the file Firefox keeps for a custom one, read
 *     by URL (a blob URL per read would leak), or Firefox's glyph, which
 *     takes its colours from the page (context-fill, context-stroke). */

import { SelectableProfileService } from "resource:///modules/profiles/SelectableProfileService.sys.mjs";

const setShowSelector = SelectableProfileService.setShowProfileSelectorWindow;
SelectableProfileService.setShowProfileSelectorWindow = function (show) {
  return show ? Promise.resolve() : setShowSelector.call(this, show);
};

const PAGE = "chrome://browser/content/koi-profiles/KoiProfilesPage.sys.mjs";
ChromeUtils.registerWindowActor("KoiProfilesPage", {
  parent: { esModuleURI: PAGE },
  child: { esModuleURI: PAGE, events: { DOMDocElementInserted: {} } },
  matches: ["about:editprofile", "about:newprofile"],
  remoteTypes: ["privilegedabout"],
});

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
   *   picture: string}>>}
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
    }));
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
