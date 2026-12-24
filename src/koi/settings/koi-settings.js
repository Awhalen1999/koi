/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* Globals of every top-level window (macWindow.inc.xhtml). */
/* global openPreferences, openTrustedLinkIn, PlacesCommandHook, Sanitizer,
   SelectableProfileService, ShellService, SiteDataManager */

/* Koi's Settings window. PANES, at the end, is all of it: a section is a list
 * of groups, a group a list of rows, and a row a label, a note or not, and
 * one control. A new setting is a new row there.
 *
 * Koi keeps nothing here: a row reads and writes the pref or service Firefox
 * does. What is showing is read again each time the window comes forward,
 * since Firefox's own page, macOS and another profile's Koi change the same
 * things. */

(() => {
  const { Downloads } = ChromeUtils.importESModule(
    "resource://gre/modules/Downloads.sys.mjs"
  );
  const { KoiAgents } = ChromeUtils.importESModule(
    "chrome://browser/content/koi-agents/KoiAgents.sys.mjs"
  );
  const { KoiProfiles } = ChromeUtils.importESModule(
    "chrome://browser/content/koi-profiles/KoiProfiles.sys.mjs"
  );
  const { SearchService } = ChromeUtils.importESModule(
    "moz-src:///toolkit/components/search/SearchService.sys.mjs"
  );

  const el = (tag, className = "", text = "") => {
    const node = document.createElementNS("http://www.w3.org/1999/xhtml", tag);
    node.className = className;
    node.textContent = text;
    return node;
  };

  // Reading and changing ----------------------------------------------------

  // How each thing in the section on show reads its state.
  let readers = [];
  const live = read => readers.push(read);

  const refresh = () =>
    Promise.all(
      [readProfile, ...readers].map(async read => {
        try {
          await read();
        } catch (error) {
          console.error(error);
        }
      })
    );

  const change = async write => {
    try {
      await write();
    } finally {
      await refresh();
    }
  };

  const valueOf = value => (typeof value == "function" ? value() : value);

  // Controls ------------------------------------------------------------------
  // Each takes a setting, { get, set }, and makes its node from the row's label.

  const { prefs } = Services;
  const boolPref = name => ({
    get: () => prefs.getBoolPref(name, false),
    set: value => prefs.setBoolPref(name, value),
  });
  const intPref = name => ({
    get: () => prefs.getIntPref(name),
    set: value => prefs.setIntPref(name, value),
  });
  const stringPref = name => ({
    get: () => prefs.getStringPref(name),
    set: value => prefs.setStringPref(name, value),
  });

  const toggle = setting => label => {
    const node = el("moz-toggle");
    node.setAttribute("aria-label", label);
    node.addEventListener("toggle", () =>
      change(() => setting.set(node.pressed))
    );
    live(() => {
      node.pressed = setting.get();
    });
    return node;
  };

  // Choices are [name, value] pairs, or a function that returns them. A value
  // that is none of them was set in Firefox's page.
  const popup = (setting, choices) => label => {
    const node = document.createXULElement("menulist");
    node.setAttribute("native", "true");
    node.setAttribute("aria-label", label);
    // Firefox picks an item when its first letter is typed on a closed list,
    // and here an item can open a profile.
    node.handleKeyPress = () => false;
    let offered = [];
    let listed;
    node.addEventListener("command", () =>
      change(() => setting.set(offered[node.selectedIndex][1]))
    );
    live(async () => {
      const value = await setting.get();
      offered = [...(await valueOf(choices))];
      if (!offered.some(choice => choice[1] == value)) {
        offered.unshift(["Custom", value]);
      }
      // An unchanged menu is left alone: the click that brings the window
      // forward, and so refreshes it, may be opening this one.
      const names = offered.map(([name]) => name);
      if (names.join("\n") != listed) {
        listed = names.join("\n");
        node.removeAllItems();
        names.forEach((name, index) => node.appendItem(name, index));
      }
      node.selectedIndex = offered.findIndex(choice => choice[1] == value);
    });
    return node;
  };

  // Without a text there is no button; once done, the text is all there is.
  const button =
    (text, run, done = false) =>
    () => {
      const node = el("button", "koi-settings-button");
      let running = false;
      node.addEventListener("click", () => {
        node.disabled = running = true;
        change(async () => {
          try {
            await run();
          } finally {
            running = false;
          }
        });
      });
      live(async () => {
        node.textContent = await valueOf(text);
        node.hidden = !node.textContent;
        node.toggleAttribute("done", valueOf(done));
        node.disabled = running || valueOf(done);
      });
      return node;
    };

  const colors = (setting, names) => label => {
    const node = el("div", "koi-settings-colors");
    node.setAttribute("role", "radiogroup");
    node.setAttribute("aria-label", label);
    for (const [color, name] of Object.entries(names)) {
      const dot = el("input");
      dot.type = "radio";
      dot.name = "koi-settings-color";
      dot.value = color;
      dot.title = name;
      dot.style.setProperty(
        "--koi-settings-color",
        `var(--koi-folder-${color})`
      );
      node.append(dot);
    }
    node.addEventListener("change", event =>
      change(() => setting.set(event.target.value))
    );
    live(() => {
      for (const dot of node.children) {
        dot.checked = dot.value == setting.get();
      }
    });
    return node;
  };

  // Settings that are more than a pref ------------------------------------------

  const engine = {
    get: () => SearchService.getDefault(),
    set: value =>
      SearchService.setDefault(value, SearchService.CHANGE_REASON.USER),
  };

  const downloads = {
    get: () =>
      prefs.getBoolPref("browser.download.useDownloadDir")
        ? prefs.getIntPref("browser.download.folderList")
        : "ask",
    async set(choice) {
      if (choice == "other") {
        const picker = Cc["@mozilla.org/filepicker;1"].createInstance(
          Ci.nsIFilePicker
        );
        picker.init(
          window.browsingContext,
          "Save Downloads To",
          Ci.nsIFilePicker.modeGetFolder
        );
        const result = await new Promise(resolve => picker.open(resolve));
        if (result != Ci.nsIFilePicker.returnOK) {
          return;
        }
        prefs.setComplexValue("browser.download.dir", Ci.nsIFile, picker.file);
        choice = 2;
      }
      prefs.setBoolPref("browser.download.useDownloadDir", choice != "ask");
      if (choice != "ask") {
        prefs.setIntPref("browser.download.folderList", choice);
      }
    },
    async choices() {
      const choices = [
        ["Downloads", 1],
        ["Desktop", 0],
      ];
      if (prefs.getIntPref("browser.download.folderList") == 2) {
        const folder = await Downloads.getPreferredDownloadsDirectory();
        choices.push([PathUtils.filename(folder), 2]);
      }
      return [
        ...choices,
        ["Other Folder…", "other"],
        ["Ask Every Time", "ask"],
      ];
    },
  };

  // Every profile runs as a Koi of its own, so picking one opens it, and the
  // one in use here stays picked. Until a second is made Firefox keeps none,
  // and the only one has the name Firefox will give it.
  const profiles = {
    async get() {
      await SelectableProfileService.init();
      return SelectableProfileService.currentProfile?.id;
    },
    async set(id) {
      if (id == "new") {
        await KoiProfiles.create(window);
      } else if (id != SelectableProfileService.currentProfile?.id) {
        SelectableProfileService.launchInstance(
          await SelectableProfileService.getProfile(id)
        );
      }
    },
    async choices() {
      const all = await SelectableProfileService.getAllProfiles();
      const choices = all.map(({ name, id }) => [name, id]);
      if (!choices.length) {
        choices.push([
          await document.l10n.formatValue("original-profile-name"),
          undefined,
        ]);
      }
      // Off when Koi was launched on a folder that is not a profile of its own.
      if (SelectableProfileService.isEnabled) {
        choices.push(["New Profile…", "new"]);
      }
      return choices;
    },
  };

  const isDefaultBrowser = () => ShellService.isDefaultBrowser();

  // Firefox adds up the sizes itself only for a dialog inside a browser window:
  // this one needs the sites read, and stops at a resizeDialog it lacks.
  const deleteData = () => {
    Services.ww.registerNotification(function onOpen(dialog) {
      Services.ww.unregisterNotification(onOpen);
      dialog.addEventListener(
        "DOMContentLoaded",
        () => {
          dialog.resizeDialog = () => {};
        },
        { once: true }
      );
    });
    SiteDataManager.updateSites();
    Sanitizer.showUI(window);
  };

  // Claude Code's row, as in the agents panel (KoiAgents.CLAUDE).
  let failed = false;
  const claude = async () =>
    KoiAgents.CLAUDE[failed ? "failed" : await KoiAgents.claudeStatus()];

  let copied = false;
  const copySetup = () => {
    Cc["@mozilla.org/widget/clipboardhelper;1"]
      .getService(Ci.nsIClipboardHelper)
      .copyString(KoiAgents.setup);
    copied = true;
    setTimeout(() => {
      copied = false;
      refresh();
    }, 1500);
  };

  // The settings --------------------------------------------------------------

  const COLORS = {
    none: "None",
    blue: "Blue",
    cyan: "Cyan",
    orange: "Orange",
    yellow: "Yellow",
    pink: "Pink",
    green: "Green",
    red: "Red",
  };
  const tint = stringPref("koi.tint");

  const PANES = [
    {
      name: "General",
      icon: "chrome://browser/content/koi-icons/gearshape.svg",
      groups: [
        [
          {
            label: "Default browser",
            control: button(
              () =>
                isDefaultBrowser() ? "Koi is your default" : "Make Default",
              () => ShellService.setDefaultBrowser(false),
              isDefaultBrowser
            ),
          },
          {
            label: "Update Koi automatically",
            control: toggle(boolPref("app.update.auto")),
          },
        ],
        [
          {
            label: "When Koi opens",
            control: popup(intPref("browser.startup.page"), [
              ["Show a New Tab", 1],
              ["Bring Back My Tabs", 3],
            ]),
          },
          {
            label: "Search with",
            control: popup(engine, async () =>
              (await SearchService.getVisibleEngines()).map(item => [
                item.name,
                item,
              ])
            ),
          },
          {
            label: "Save downloads to",
            control: popup(downloads, downloads.choices),
          },
        ],
        [
          {
            label: "Developer mode",
            note: "Adds page tools next to the address field",
            control: toggle(boolPref("koi.devmode.enabled")),
          },
          {
            label: "Keyboard shortcuts",
            control: button("Edit…", () =>
              openTrustedLinkIn("about:keyboard", "tab")
            ),
          },
        ],
        [
          {
            label: "Profiles",
            note: "Each has its own tabs, logins and settings",
            control: popup(profiles, profiles.choices),
          },
        ],
      ],
    },
    {
      name: "Appearance",
      icon: "chrome://browser/content/koi-icons/paintpalette.svg",
      groups: [
        [
          {
            label: "Color",
            note: () => COLORS[tint.get()],
            control: colors(tint, COLORS),
          },
          {
            label: "Websites",
            note: "For sites that have a light and a dark version",
            control: popup(
              intPref("layout.css.prefers-color-scheme.content-override"),
              [
                ["Match macOS", 2],
                ["Light", 1],
                ["Dark", 0],
              ]
            ),
          },
        ],
      ],
    },
    {
      name: "Tabs",
      icon: "chrome://browser/content/koi-icons/square-on-square.svg",
      groups: [
        [
          {
            label: "Show a preview when you point at a tab",
            control: toggle(boolPref("browser.tabs.hoverPreview.enabled")),
          },
          {
            label: "Switch to links opened in a new tab",
            control: toggle({
              get: () => !prefs.getBoolPref("browser.tabs.loadInBackground"),
              set: on =>
                prefs.setBoolPref("browser.tabs.loadInBackground", !on),
            }),
          },
          {
            label: "Switch to your last used tab with Control-Tab",
            control: toggle(boolPref("browser.ctrlTab.sortByRecentlyUsed")),
          },
        ],
      ],
    },
    {
      // What sites may ask for could be rows here, each only a pref:
      // permissions.default.desktop-notification, .geo, .camera and
      // .microphone, 0 to ask and 2 to block.
      name: "Privacy",
      icon: "chrome://browser/content/koi-icons/hand-raised.svg",
      groups: [
        [
          {
            label: "Block trackers",
            note: "Strict blocks more, but can break some sites",
            control: popup(stringPref("browser.contentblocking.category"), [
              ["Standard", "standard"],
              ["Strict", "strict"],
            ]),
          },
          {
            label: "Ask sites not to sell or share your data",
            control: toggle(boolPref("privacy.globalprivacycontrol.enabled")),
          },
          {
            label: "Warn before opening an insecure site",
            control: toggle(boolPref("dom.security.https_only_mode")),
          },
        ],
        [
          {
            label: "Offer to save passwords",
            control: toggle(boolPref("signon.rememberSignons")),
          },
        ],
        [
          {
            label: "History",
            note: "Pages you’ve visited",
            control: button("Show", () =>
              PlacesCommandHook.showPlacesOrganizer("History")
            ),
          },
          {
            label: "Browsing data",
            note: "History, cookies and cached files",
            control: button("Delete…", deleteData),
          },
        ],
      ],
    },
    {
      name: "Agents",
      icon: "chrome://browser/content/koi-agents/koi-agent.svg",
      groups: [
        [
          {
            label: "Allow coding agents",
            note: "Koi asks before one connects, and adds a button to the tab row",
            control: toggle({
              get: () => KoiAgents.enabled,
              set: on => KoiAgents.setEnabled(on),
            }),
          },
        ],
        [
          {
            label: "Claude Code",
            note: async () => (await claude())[0],
            icon: "koi-settings-claude",
            control: button(
              async () => (await claude())[1],
              async () => {
                failed = (await KoiAgents.addToClaude()) == "failed";
              }
            ),
          },
          {
            label: "Other agents",
            note: "Copy the setup command",
            icon: "koi-settings-other",
            control: button(() => (copied ? "Copied" : "Copy"), copySetup),
          },
        ],
      ],
    },
  ];

  // The window ----------------------------------------------------------------

  const nav = document.querySelector("nav");
  const who = document.getElementById("koi-settings-profile");

  // Whose settings these are, once there are two profiles.
  const readProfile = async () => {
    const current = await profiles.get();
    const all = await SelectableProfileService.getAllProfiles();
    const profile = all.find(({ id }) => id == current);
    who.hidden = !profile || all.length < 2;
    if (who.hidden) {
      return;
    }
    const picture = who.querySelector("img");
    picture.src = await profile.getAvatarURL(20);
    picture.style.fill = profile.theme.themeBg;
    picture.style.stroke = profile.theme.themeFg;
    who.querySelector("span").textContent = profile.name;
  };

  const buildRow = ({ label, note, icon, control }) => {
    const row = el("div", "koi-settings-row");
    row.setAttribute("role", "group");
    row.setAttribute("aria-label", label);
    const words = el("div", "koi-settings-words", label);
    if (note) {
      const line = el("small");
      words.append(line);
      live(async () => {
        line.textContent = await valueOf(note);
      });
    }
    if (icon) {
      row.append(el("span", icon));
    }
    row.append(words, control(label));
    return row;
  };

  // A section appears whole, once everything in it is read.
  const show = async pane => {
    for (const item of nav.querySelectorAll("button")) {
      const current = item.textContent == pane.name;
      item.setAttribute("aria-current", current ? "page" : "false");
    }
    readers = [];
    const mine = readers;
    const groups = pane.groups.map(rows => {
      const group = el("section");
      group.append(...rows.map(buildRow));
      return group;
    });
    await refresh();
    if (readers == mine) {
      document.querySelector("h1").textContent = pane.name;
      document.getElementById("koi-settings-groups").replaceChildren(...groups);
    }
  };

  const addItem = (name, icon, run) => {
    const item = el("button");
    const glyph = el("img");
    glyph.src = icon;
    glyph.alt = "";
    item.append(glyph, name);
    item.addEventListener("click", run);
    nav.append(item);
  };
  for (const pane of PANES) {
    addItem(pane.name, pane.icon, () => show(pane));
  }
  addItem(
    "Browser Settings",
    "chrome://browser/content/koi-icons/arrow-up-forward.svg",
    () => openPreferences("general")
  );

  addEventListener("activate", () => {
    failed = false;
    refresh();
  });
  show(PANES[0]);
})();
