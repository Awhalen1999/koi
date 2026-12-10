/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* The Choose a Profile window (koi-choose-profile.html): a card per
 * profile, New Profile, and the switch for choosing at startup. Picking a
 * card starts that profile's Koi, or brings it forward.
 *
 * At startup no profile is loaded yet: Firefox passes a parameter block,
 * and picking a card fills it in for Firefox to start that profile, as its
 * own chooser does (profile-selector.mjs). */

const { SelectableProfileService: SPS } = ChromeUtils.importESModule(
  "resource:///modules/profiles/SelectableProfileService.sys.mjs"
);
const { KoiProfiles } = ChromeUtils.importESModule(
  "chrome://browser/content/koi-profiles/KoiProfiles.sys.mjs"
);

const startup =
  window.arguments?.[0] instanceof Ci.nsIDialogParamBlock
    ? window.arguments[0]
    : null;
const $ = id => document.getElementById(id);

/**
 * Tells Firefox's startup which profile to start, with any arguments
 * (profile-selector.mjs, setLaunchArguments).
 *
 * @param {SelectableProfile} profile
 * @param {string[]} args
 */
async function setLaunchArguments(profile, args) {
  startup.SetInt(0, Ci.nsIToolkitProfileService.launchWithProfile);
  startup.SetInt(1, 0); // not offline
  startup.SetInt(2, args.length);
  startup.objects.insertElementAt(await profile.rootDir, 0);
  startup.objects.insertElementAt(await profile.localDir, 1);
  startup.SetNumberStrings(args.length);
  args.forEach((arg, i) => startup.SetString(i, arg));
}

async function launch(profile, url) {
  if (startup) {
    await setLaunchArguments(profile, url ? ["-url", url] : []);
    await SPS.uninit();
  } else {
    SPS.launchInstance(profile, url ? [url] : []);
  }
  window.close();
}

function card(profile) {
  const { id, picture, color } = profile;
  const image = document.createElement("img");
  image.className = "picture";
  image.alt = "";
  image.src = picture;
  const button = document.createElement("button");
  button.className = "card";
  if (color) {
    button.style.setProperty(
      "--koi-profile-color",
      `var(--koi-folder-${color})`
    );
    button.setAttribute("koi-profile-color", "");
  }
  button.append(image, profile.name);
  button.addEventListener("click", async () =>
    launch(await SPS.getProfile(id))
  );
  return button;
}

async function init() {
  await SPS.init();
  await SPS.maybeSetupDataStore();
  $("new").before(...(await KoiProfiles.profiles()).map(card));
  $("at-startup").checked = SPS.groupToolkitProfile.showProfileSelector;
  // One row of cards for up to three profiles, more rows after.
  window.sizeToContent();
  if (startup) {
    // Closed without a pick: Firefox quits, and the service must let go.
    window.addEventListener("unload", () => SPS.uninit());
  }
}

$("new").addEventListener("click", async () => {
  const profile = await SPS.createNewProfile(
    false,
    null,
    startup ? "selector-startup" : "selector-runtime"
  );
  launch(profile, "about:newprofile");
});

$("at-startup").addEventListener("change", event =>
  KoiProfiles.setChooserAtStartup(event.target.checked)
);

init();
