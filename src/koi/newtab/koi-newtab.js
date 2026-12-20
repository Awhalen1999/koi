/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* Browser-window globals (koi/ is outside eslint.config.mjs's browser-window
 * paths). */
/* global gBrowser, openTrustedLinkIn, PrivateBrowsingUtils,
   isBlankPageURL, BrowserUIUtils */

/* The empty state: chrome, not a page, shown over the page card while the
 * selected tab shows nothing, or over a side of a split view that does.
 *
 * Owns [koi-empty] on the panels of the tabs on screen that show nothing and
 * the #koi-empty-state subtree, which it puts in one of them; the look is
 * koi-newtab.css. */

(() => {
  addEventListener(
    "DOMContentLoaded",
    () => {
      // None in chromeless windows. In private ones only on a side of a
      // split view: their new tabs are about:privatebrowsing, Koi's private
      // page (src/koi/about/).
      if (!window.toolbar.visible) {
        return;
      }
      const isPrivate = PrivateBrowsingUtils.isWindowPrivate(window);

      const { PlacesUtils } = ChromeUtils.importESModule(
        "resource://gre/modules/PlacesUtils.sys.mjs"
      );

      const XHTML = "http://www.w3.org/1999/xhtml";
      const el = (tag, className) => {
        const node = document.createElementNS(XHTML, tag);
        if (className) {
          node.className = className;
        }
        return node;
      };

      // The card: mark, the ⌘L line and the pins, or on a side of a split
      // view, the open tabs to put there.
      const card = el("div");
      card.id = "koi-empty-state";

      const mark = el("img", "koi-empty-mark");
      mark.src = "chrome://browser/content/koi-common/koi-mark.svg";
      mark.alt = "";

      const line = el("div", "koi-empty-line");
      const chip = el("kbd", "koi-empty-key");
      chip.textContent = "⌘L";
      const before = el("span");
      const after = el("span");
      after.textContent = "to go anywhere";
      line.append(before, chip, after);

      const hostOf = uri => {
        try {
          return (new URL(uri).host || uri).replace(/^www\./, "");
        } catch {
          return uri;
        }
      };

      const pins = el("div", "koi-empty-pins");

      // Firefox's split view picker, the page a new side opens on.
      const PICKER = "about:opentabs";

      card.append(mark, line, pins);

      // Pins are the bookmarks toolbar folder's direct children (where the
      // star saves), capped; the rest is ⌘L's. fetch({ parentGuid }) is one
      // query over direct children (Bookmarks.sys.mjs), where
      // promiseBookmarksTree would walk every subfolder on every new tab.
      // Refetched on every reveal. A pin is a chip: the favicon and the
      // bookmark's name, or the host for one saved without a name. page-icon:
      // serves Firefox's globe for a site with no favicon in Places. On a side
      // of a split view the chips are the tabs Firefox's own picker lists
      // (opentabs-splitview.mjs) that show something, and one takes that
      // side's place.
      let revealGeneration = 0;
      async function refreshPins(tab) {
        const generation = ++revealGeneration;
        const split = tab.splitview;
        before.textContent = split
          ? "Pick a tab for this side, or press"
          : "Press";
        let items = [];
        if (split) {
          items = gBrowser.visibleTabs
            .filter(
              other => !other.pinned && !other.splitview && !showsNothing(other)
            )
            .map(other => ({
              uri: other.linkedBrowser.currentURI.spec,
              title: other.label,
              open: () => split.replaceTab(tab, other),
            }));
        } else {
          try {
            // fetch resolves to its first match; the callback sees them all.
            const children = [];
            await PlacesUtils.bookmarks.fetch(
              { parentGuid: PlacesUtils.bookmarks.toolbarGuid },
              child => children.push(child)
            );
            items = children
              // Folders and separators have no url; place: queries are not sites.
              .filter(child => child.url && child.url.protocol !== "place:")
              .slice(0, 24)
              .map(child => ({
                uri: child.url.href,
                title: child.title,
                open: event =>
                  openTrustedLinkIn(
                    child.url.href,
                    event.metaKey || event.ctrlKey ? "tab" : "current"
                  ),
              }));
          } catch {
            // Places not ready (first run): an empty row is fine.
          }
        }

        if (generation !== revealGeneration) {
          // A newer reveal is already rebuilding the rows.
          return;
        }

        pins.replaceChildren(
          ...items.map(item => {
            const pin = el("button", "koi-empty-pin");
            const name = item.title?.trim() || hostOf(item.uri);
            // The name may be cut short; the tooltip has it whole, and the
            // address.
            pin.setAttribute("tooltiptext", `${name}\n${item.uri}`);
            const icon = el("img", "koi-empty-pin-icon");
            icon.src = "page-icon:" + item.uri;
            icon.alt = "";
            const label = el("span", "koi-empty-pin-name");
            label.textContent = name;
            pin.append(icon, label);
            pin.addEventListener("click", item.open);
            return pin;
          })
        );
        // Now that they are laid out: which names are cut short, for the
        // fade (koi-newtab.css). A chip's width does not follow the window,
        // so once is enough.
        for (const label of pins.querySelectorAll(".koi-empty-pin-name")) {
          label.toggleAttribute(
            "textoverflow",
            label.scrollWidth > label.clientWidth
          );
        }
      }

      // Not tab.isEmpty, which also requires no session history, so a tab
      // navigated to about:newtab would show no card. This is the narrower
      // "shows nothing", the test browser.js uses in onLocationChange for the
      // Reload button. checkEmptyPageOrigin stops a page that navigates itself
      // to about:blank (it keeps the site's principal) from summoning the
      // pins. about:home is excluded: it loads the activity stream
      // (AboutNewTabRedirector). Firefox's split view picker counts as
      // nothing, from the moment it commits: Koi's card replaces it. With no
      // tab to offer it goes to about:newtab, which a private window's
      // isBlankPageURL does not count.
      const showsNothing = tab => {
        const browser = tab.linkedBrowser;
        const url = browser.currentURI.spec;
        return (
          url === PICKER ||
          (!tab.hasAttribute("busy") &&
            (isBlankPageURL(url) || url === "about:newtab") &&
            url !== "about:home" &&
            BrowserUIUtils.checkEmptyPageOrigin(browser))
        );
      };

      // The tabs on screen: the selected one, or both sides of its split view.
      const shown = () =>
        gBrowser.selectedTab.splitview?.tabs ?? [gBrowser.selectedTab];

      // Every side that shows nothing is marked; there is one card, on the
      // selected side when both are empty.
      let marked = [];
      let cardTab = null;
      let cardSplit = null;
      const update = () => {
        const empty = shown().filter(
          tab => showsNothing(tab) && (!isPrivate || tab.splitview)
        );
        const panels = empty.map(tab => gBrowser.getPanel(tab.linkedBrowser));
        for (const panel of marked) {
          panel.toggleAttribute("koi-empty", panels.includes(panel));
        }
        for (const panel of panels) {
          panel.toggleAttribute("koi-empty", true);
        }
        const tab = empty.includes(gBrowser.selectedTab)
          ? gBrowser.selectedTab
          : empty[0];
        if (
          tab &&
          (!marked.includes(gBrowser.getPanel(tab.linkedBrowser)) ||
            tab !== cardTab ||
            tab.splitview !== cardSplit)
        ) {
          cardTab = tab;
          cardSplit = tab.splitview;
          gBrowser.getBrowserContainer(tab.linkedBrowser).append(card);
          refreshPins(tab);
        }
        marked = panels;
      };

      const tabs = gBrowser.tabContainer;
      tabs.addEventListener("TabSelect", update);
      // Firefox shows a split view's panels on this: when one is made, a side
      // is replaced or the two swap.
      tabs.addEventListener("TabSplitViewActivate", update);
      // A settled about:blank sends no more progress events, but every busy
      // change dispatches TabAttrModified.
      tabs.addEventListener("TabAttrModified", event => {
        if (shown().includes(event.target)) {
          update();
        }
      });
      gBrowser.addTabsProgressListener({
        onLocationChange(browser) {
          if (shown().some(tab => tab.linkedBrowser === browser)) {
            update();
          }
        },
      });
      update();
    },
    { once: true }
  );
})();
