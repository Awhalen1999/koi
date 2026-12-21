/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* The update card, the app-wide half: whether there is one, and what it says
 * (koi-newtab.js draws it on the empty tab).
 *
 * There is one while Firefox's own restart notice is up (UpdateListener.sys.mjs,
 * the row in ☰), for the version that is ready, and after the restart, for the
 * one now running. koi.update.seen is the newest version whose card was closed
 * or opened; only a newer one brings the card back.
 *
 * The title and picture come from the changelog koi.surf reads, on the host
 * updates come from: before the restart, the running Koi cannot know what the
 * next one brings. It is asked only when there is a card to show.
 *
 * Windows listen on "koi-update-seen", and on Firefox's
 * "appMenu-notifications" for its notice coming and going. */

import { AppConstants } from "resource://gre/modules/AppConstants.sys.mjs";

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  AppMenuNotifications: "resource://gre/modules/AppMenuNotifications.sys.mjs",
  UpdateListener: "resource://gre/modules/UpdateListener.sys.mjs",
});

const SEEN_PREF = "koi.update.seen";
const CHANGELOG = "https://update.koi.surf/changelog.json";

// Builds without the updater have no manager.
const manager = () =>
  AppConstants.MOZ_UPDATER
    ? Cc["@mozilla.org/updates/update-manager;1"].getService(
        Ci.nsIUpdateManager
      )
    : null;

const releases = new Map();

/* A release's title, its notes' first line without the full stop, and its
 * picture's address. Null, and asked again next time, when the changelog
 * cannot be read or does not have it yet. */
async function release(version) {
  if (!releases.has(version)) {
    try {
      const response = await fetch(CHANGELOG, {
        cache: "no-cache",
        credentials: "omit",
      });
      const entry = (await response.json()).find(e => e.version == version);
      releases.set(version, {
        title: entry.notes.split("\n")[0].trim().replace(/\.$/, ""),
        picture: entry.picture && new URL(entry.picture, CHANGELOG).href,
      });
    } catch {
      return null;
    }
  }
  return releases.get(version);
}

export const KoiUpdate = {
  /* The card to show: { version, ready, title, picture }, or null. `ready` is
   * before the restart; there is no title or picture without the changelog. */
  async card() {
    const running = Services.appinfo.version;
    // A new profile has nothing to catch up on, unless this is an update to
    // the first Koi with the card.
    if (!Services.prefs.prefHasUserValue(SEEN_PREF)) {
      const updated = await manager()?.updateInstalledAtStartup();
      Services.prefs.setStringPref(SEEN_PREF, updated ? "" : running);
    }
    const waiting = lazy.AppMenuNotifications.notifications.some(
      n => n.id == "update-restart"
    );
    const update = waiting ? await manager()?.getReadyUpdate() : null;
    const version = update?.displayVersion ?? running;
    const seen = Services.prefs.getStringPref(SEEN_PREF);
    if (Services.vc.compare(version, seen) <= 0) {
      return null;
    }
    return { version, ready: !!update, ...(await release(version)) };
  },

  markSeen(version) {
    Services.prefs.setStringPref(SEEN_PREF, version);
    Services.obs.notifyObservers(null, "koi-update-seen");
  },

  restart() {
    lazy.UpdateListener.requestRestart();
  },
};
