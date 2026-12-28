/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* Chrome layout that CSS cannot do alone: CustomizableUI placements, the
 * menu button's row, keeping the address pill centred on the window, the
 * address field's Copy Link button, and the accent of Firefox's own pages.
 *
 * Placements persist in the profile, so they are enforced in every window:
 * back, forward and reload lead the toolbar, + follows the tabs and
 * downloads ends the tab row. The moves are global and checked first, so
 * later windows change nothing. Customize mode is locked out (koi-chrome.css
 * hides its entry points, this disables the command), so the layout changes
 * only with a Koi build. */

/* Browser-window global (koi/ is outside eslint.config.mjs's browser-window
 * paths). */
/* global RTL_UI, gURLBar, gBrowser, delayedStartupPromise, MozXULElement,
   BrowserUtils */

(() => {
  // koi-pages.css applies to every document, so it is registered once for
  // the app, by the first window.
  const sheets = Cc["@mozilla.org/content/style-sheet-service;1"].getService(
    Ci.nsIStyleSheetService
  );
  const pages = Services.io.newURI(
    "chrome://browser/content/koi-chrome/koi-pages.css"
  );
  if (!sheets.sheetRegistered(pages, sheets.AUTHOR_SHEET)) {
    sheets.loadAndRegisterSheet(pages, sheets.AUTHOR_SHEET);
  }

  // Bubble phase, after Firefox's own listener has built the toolbars
  // (browser-main.js). By then a profile from Koi 0.1.0, which kept back and
  // forward in the tab row, has them in the toolbar again: CustomizableUI
  // returns a non-removable widget to the toolbar its markup places it in.
  addEventListener(
    "DOMContentLoaded",
    () => {
      if (!window.toolbar.visible) {
        return;
      }
      const { CustomizableUI } = ChromeUtils.importESModule(
        "moz-src:///browser/components/customizableui/CustomizableUI.sys.mjs"
      );

      // Every customize-mode entry point runs or observes this command, and
      // nothing in Firefox re-enables it.
      document
        .getElementById("cmd_CustomizeToolbars")
        ?.setAttribute("disabled", "true");

      ["back-button", "forward-button", "stop-reload-button"].forEach(
        (id, position) => {
          const placement = CustomizableUI.getPlacementOfWidget(id);
          if (
            placement?.area !== "nav-bar" ||
            placement.position !== position
          ) {
            CustomizableUI.addWidgetToArea(id, "nav-bar", position);
          }
        }
      );

      // Downloads belong to the window, so the button ends the tab row.
      if (
        CustomizableUI.getPlacementOfWidget("downloads-button")?.area !==
        "TabsToolbar"
      ) {
        CustomizableUI.addWidgetToArea("downloads-button", "TabsToolbar");
      }

      // So does the menu. It is markup in nav-bar, not a widget, so its
      // container moves whole, to after the row's widgets.
      document
        .getElementById("TabsToolbar-customization-target")
        .after(document.getElementById("PanelUI-button"));

      // The + sits inside the strip only while new-tab-button is the
      // placement right after tabbrowser-tabs (tabs.js
      // _updateNewTabVisibility); anything between them sends it to the
      // toolbar's end. Pinned relative to the tabs, so a migration inserting
      // into the area cannot shift it.
      const tabs = CustomizableUI.getPlacementOfWidget("tabbrowser-tabs");
      const plus = CustomizableUI.getPlacementOfWidget("new-tab-button");
      if (
        tabs?.area === "TabsToolbar" &&
        (plus?.area !== "TabsToolbar" || plus.position !== tabs.position + 1)
      ) {
        CustomizableUI.addWidgetToArea(
          "new-tab-button",
          "TabsToolbar",
          tabs.position + 1
        );
      }
    },
    { once: true }
  );

  // Centres the address pill on the window, not between the clusters: the
  // narrower side's spring starts as wide as the difference
  // (--koi-nav-lead / --koi-nav-trail, applied in koi-chrome.css) and the
  // springs split the rest. Out of room, the springs shrink first and the
  // pill keeps Firefox's floor (--urlbar-container-min-width).
  addEventListener(
    "DOMContentLoaded",
    () => {
      if (!window.toolbar.visible) {
        return;
      }
      const navBar = document.getElementById("nav-bar");
      const start = rect => (RTL_UI ? -rect.right : rect.left);
      const end = rect => (RTL_UI ? -rect.left : rect.right);
      const set = (name, px) => {
        const value = `${Math.max(Math.round(px), 0)}px`;
        if (navBar.style.getPropertyValue(name) != value) {
          navBar.style.setProperty(name, value);
        }
      };

      const balance = new ResizeObserver(() => {
        const lead = navBar.querySelector(
          "toolbarspring:not(#vertical-spacer)"
        );
        const trail = navBar.querySelector("#urlbar-container ~ toolbarspring");
        if (!lead || !trail) {
          return;
        }
        // Either spring resizes whenever a side gains or loses a button.
        balance.observe(lead);
        balance.observe(trail);
        const bar = navBar.getBoundingClientRect();
        const before = start(lead.getBoundingClientRect()) - start(bar);
        const after = end(bar) - end(trail.getBoundingClientRect());
        set("--koi-nav-lead", after - before);
        set("--koi-nav-trail", before - after);
      });
      balance.observe(navBar);
    },
    { once: true }
  );

  // Copy Link, the address field's first box on a page with a link to share,
  // where koi-chrome.css moves the lock to the field's end. Once copied it
  // is a check for a beat. The link is the one Firefox's Share menu copies
  // (SharingUtils.sys.mjs): reader view gives the article's own.
  addEventListener(
    "DOMContentLoaded",
    () => {
      if (!window.toolbar.visible) {
        return;
      }
      const copy = MozXULElement.parseXULToFragment(`
        <hbox id="koi-copy-link" class="urlbar-page-action" role="button" tooltiptext="Copy Link">
          <image class="urlbar-icon"/>
        </hbox>
      `).firstElementChild;
      document.getElementById("identity-box").before(copy);

      let copied;
      copy.addEventListener("click", event => {
        const uri = BrowserUtils.getShareableURL(gBrowser.currentURI);
        if (event.button || !uri) {
          return;
        }
        // As Firefox's Copy Tab URL (browser-sets.js).
        BrowserUtils.copyLink(
          BrowserUtils.getExposableURI(uri, { stripTracking: true })
            .displaySpec,
          gBrowser.contentTitle
        );
        copy.setAttribute("copied", "true");
        clearTimeout(copied);
        copied = setTimeout(() => copy.removeAttribute("copied"), 1500);
      });

      delayedStartupPromise.then(() => {
        const update = () =>
          gURLBar.toggleAttribute(
            "koi-shareable",
            !!BrowserUtils.getShareableURL(gBrowser.currentURI)
          );
        gBrowser.addProgressListener({ onLocationChange: update });
        update();
      });

      // At the field's end the lock's panel lines up under it from the
      // right, as the panels of the buttons beside it do; Firefox opens it
      // from the left (browser-siteIdentity.js _openPopup). The panel is
      // built on first use, so it is caught as it shows.
      addEventListener("popupshowing", event => {
        if (
          event.target.id == "identity-popup" &&
          gURLBar.hasAttribute("koi-shareable")
        ) {
          event.target.moveToAnchor(
            event.target.anchorNode,
            "bottomright topright"
          );
        }
      });
    },
    { once: true }
  );

  // Two manners, once the window is up.
  addEventListener(
    "DOMContentLoaded",
    () => {
      if (!window.toolbar.visible) {
        return;
      }
      delayedStartupPromise.then(() => {
        // A load that turns into a download leaves its address in the field
        // (Firefox shows the address it set out for, and the page on screen
        // never changes), so the page stands under another address. The
        // field reverts to the page's as a download starts, unless the user
        // is typing in it. addView replays the downloads already listed,
        // which are not starting; the view goes with the window.
        const { Downloads } = ChromeUtils.importESModule(
          "resource://gre/modules/Downloads.sys.mjs"
        );
        let listening = false;
        const view = {
          onDownloadAdded() {
            if (listening && !gURLBar.focused) {
              gURLBar.handleRevert();
            }
          },
        };
        Downloads.getList(Downloads.ALL).then(list => {
          list.addView(view);
          listening = true;
          addEventListener("unload", () => list.removeView(view), {
            once: true,
          });
        });

        // The tab menu loses what needs sync or containers, the closed groups
        // (Koi saves none, so always grey) and the housekeeping items. Firefox
        // resets some of these on every open, in its own popupshowing handler,
        // which runs first.
        const menu = document.getElementById("tabContextMenu");
        menu.addEventListener("popupshowing", event => {
          if (event.target != menu) {
            return;
          }
          for (const id of [
            "context_sendTabToDevice",
            "context_sendTabToDeviceSeparator",
            "context_reopenInContainer",
            "open-tab-groups-separator-lower",
            "context_moveTabToSavedGroup",
            "context_unloadTab",
            "context_selectAllTabs",
          ]) {
            document.getElementById(id).hidden = true;
          }
        });
      });
    },
    { once: true }
  );
})();
