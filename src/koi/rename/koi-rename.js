/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* Rename Tab, in the tab menu: a name the user gives a tab, which stays until
 * the tab closes, whatever page it goes to. A box opens under the tab with the
 * name selected. Return or a click elsewhere keeps what was typed, as in
 * Finder, Escape does not, and an empty box goes back to the page's title,
 * shown in it as a hint.
 *
 * The name is the tab's label, so the board, tooltips and the window's title
 * show it too. It is kept with the tab in Firefox's session (a custom tab
 * value), so it comes back with a reopened or restored tab, moves with it to
 * another window and is copied to a duplicate. */

/* global MozXULElement, SessionStore, TabContextMenu, delayedStartupPromise, gBrowser, isBlankPageURL */

(() => {
  const KEY = "koi-name";

  const build = () => {
    const nameOf = tab => SessionStore.getCustomTabValue(tab, KEY);

    // Every title Firefox gives a tab goes through one of these two
    // (Tabbrowser.sys.mjs), so a named tab never shows another, not even for a
    // moment. A sign-in dialog from another site puts that site's address on
    // the tab by a third way (setTabLabelForAuthPrompts), which is left alone:
    // it says who is asking.
    const { setTabTitle, setInitialTabTitle } = gBrowser;
    const show = (tab, name) =>
      setInitialTabTitle.call(gBrowser, tab, name, { isContentTitle: true });
    gBrowser.setInitialTabTitle = function (tab, title, options) {
      const name = nameOf(tab);
      if (name) {
        show(tab, name);
      } else {
        setInitialTabTitle.call(this, tab, title, options);
      }
    };
    gBrowser.setTabTitle = function (tab) {
      const name = nameOf(tab);
      if (!name) {
        return setTabTitle.call(this, tab);
      }
      show(tab, name);
      // The page's title did change, which marks a pinned tab.
      return true;
    };
    // Tabs that were here first: restored at startup, or moved to a new window.
    for (const tab of gBrowser.tabs) {
      if (nameOf(tab)) {
        show(tab, nameOf(tab));
      }
    }

    // What the page calls itself. A restored tab that has not loaded yet has
    // that in its saved state only.
    const pageTitle = tab => {
      let { contentTitle: title, currentURI } = tab.linkedBrowser;
      // Without the password an address can carry.
      let url = Services.io.createExposableURI(currentURI).displaySpec;
      if (tab.hasAttribute("pending")) {
        const { entries, index } = JSON.parse(SessionStore.getTabState(tab));
        ({ title, url } = entries[index - 1] ?? { url: "about:blank" });
      }
      return (
        title?.trim() ||
        (isBlankPageURL(url) ? gBrowser.tabContainer.emptyTabTitle : url)
      );
    };

    const rename = (tab, name) => {
      if (name) {
        SessionStore.setCustomTabValue(tab, KEY, name);
        show(tab, name);
      } else if (nameOf(tab)) {
        SessionStore.deleteCustomTabValue(tab, KEY);
        // Firefox has no title to give a tab that has not loaded, or a restored
        // one whose page has none, so those keep this one.
        setInitialTabTitle.call(gBrowser, tab, pageTitle(tab));
        if (!tab.hasAttribute("pending")) {
          setTabTitle.call(gBrowser, tab);
        }
      }
    };

    // The box ----------------------------------------------------------------

    const fragment = MozXULElement.parseXULToFragment(`
      <panel id="koi-rename-panel" type="arrow" orient="vertical" class="panel-no-padding" ignorekeys="true">
        <html:input type="text" aria-label="Tab Name"/>
      </panel>
    `);
    const panel = fragment.firstElementChild;
    const input = panel.querySelector("input");
    document.getElementById("mainPopupSet").append(fragment);

    let renaming, before;
    const open = tab => {
      renaming = tab;
      input.value = tab.label;
      before = input.value;
      input.placeholder = pageTitle(tab);
      panel.openPopup(tab, "bottomleft topleft");
    };
    panel.addEventListener("popupshown", () => {
      input.focus();
      input.select();
    });
    // [ignorekeys] leaves Escape to the box: Firefox would close the panel on it
    // before the box heard of it, which keeps what was typed.
    input.addEventListener("keydown", event => {
      if (event.key == "Escape") {
        input.value = before;
      }
      if (event.key == "Escape" || event.key == "Enter") {
        event.preventDefault();
        panel.hidePopup();
      }
    });
    // A shortcut that goes elsewhere (a new tab, another tab) is a click
    // elsewhere too.
    input.addEventListener("blur", () => panel.hidePopup());
    panel.addEventListener("popuphiding", () => {
      if (input.value != before && !renaming.closing) {
        const name = input.value.trim();
        rename(renaming, name == input.placeholder ? "" : name);
      }
    });

    // The tab menu's item, for one tab at a time. Added once Firefox has laid
    // the menu out and taken out as it closes, as koi-agents.js does.
    const menu = document.getElementById("tabContextMenu");
    const item = document.createXULElement("menuitem");
    item.setAttribute("label", "Rename Tab…");
    item.addEventListener("command", () => open(TabContextMenu.contextTab));
    menu.addEventListener("popupshowing", event => {
      if (event.target == menu && !TabContextMenu.multiselected) {
        document.getElementById("context_pinTab").before(item);
      }
    });
    menu.addEventListener("popuphidden", event => {
      if (event.target == menu) {
        item.remove();
      }
    });
  };

  addEventListener(
    "DOMContentLoaded",
    () => {
      if (window.toolbar.visible) {
        delayedStartupPromise.then(build);
      }
    },
    { once: true }
  );
})();
