/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* Profiles, Chrome's way: each profile is its own copy of Koi, with its own
 * Dock tile. Firefox's selectable profiles do the work:
 * SelectableProfileService (SPS) launches the instances, keeps the shared
 * database and badges the Dock, and the menu bar's Profiles menu is
 * Firefox's. This module bends SPS to Koi once per process by wrapping its
 * exported instance, not by patching it:
 *
 *   - The startup chooser stays off. Firefox turns it on when the second
 *     profile is created (bug 1933911); in Koi, a single-profile user's
 *     start does not change. */

import { SelectableProfileService } from "resource:///modules/profiles/SelectableProfileService.sys.mjs";

const setShowSelector = SelectableProfileService.setShowProfileSelectorWindow;
SelectableProfileService.setShowProfileSelectorWindow = function (show) {
  return show ? Promise.resolve() : setShowSelector.call(this, show);
};
