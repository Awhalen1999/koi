/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* Profiles in a browser window (KoiProfiles.sys.mjs has the design):
 *   - The pill at the tab row's end: this profile's picture and name, once
 *     the group has a second profile. It opens the switcher.
 *   - The switcher, from the panel kit: this profile at its head, the
 *     others as rows that bring their window forward or start them, then
 *     New Profile… and Edit Profile….
 *   - The window tinted in the profile's colour, as a private window is in
 *     violet. A private window stays violet: privacy outranks the profile.
 *   - A private window never sends its tabs to another profile. */
/* global MozXULElement, delayedStartupPromise, gProfiles, PrivateBrowsingUtils, switchToTabHavingURI */

(() => {
  function build(KoiProfiles) {
    const fragment = MozXULElement.parseXULToFragment(`
      <panel id="koi-profiles-panel" type="arrow" orient="vertical" class="panel-no-padding" aria-label="Profiles">
        <html:div class="koi-profiles-body">
          <html:div class="koi-profiles-head">
            <html:img class="koi-profiles-picture" alt=""/>
            <html:span class="koi-profiles-who">
              <html:span class="koi-profiles-title"/>
              <html:span class="koi-profiles-note"/>
            </html:span>
          </html:div>
          <html:span class="koi-profiles-heading">Other Profiles</html:span>
          <html:div class="koi-profiles-others"/>
          <toolbarseparator/>
          <toolbarbutton class="subviewbutton koi-profiles-new" label="New Profile…"/>
          <toolbarbutton class="subviewbutton koi-profiles-edit" label="Edit Profile…"/>
        </html:div>
      </panel>
    `);
    const panel = fragment.getElementById("koi-profiles-panel");
    const picture = panel.querySelector(".koi-profiles-picture");
    const title = panel.querySelector(".koi-profiles-title");
    const note = panel.querySelector(".koi-profiles-note");
    const others = panel.querySelector(".koi-profiles-others");
    document.getElementById("mainPopupSet").append(fragment);

    // The row's last item, after the menu and, in a private window, after
    // its pill (koi-chrome.css). skipintoolbarset keeps CustomizableUI from
    // managing it, as Agents'.
    const pill = document.createXULElement("toolbarbutton");
    pill.id = "koi-profiles-pill";
    pill.setAttribute("skipintoolbarset", "true");
    pill.hidden = true;
    pill.addEventListener("command", () =>
      panel.openPopup(pill, "bottomright topright")
    );
    document
      .querySelector("#TabsToolbar > .private-browsing-indicator-with-label")
      .after(pill);

    const color = (element, profile) => {
      element.toggleAttribute("koi-profile-color", !!profile?.color);
      element.style.setProperty(
        "--koi-profile-color",
        profile?.color ? `var(--koi-folder-${profile.color})` : ""
      );
    };
    const isPrivate = PrivateBrowsingUtils.isWindowPrivate(window);

    const row = profile => {
      const button = document.createXULElement("toolbarbutton");
      button.className = "subviewbutton koi-profiles-other";
      button.setAttribute("label", profile.name);
      button.setAttribute("image", profile.picture);
      color(button, profile);
      button.addEventListener("command", () => {
        panel.hidePopup();
        KoiProfiles.launch(profile.id);
      });
      return button;
    };

    // Renders overlap when changes arrive together; only the latest draws.
    let latest = 0;
    async function render() {
      const mine = ++latest;
      const profiles = await KoiProfiles.profiles();
      if (mine != latest) {
        return;
      }
      const current = profiles.find(profile => profile.current);
      if (!isPrivate) {
        color(document.documentElement, current);
      }
      pill.hidden = !current || profiles.length < 2;
      if (pill.hidden) {
        panel.hidePopup();
        return;
      }
      pill.setAttribute("label", current.name);
      pill.setAttribute("image", current.picture);
      color(pill, current);
      color(picture, current);
      picture.src = current.picture;
      title.textContent = current.name;
      const windows = [...Services.wm.getEnumerator("navigator:browser")]
        .length;
      note.textContent = `Open in ${windows} ${windows == 1 ? "window" : "windows"}`;
      others.replaceChildren(
        ...profiles.filter(profile => !profile.current).map(row)
      );
    }

    panel.addEventListener("popupshowing", event => {
      if (event.target == panel) {
        render();
      }
    });
    panel.querySelector(".koi-profiles-new").addEventListener("command", () => {
      panel.hidePopup();
      gProfiles.createNewProfile();
    });
    panel
      .querySelector(".koi-profiles-edit")
      .addEventListener("command", () => {
        panel.hidePopup();
        switchToTabHavingURI("about:editprofile", true);
      });

    // Any instance's change to the group, once made. Not sps-profile-created:
    // that fires while SelectableProfileService sets up the first group, and
    // KoiProfiles.profiles()'s init() would race the setup's and reset it.
    const observer = { observe: render };
    Services.obs.addObserver(observer, "sps-profiles-updated");
    addEventListener(
      "unload",
      () => Services.obs.removeObserver(observer, "sps-profiles-updated"),
      { once: true }
    );
    render();
  }

  addEventListener(
    "DOMContentLoaded",
    () => {
      // Loading it bends Firefox's profiles to Koi, once per process.
      const { KoiProfiles } = ChromeUtils.importESModule(
        "chrome://browser/content/koi-profiles/KoiProfiles.sys.mjs"
      );

      // A private window's tabs never move to another profile: the move
      // would carry private pages into one that keeps history. The tab
      // menu's profile items come only from populateMoveTabMenu
      // (main-popupset.js), and its separator starts hidden.
      if (PrivateBrowsingUtils.isWindowPrivate(window)) {
        gProfiles.populateMoveTabMenu = async () => {};
      }

      // None in chromeless windows.
      if (window.toolbar.visible) {
        delayedStartupPromise.then(() => build(KoiProfiles));
      }
    },
    { once: true }
  );
})();
