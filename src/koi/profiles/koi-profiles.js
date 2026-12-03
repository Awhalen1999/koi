/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* Profiles in a browser window (KoiProfiles.sys.mjs has the design). */
/* global gProfiles, PrivateBrowsingUtils */

(() => {
  addEventListener(
    "DOMContentLoaded",
    () => {
      // Loading it bends Firefox's profiles to Koi, once per process.
      ChromeUtils.importESModule(
        "chrome://browser/content/koi-profiles/KoiProfiles.sys.mjs"
      );

      // A private window's tabs never move to another profile: the move
      // would carry private pages into one that keeps history. The tab
      // menu's profile items come only from populateMoveTabMenu
      // (main-popupset.js), and its separator starts hidden.
      if (PrivateBrowsingUtils.isWindowPrivate(window)) {
        gProfiles.populateMoveTabMenu = async () => {};
      }
    },
    { once: true }
  );
})();
