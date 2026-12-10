/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* Fills in koi-edit-profile.html for this instance's profile, and saves as
 * the user goes, as Firefox's pages do (edit-profile-card.mjs,
 * new-profile-card.mjs): the name after a pause or on leaving, a picture as
 * soon as it is picked. A picked picture becomes the profile's own copy, so
 * a Chrome picture counts as a profile's while the bytes match: it shows as
 * picked, and a new profile starts with the first one no other profile has.
 * The colour works the same way. Firefox redraws the Dock badge itself
 * (SelectableProfileService's updateProfile). ProfilesChild exports the RPM
 * functions and KoiProfilesPage.sys.mjs the Koi ones, both before this runs. */
/* global RPMSendQuery, RPMSendAsyncMessage, KoiChromePictures,
   KoiProfileColors, KoiSetProfileColor */

const NEW = document.documentURI.startsWith("about:newprofile");
// The new-profile page deletes without asking, so Firefox sends an older
// profile to the edit page instead (new-profile-card.mjs).
const NEW_FOR_MS = 10 * 60 * 1000;
const SAVE_AFTER_MS = 500;
// A chosen image is cut to its middle square at this size, so the Dock
// badge is not stretched and the copy stays small.
const PICTURE_SIZE = 256;

const $ = id => document.getElementById(id);
const picks = new Map(); // a Chrome picture's button: its bytes
const swatches = new Map(); // a colour's name, or null for None: its button

const bytesOf = async file => new Uint8Array(await file.arrayBuffer());
const same = (a, b) => a.length == b.length && a.every((x, i) => x == b[i]);
const chromeFile = bytes =>
  new File([bytes], "chrome.png", { type: "image/png" });

let profile; // as ProfilesParent sends it
let others; // the other profiles' names
let iconURL; // the current picture, for the tab and the page
let saveTimer;

function show(next) {
  profile = next;
  URL.revokeObjectURL(iconURL);
  iconURL = URL.createObjectURL(
    profile.hasCustomAvatar
      ? profile.avatarFiles.file16
      : new Blob([profile.faviconSVGText], { type: "image/svg+xml" })
  );
  $("favicon").href = iconURL;
  $("picture").src = profile.hasCustomAvatar
    ? iconURL
    : profile.avatarURLs.url80;
  markPicked();
}

async function markPicked() {
  const shown = profile;
  const bytes =
    shown.hasCustomAvatar && (await bytesOf(shown.avatarFiles.file16));
  if (shown != profile) {
    return; // a newer picture is on its way
  }
  for (const [button, chrome] of picks) {
    button.classList.toggle("on", !!bytes && same(bytes, chrome));
  }
}

async function setPicture(file) {
  show(
    await RPMSendQuery("Profiles:UpdateProfileAvatar", { avatarOrFile: file })
  );
}

async function square(file) {
  const image = await createImageBitmap(file);
  const side = Math.min(image.width, image.height);
  const canvas = new OffscreenCanvas(PICTURE_SIZE, PICTURE_SIZE);
  canvas
    .getContext("2d")
    .drawImage(
      image,
      (image.width - side) / 2,
      (image.height - side) / 2,
      side,
      side,
      0,
      0,
      PICTURE_SIZE,
      PICTURE_SIZE
    );
  const png = await canvas.convertToBlob({ type: "image/png" });
  return new File([png], "picture.png", { type: "image/png" });
}

function addChromePictures(pictures) {
  for (const { name, bytes } of pictures) {
    const image = document.createElement("img");
    image.className = "picture";
    image.alt = "";
    image.src = URL.createObjectURL(new Blob([bytes], { type: "image/png" }));
    const button = document.createElement("button");
    button.className = "pick";
    button.append(image, name);
    // Picked again, it would become another copy of the same picture.
    button.addEventListener("click", () => {
      if (!button.classList.contains("on")) {
        setPicture(chromeFile(bytes));
      }
    });
    $("choose").before(button);
    picks.set(button, bytes);
  }
  $("note").hidden = !pictures.length;
  markPicked();
}

function showColor(name) {
  for (const [swatch, button] of swatches) {
    button.classList.toggle("on", swatch == name);
    button.setAttribute("aria-pressed", swatch == name);
  }
  $("page").toggleAttribute("koi-profile-color", !!name);
  if (name) {
    $("page").style.setProperty(
      "--koi-profile-color",
      `var(--koi-folder-${name})`
    );
  }
}

function setColor(name) {
  showColor(name);
  return KoiSetProfileColor(name);
}

function addColors(names, current) {
  for (const name of [null, ...names]) {
    const button = document.createElement("button");
    button.className = name ? "swatch" : "swatch none";
    button.title = name ? name[0].toUpperCase() + name.slice(1) : "None";
    button.setAttribute("aria-label", button.title);
    if (name) {
      button.style.setProperty("--koi-swatch", `var(--koi-folder-${name})`);
    }
    button.addEventListener("click", () => setColor(name));
    $("colors").append(button);
    swatches.set(name, button);
  }
  showColor(current);
}

function nameProblem(name) {
  if (!name) {
    return "Enter a name";
  }
  return others.includes(name) ? "Another profile has this name" : "";
}

function saveName() {
  clearTimeout(saveTimer);
  const name = $("name").value.trim();
  if (!nameProblem(name) && name != profile.name) {
    profile.name = name;
    RPMSendAsyncMessage("Profiles:UpdateProfileName", { name });
  }
}

async function init() {
  const pictures = KoiChromePictures();
  const [content, names] = await Promise.all([
    RPMSendQuery(
      NEW ? "Profiles:GetNewProfileContent" : "Profiles:GetEditProfileContent"
    ),
    KoiProfileColors(),
  ]);
  if (NEW && Date.now() - content.profileCreated > NEW_FOR_MS) {
    location.replace("about:editprofile");
    return;
  }
  if (NEW) {
    document.title = "New Profile";
  }
  others = content.profiles
    .filter(other => other.id != content.currentProfile.id)
    .map(other => other.name);
  show(content.currentProfile);
  // KoiProfiles keeps a colour as the theme koi-<name>.
  const colorOf = ({ themeId }) =>
    names.find(name => themeId == "koi-" + name) ?? null;
  const current = colorOf(content.currentProfile);
  addColors(names, current);
  if (NEW && !current) {
    const taken = content.profiles.map(colorOf);
    const free = names.find(name => !taken.includes(name));
    if (free) {
      setColor(free);
    }
  }
  $("title").textContent = profile.name;
  $("name").value = profile.name;
  $("page").hidden = false;
  window.addEventListener("pagehide", saveName);

  addChromePictures(await pictures);
  if (NEW && !profile.hasCustomAvatar) {
    const taken = await Promise.all(
      content.profiles
        .filter(other => other.hasCustomAvatar)
        .map(other => bytesOf(other.avatarFiles.file16))
    );
    const free = (await pictures).find(
      ({ bytes }) => !taken.some(t => same(t, bytes))
    );
    if (free) {
      setPicture(chromeFile(free.bytes));
    }
  }
}

$("name").addEventListener("input", () => {
  const name = $("name").value.trim();
  $("error").textContent = nameProblem(name);
  $("title").textContent = name || profile.name;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveName, SAVE_AFTER_MS);
});

$("choose").addEventListener("click", () => $("file").click());

$("file").addEventListener("change", async () => {
  const [file] = $("file").files;
  $("file").value = "";
  if (file) {
    setPicture(await square(file));
  }
});

$("delete").addEventListener("click", () => {
  clearTimeout(saveTimer);
  window.removeEventListener("pagehide", saveName);
  RPMSendAsyncMessage(
    NEW ? "Profiles:DeleteProfile" : "Profiles:OpenDeletePage"
  );
});

$("done").addEventListener("click", () => {
  if (nameProblem($("name").value.trim())) {
    $("name").focus();
    return;
  }
  saveName();
  RPMSendAsyncMessage("Profiles:CloseProfileTab");
});

init();
