/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* Koi's profile page (koi-edit-profile.html) needs two things Firefox's
 * messages (ProfilesParent.sys.mjs) don't carry: the picture of each of the
 * user's Chrome profiles, and the profile's colour. The page runs in the
 * privileged about process, which can reach neither Chrome's folder nor
 * KoiProfiles, so this actor hands it functions that ask the parent.
 * Registered by KoiProfiles.sys.mjs for about:editprofile and
 * about:newprofile. */

// Parent-only, loaded on first use: KoiProfiles's setup must not run in the
// page's process.
const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  ChromeMigrationUtils:
    "moz-src:///browser/components/migration/ChromeMigrationUtils.sys.mjs",
  KoiProfiles: "chrome://browser/content/koi-profiles/KoiProfiles.sys.mjs",
});

// Local State names the file of a signed-in profile's Google picture; older
// Chrome versions leave the name out and use this one.
const GOOGLE_PICTURE = "Google Profile Picture.png";

/**
 * Chrome's profiles that have a picture, in Chrome's order. Only a profile
 * signed in to a Google account has one; without Chrome there are none.
 *
 * @returns {Promise<Array<{name: string, bytes: Uint8Array}>>}
 */
async function chromePictures() {
  const pictures = [];
  try {
    const dir = await lazy.ChromeMigrationUtils.getDataPath("Chrome");
    const { profile } = await lazy.ChromeMigrationUtils.getLocalState(
      "Chrome",
      dir
    );
    const profiles = profile?.info_cache ?? {};
    for (const id of profile?.profiles_order ?? Object.keys(profiles)) {
      const info = profiles[id];
      const path = PathUtils.join(
        dir,
        id,
        info?.gaia_picture_file_name || GOOGLE_PICTURE
      );
      if (info && (await IOUtils.exists(path))) {
        pictures.push({ name: info.name, bytes: await IOUtils.read(path) });
      }
    }
  } catch {
    // No Chrome, or a Local State Koi cannot read: no pictures.
  }
  return pictures;
}

// What the page can call, by name; each runs in the parent.
const FUNCTIONS = {
  KoiChromePictures: chromePictures,
  KoiProfileColors: () => lazy.KoiProfiles.colors(),
  KoiSetProfileColor: name => lazy.KoiProfiles.setColor(name),
};

/** Runs the page's functions in the parent process. */
export class KoiProfilesPageParent extends JSWindowActorParent {
  receiveMessage({ name, data }) {
    return FUNCTIONS[name](data);
  }
}

/** Gives the page its functions, each a query to the parent. */
export class KoiProfilesPageChild extends JSWindowActorChild {
  // DOMDocElementInserted, before the page's scripts run.
  handleEvent() {
    const win = this.contentWindow;
    for (const name of Object.keys(FUNCTIONS)) {
      Cu.exportFunction(
        data =>
          new win.Promise((resolve, reject) =>
            this.sendQuery(name, data).then(
              value => resolve(Cu.cloneInto(value, win)),
              () => reject(new win.Error(`${name} failed`))
            )
          ),
        win,
        { defineAs: name }
      );
    }
  }
}
