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
 *     picture and colour, saved as they change, then Choose Photo…, Delete
 *     Profile…, which is Firefox's about:deleteprofile, and Import from. A
 *     new profile's Koi opens on it, without Delete.
 * The first new profile is made in Settings (koi-settings.js), the menu bar
 * or the app menu, whose New Profile comes here; Firefox's rows in the account
 * panel are hidden (koi-profiles.css). KoiProfiles.sys.mjs is the app-wide
 * half. */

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
  // The pictures that go without saying, for a profile named after a browser's.
  const PICTURE_OF = { work: "briefcase", personal: "heart", school: "book" };

  // Firefox copies the add-on theme's colours into the profile at startup and
  // on every appearance change. Themes are off in Koi, so that would only
  // overwrite the profile's colour. Set before Firefox's service starts
  // observing, after the first window.
  SelectableProfileService.updateProfileThemeColors = () => {};

  // Firefox's names for a profile's colours, read by its row styles
  // (panelUI-shared.css) and by Koi's.
  const paint = (node, { theme }) => {
    node.style.setProperty("--appmenu-profiles-theme-bg", theme.themeBg);
    node.style.setProperty("--appmenu-profiles-theme-fg", theme.themeFg);
  };

  async function build() {
    const { KoiProfiles } = ChromeUtils.importESModule(
      "chrome://browser/content/koi-profiles/KoiProfiles.sys.mjs"
    );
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
              <html:moz-visual-picker class="koi-profiles-colors" aria-label="Color"/>
              <toolbarseparator/>
              <toolbarbutton class="subviewbutton subviewbutton-iconic koi-profiles-photo" label="Choose Photo…"/>
              <toolbarbutton class="subviewbutton subviewbutton-iconic koi-profiles-delete" label="Delete Profile…"/>
              <vbox class="koi-profiles-import" hidden="true">
                <toolbarseparator/>
                <html:div>Import from<menulist native="true" aria-label="Import from"/></html:div>
                <html:p role="status">This profile starts empty</html:p>
              </vbox>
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
    const done = editor.querySelector(".koi-profiles-done");
    document.getElementById("mainPopupSet").append(fragment);
    // A Koi panel closes itself: Firefox's close-on-click is CustomizableUI's.
    const close = () => PanelMultiView.hidePopup(panel);
    // What the editor's button does: Done, until there is something to import.
    let act = close;
    // Chooses what Import from brings, nothing by default (offerImport).
    let pick = () => {};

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
    for (const color of KoiProfiles.COLORS) {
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

    // The app menu's New Profile, there until the pill is, does what the menu
    // bar's does. Firefox's opens a page about profiles first, and gives way to
    // a row for this profile.
    const menuRow = PanelMultiView.getViewNode(
      document,
      "appMenu-create-profile-button"
    );
    menuRow.classList.remove("subviewbutton-nav");
    menuRow.removeAttribute("closemenu");
    menuRow.setAttribute("command", "Profiles:CreateProfile");
    gProfiles._onPanelShowing = () => {};

    const update = async () => {
      const current = service.currentProfile;
      const many = (await service.getAllProfiles()).length > 1;
      pill.hidden = !many;
      menuRow.hidden = many || !service.isEnabled;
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
      colors.value = KoiProfiles.colorOf(current);
    };

    const open = (view, isNew = false) => {
      multiview.setAttribute("mainViewId", view.id);
      editor.toggleAttribute("koi-new", isNew);
      if (view == editor) {
        title.textContent = isNew ? "New Profile" : "Edit Profile";
      }
      PanelMultiView.openPopup(panel, pill, "bottomright topright").catch(
        console.error
      );
    };

    // macOS's dialogs close the panel, and the editor comes back.
    const reopen = () => open(editor, editor.hasAttribute("koi-new"));
    const aside = async ask => {
      close();
      const answer = await ask();
      reopen();
      return answer;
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
      KoiProfiles.create(window);
    });
    editRow.addEventListener("command", () => {
      // What came last time gives way to another import; a pick not brought
      // yet waits.
      if (act == close) {
        pick();
      }
      PanelMultiView.forNode(multiview).showSubView(editor, editRow);
    });

    // The editor -------------------------------------------------------------

    let offer;
    editor.addEventListener("ViewShowing", event => {
      name.value = service.currentProfile.name;
      offer ??= offerImport().catch(console.error);
      event.detail.addBlocker(offer);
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
        done.click();
      }
    });
    pictures.addEventListener("click", event => {
      const button = event.target.closest("button");
      if (button) {
        service.currentProfile.setAvatar(button.value);
      }
    });
    colors.addEventListener("change", () =>
      KoiProfiles.setColor(service.currentProfile, colors.value, window)
    );

    // Cropped to a circle, as Firefox's own photo picker saves one
    // (profile-avatar-selector.mjs): the Dock badge draws it as it is.
    editor
      .querySelector(".koi-profiles-photo")
      .addEventListener("command", async () => {
        const picker = Cc["@mozilla.org/filepicker;1"].createInstance(
          Ci.nsIFilePicker
        );
        picker.init(
          window.browsingContext,
          "Choose Photo",
          Ci.nsIFilePicker.modeOpen
        );
        picker.appendFilters(Ci.nsIFilePicker.filterImages);
        const result = await aside(
          () => new Promise(resolve => picker.open(resolve))
        );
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
    done.addEventListener("click", () => act());

    // A browser's profile can be copied into this one. A new profile's name and
    // picture follow the pick until the user gives it others.
    const offerImport = async () => {
      const { KoiImport } = ChromeUtils.importESModule(
        "chrome://browser/content/koi-onboarding/KoiImport.sys.mjs"
      );
      const block = editor.querySelector(".koi-profiles-import");
      const menu = block.querySelector("menulist");
      const line = block.querySelector("p");
      let found = await KoiImport.rows();
      if (!found.length) {
        return;
      }
      block.hidden = false;

      const first = {
        name: service.currentProfile.name,
        avatar: service.currentProfile.avatar,
      };
      const given = { ...first };
      const follow = async row => {
        if (!editor.hasAttribute("koi-new")) {
          return;
        }
        const { currentProfile } = service;
        const own = row?.own ?? row?.name ?? first.name;
        if (currentProfile.name == given.name) {
          const taken = (await service.getAllProfiles())
            .filter(({ id }) => id != currentProfile.id)
            .map(profile => profile.name.toLowerCase());
          given.name = own;
          for (let n = 2; taken.includes(given.name.toLowerCase()); n++) {
            given.name = `${own} ${n}`;
          }
          name.value = given.name;
          await currentProfile.setNameAsync(given.name);
        }
        if (currentProfile.avatar == given.avatar) {
          given.avatar = PICTURE_OF[own.toLowerCase()] ?? first.avatar;
          await currentProfile.setAvatar(given.avatar);
        }
      };

      const bring = async row => {
        act = () => {};
        menu.disabled = done.disabled = true;
        done.label = line.textContent = "Importing…";
        const { came, whole } = await KoiImport.import(row).catch(error => {
          console.error(error);
          return { whole: false };
        });
        // macOS's question about a browser's passwords closes the panel, just
        // after it is answered.
        await new Promise(resolve => setTimeout(resolve, 100));
        line.textContent = whole
          ? came
          : `Koi could not bring everything from ${row.name}.`;
        done.label = "Done";
        done.disabled = false;
        act = close;
        if (panel.state != "open") {
          reopen();
        }
        // The empty tab draws what came over (koi-newtab.js).
        dispatchEvent(new Event("koi-setup-done"));
      };

      const items = new Map();
      pick = row => {
        menu.disabled = false;
        menu.selectedItem = items.get(row);
        line.textContent = row?.brings ?? "This profile starts empty";
        done.label = row ? "Import" : "Done";
        act = row ? () => bring(row) : close;
        editor.toggleAttribute("koi-pending", !!row);
      };
      const fill = () => {
        menu.removeAllItems();
        items.clear();
        items.set(undefined, menu.appendItem("None", ""));
        menu.menupopup.append(document.createXULElement("menuseparator"));
        for (const row of found) {
          const item = menu.appendItem(row.name, "");
          item.setAttribute("image", row.icon);
          items.set(row, item);
        }
      };
      fill();
      pick();

      menu.addEventListener("command", async ({ target }) => {
        let [row] = [...items].find(([, item]) => item == target);
        if (row?.locked) {
          // macOS asks about Safari's folder, and a yes brings its profiles.
          const opened = await aside(() => KoiImport.open(row, window));
          found = found.flatMap(other =>
            other == row && opened.length ? opened : [other]
          );
          fill();
          [row] = opened;
        }
        pick(row);
        follow(row);
      });
    };

    panel.addEventListener("popuphidden", event => {
      if (event.target == panel) {
        multiview.setAttribute("mainViewId", "koi-profiles-list");
      }
    });

    // Entry points -----------------------------------------------------------

    pill.addEventListener("click", () => open(list));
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
        KoiProfiles.create(window);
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

    if (Services.prefs.getBoolPref(KoiProfiles.NEW_PREF, false)) {
      Services.prefs.clearUserPref(KoiProfiles.NEW_PREF);
      open(editor, true);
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
