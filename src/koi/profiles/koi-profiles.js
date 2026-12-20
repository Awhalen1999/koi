/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* Browser-window globals (koi/ is outside eslint.config.mjs's browser-window
 * paths). */
/* global MozXULElement, PanelMultiView, delayedStartupPromise,
   SelectableProfileService, gBrowser, gProfiles, openTrustedLinkIn */

/* Profiles, drawn over Firefox's SelectableProfileService. It keeps every
 * profile's name, picture and colours in a database each running Koi reads,
 * badges the Dock icon, and raises or launches another profile's Koi: one
 * profile per process, so a window never changes profile. Koi adds:
 *   - The pill, last in the tab row once there are two profiles: this
 *     profile's picture and name. It opens the switcher, every profile, then
 *     New Profile and Edit Profile.
 *   - The editor, the switcher's second view, for this profile: name,
 *     picture and colour, saved as they change, then Choose Photo… and
 *     Delete Profile…, which is Firefox's about:deleteprofile. A new
 *     profile's Koi opens on it.
 *   - ☰ ▸ New Profile while there is one profile. Firefox's own rows are
 *     hidden (koi-profiles.css) and the menu bar's New Profile comes here.
 *   - The colour as the window's tint (koi-profiles.css). It is kept in the
 *     profile's theme fields, which Firefox paints the Dock badge and its
 *     pages' pictures from. */

(() => {
  const XHTML = "http://www.w3.org/1999/xhtml";
  // Firefox's picture names, its six random defaults first.
  const PICTURES = [
    "book",
    "briefcase",
    "flower",
    "heart",
    "shopping",
    "star",
    "paw-print",
    "video-game-controller",
  ];
  // The folder colours but purple, a private window's. Gray is no tint.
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
  // Written into a new profile's prefs, so its first window opens the editor.
  const NEW_PREF = "koi.profiles.new";

  // Firefox copies the add-on theme's colours into the profile at startup and
  // on every appearance change. Themes are off in Koi, so that would only
  // overwrite the profile's colour. Set before Firefox's service starts
  // observing, after the first window.
  SelectableProfileService.updateProfileThemeColors = () => {};

  const colorOf = profile =>
    COLORS.find(color => profile.theme.themeId == `koi-${color}`) ?? "gray";

  // Firefox's names for a profile's colours, read by its row styles
  // (panelUI-shared.css) and by Koi's.
  const paint = (node, { theme }) => {
    node.style.setProperty("--appmenu-profiles-theme-bg", theme.themeBg);
    node.style.setProperty("--appmenu-profiles-theme-fg", theme.themeFg);
  };

  const setColor = (profile, color) => {
    const style = getComputedStyle(document.documentElement);
    return profile.setThemeAsync({
      themeId: `koi-${color}`,
      themeBg: style.getPropertyValue(`--koi-folder-${color}`),
      themeFg: style.getPropertyValue("--koi-solid"),
    });
  };

  async function build() {
    const service = SelectableProfileService;
    await service.init();

    const fragment = MozXULElement.parseXULToFragment(`
      <panel id="koi-profiles-panel" type="arrow" orient="vertical" class="panel-no-padding">
        <panelmultiview mainViewId="koi-profiles-list">
          <panelview id="koi-profiles-list" class="PanelUI-subView">
            <vbox class="panel-subview-body">
              <vbox class="koi-profiles-rows"/>
              <toolbarseparator/>
              <toolbarbutton class="subviewbutton subviewbutton-iconic koi-profiles-new" label="New Profile"/>
              <toolbarbutton class="subviewbutton subviewbutton-iconic subviewbutton-nav koi-profiles-edit" label="Edit Profile"/>
            </vbox>
          </panelview>
          <panelview id="koi-profiles-editor" has-custom-header="true">
            <box class="panel-header">
              <html:h1><html:span/></html:h1>
            </box>
            <toolbarseparator/>
            <vbox class="panel-subview-body">
              <html:input class="koi-profiles-name" type="text" aria-label="Name"/>
              <html:div class="koi-profiles-pictures" role="radiogroup" aria-label="Picture"/>
              <html:moz-visual-picker class="koi-profiles-colors" aria-label="Colour"/>
              <toolbarseparator/>
              <toolbarbutton class="subviewbutton subviewbutton-iconic koi-profiles-photo" label="Choose Photo…"/>
              <toolbarbutton class="subviewbutton subviewbutton-iconic koi-profiles-delete" label="Delete Profile…"/>
            </vbox>
            <html:moz-button-group class="panel-footer">
              <html:moz-button type="primary" class="koi-profiles-done" label="Done"/>
            </html:moz-button-group>
          </panelview>
        </panelmultiview>
      </panel>
    `);
    const panel = fragment.firstElementChild;
    const multiview = panel.querySelector("panelmultiview");
    const list = panel.querySelector("#koi-profiles-list");
    const rows = panel.querySelector(".koi-profiles-rows");
    const editRow = panel.querySelector(".koi-profiles-edit");
    const editor = panel.querySelector("#koi-profiles-editor");
    const title = editor.querySelector(".panel-header span");
    const name = editor.querySelector(".koi-profiles-name");
    const pictures = editor.querySelector(".koi-profiles-pictures");
    const colors = editor.querySelector(".koi-profiles-colors");
    document.getElementById("mainPopupSet").append(fragment);
    // A Koi panel closes itself: Firefox's close-on-click is CustomizableUI's.
    const close = () => PanelMultiView.hidePopup(panel);

    for (const avatar of PICTURES) {
      const button = document.createElementNS(XHTML, "button");
      button.value = avatar;
      button.setAttribute("role", "radio");
      button.setAttribute("aria-label", avatar.replaceAll("-", " "));
      const glyph = document.createElementNS(XHTML, "img");
      glyph.src = `chrome://browser/content/profiles/assets/20_${avatar}.svg`;
      glyph.alt = "";
      button.append(glyph);
      pictures.append(button);
    }
    for (const color of COLORS) {
      const item = document.createElementNS(XHTML, "moz-visual-picker-item");
      item.setAttribute("value", color);
      const swatch = document.createElementNS(XHTML, "span");
      swatch.className = "koi-profiles-swatch";
      swatch.style.setProperty(
        "--koi-profiles-swatch",
        `var(--koi-folder-${color})`
      );
      // The folder editor's colour names (tabbrowser.ftl).
      document.l10n.setAttributes(
        swatch,
        `tab-group-editor-color-selector2-${color}`
      );
      item.append(swatch);
      colors.append(item);
    }

    // The pill. The tab row is a window drag region, so it opts out
    // (koi-profiles.css).
    const pill = document.createElementNS(XHTML, "button");
    pill.id = "koi-profiles-button";
    const pillPicture = document.createElementNS(XHTML, "img");
    pillPicture.className = "koi-profiles-picture";
    pillPicture.alt = "";
    const pillName = document.createElementNS(XHTML, "span");
    pill.append(pillPicture, pillName);
    document
      .querySelector("#TabsToolbar > .private-browsing-indicator-with-label")
      .after(pill);

    // ☰ ▸ New Profile, where Firefox's own row was.
    const menuRow = document.createXULElement("toolbarbutton");
    menuRow.className = "subviewbutton";
    menuRow.setAttribute("label", "New Profile");
    PanelMultiView.getViewNode(document, "appMenu-profiles-button").after(
      menuRow
    );

    const update = async () => {
      const current = service.currentProfile;
      const many = (await service.getAllProfiles()).length > 1;
      pill.hidden = !many;
      menuRow.hidden = many || !service.isEnabled;
      document.documentElement.toggleAttribute(
        "koi-profile-tint",
        many && colorOf(current) != "gray"
      );
      // The window's title names the profile; Firefox renews it only when the
      // count crosses one (SelectableProfileService's #updateTitlebar).
      gBrowser.updateTitlebar();
      if (!many) {
        return;
      }
      paint(document.documentElement, current);
      pillName.textContent = current.name;
      pillPicture.src = await current.getAvatarURL(20);
      for (const button of pictures.children) {
        button.setAttribute("aria-checked", button.value == current.avatar);
      }
      colors.value = colorOf(current);
    };

    // A new profile takes a colour at random, so two windows are told apart,
    // and Koi's gray for the first one Firefox made from this profile.
    // Nothing asks at launch: Firefox turns its profile chooser on with the
    // first new profile, and without it the last profile used opens.
    const create = async () => {
      const profile = await service.createNewProfile(false, null, "koi");
      await service.setShowProfileSelectorWindow(false);
      if (!service.currentProfile.theme.themeId.startsWith("koi-")) {
        await setColor(service.currentProfile, "gray");
      }
      await setColor(
        profile,
        COLORS[1 + Math.floor(Math.random() * (COLORS.length - 1))]
      );
      await IOUtils.writeUTF8(
        PathUtils.join(profile.path, "prefs.js"),
        `user_pref("${NEW_PREF}", true);\n`,
        { mode: "append" }
      );
      service.launchInstance(profile);
    };

    const open = isNew => {
      multiview.setAttribute(
        "mainViewId",
        isNew ? "koi-profiles-editor" : "koi-profiles-list"
      );
      editor.toggleAttribute("koi-new", isNew);
      if (isNew) {
        title.textContent = "New Profile";
      }
      PanelMultiView.openPopup(panel, pill, "bottomright topright").catch(
        console.error
      );
    };

    // The switcher -----------------------------------------------------------

    list.addEventListener("ViewShowing", event => {
      event.detail.addBlocker(
        (async () => {
          const current = service.currentProfile;
          const items = [];
          for (const profile of await service.getAllProfiles()) {
            const row = document.createXULElement("toolbarbutton");
            row.className = "subviewbutton subviewbutton-iconic profile-item";
            row.setAttribute("label", profile.name);
            row.setAttribute("image", await profile.getAvatarURL(20));
            row.toggleAttribute("koi-current", profile.id == current.id);
            paint(row, profile);
            row.addEventListener("command", () => {
              close();
              if (profile.id != current.id) {
                service.launchInstance(profile);
              }
            });
            items.push(row);
          }
          rows.replaceChildren(...items);
        })()
      );
    });
    panel.querySelector(".koi-profiles-new").addEventListener("command", () => {
      close();
      create();
    });
    editRow.addEventListener("command", () =>
      PanelMultiView.forNode(multiview).showSubView(editor, editRow)
    );

    // The editor -------------------------------------------------------------

    editor.addEventListener("ViewShowing", () => {
      name.value = service.currentProfile.name;
    });
    editor.addEventListener("ViewShown", () => {
      if (editor.hasAttribute("koi-new")) {
        name.focus();
        name.select();
      }
    });
    name.addEventListener("input", () => {
      if (name.value.trim()) {
        service.currentProfile.setNameAsync(name.value.trim());
      }
    });
    name.addEventListener("keydown", event => {
      if (event.key == "Enter") {
        close();
      }
    });
    pictures.addEventListener("click", event => {
      const button = event.target.closest("button");
      if (button) {
        service.currentProfile.setAvatar(button.value);
      }
    });
    colors.addEventListener("change", () =>
      setColor(service.currentProfile, colors.value)
    );

    // Cropped to a circle, as Firefox's own photo picker saves one
    // (profile-avatar-selector.mjs): the Dock badge draws it as it is.
    editor
      .querySelector(".koi-profiles-photo")
      .addEventListener("command", async () => {
        close();
        const picker = Cc["@mozilla.org/filepicker;1"].createInstance(
          Ci.nsIFilePicker
        );
        picker.init(
          window.browsingContext,
          "Choose Photo",
          Ci.nsIFilePicker.modeOpen
        );
        picker.appendFilters(Ci.nsIFilePicker.filterImages);
        const result = await new Promise(resolve => picker.open(resolve));
        if (result != Ci.nsIFilePicker.returnOK) {
          return;
        }
        const image = await createImageBitmap(
          await File.createFromNsIFile(picker.file)
        );
        const side = Math.min(image.width, image.height);
        const size = Math.min(side, 512);
        const canvas = new OffscreenCanvas(size, size);
        const context = canvas.getContext("2d");
        context.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
        context.clip();
        context.drawImage(
          image,
          (image.width - side) / 2,
          (image.height - side) / 2,
          side,
          side,
          0,
          0,
          size,
          size
        );
        service.currentProfile.setAvatar(
          await canvas.convertToBlob({ type: "image/png" })
        );
      });
    editor
      .querySelector(".koi-profiles-delete")
      .addEventListener("command", () => {
        close();
        openTrustedLinkIn("about:deleteprofile", "tab");
      });
    editor.querySelector(".koi-profiles-done").addEventListener("click", close);

    panel.addEventListener("popuphidden", event => {
      if (event.target == panel) {
        multiview.setAttribute("mainViewId", "koi-profiles-list");
      }
    });

    // Entry points -----------------------------------------------------------

    pill.addEventListener("click", () => open(false));
    menuRow.addEventListener("command", create);
    // The menu bar's Profiles menu keeps Firefox's list of profiles, once
    // there are two (browser-menubar.js fills it as it opens); its New Profile
    // is Koi's, and Manage Profiles, a page of Firefox themes, goes.
    const fillMenu = gProfiles.onPopupShowing;
    gProfiles.onPopupShowing = async event => {
      await fillMenu.call(gProfiles, event);
      const items = event.target.querySelectorAll(":scope > [profileid]");
      for (const item of items) {
        item.hidden = items.length < 2;
      }
    };
    document
      .getElementById("Profiles:CreateProfile")
      .addEventListener("command", event => {
        event.stopPropagation();
        create();
      });
    document.getElementById("menu_manageProfiles").hidden = true;
    document.getElementById("profilesSeparator").hidden = true;

    // Firefox tells every running Koi of each change but a deleted profile
    // (deleteCurrentProfile), whose Koi then quits, bringing another forward.
    // So a window coming forward re-reads as if another Koi had changed
    // something, which also takes the Dock badge off once one is left.
    const observer = () => update();
    Services.obs.addObserver(observer, "sps-profiles-updated");
    addEventListener("activate", () =>
      service.databaseChanged("remote").catch(console.error)
    );
    addEventListener(
      "unload",
      () => Services.obs.removeObserver(observer, "sps-profiles-updated"),
      { once: true }
    );
    await update();

    if (Services.prefs.getBoolPref(NEW_PREF, false)) {
      Services.prefs.clearUserPref(NEW_PREF);
      open(true);
    }
  }

  addEventListener(
    "DOMContentLoaded",
    () => {
      // None in chromeless windows.
      if (window.toolbar.visible) {
        delayedStartupPromise.then(build);
      }
    },
    { once: true }
  );
})();
