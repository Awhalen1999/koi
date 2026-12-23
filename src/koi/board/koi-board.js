/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* Browser-window globals (koi/ is outside eslint.config.mjs's browser-window
 * paths). */
/* global gBrowser, PageThumbs, ShortcutUtils */

/* The board (⇧⌘E): every tab as a card, over the whole window, with a search.
 * [koi-board-open] on the root shows it and hides the page and the rows
 * (koi-board.css). The search keeps the keyboard throughout: typing filters
 * the cards, and the arrows move the pick, the card Return opens.
 *
 * Cards are built on open, kept in step with the strip while it shows, and
 * torn down on close; the tab listeners exist only while it shows.
 * Thumbnails come from Firefox's tab preview capture
 * (PageThumbs.captureTabPreviewThumbnail); a pending, blank or refused tab
 * keeps the glass fallback. */

(() => {
  addEventListener(
    "DOMContentLoaded",
    () => {
      // Popups and other chromeless windows have no board.
      if (!window.toolbar.visible) {
        return;
      }

      const XHTML = "http://www.w3.org/1999/xhtml";
      const el = (tag, className) => {
        const node = document.createElementNS(XHTML, tag);
        if (className) {
          node.className = className;
        }
        return node;
      };

      // A card's icon is the strip's: the mark for the empty tab (Firefox
      // gives it the branding raster, koi-chrome.css), the globe for a page
      // with no favicon.
      const MARK = "chrome://browser/content/koi-common/koi-mark.svg";
      const DEFAULT_FAVICON = "chrome://browser/content/koi-icons/globe.svg";
      const NEWTAB_FAVICON = "chrome://branding/content/icon32.png";
      const favicon = tab => {
        if (!tab.image) {
          return DEFAULT_FAVICON;
        }
        return tab.image == NEWTAB_FAVICON ? MARK : tab.image;
      };

      const surface = el("div");
      surface.id = "koi-board";
      surface.setAttribute("role", "dialog");
      surface.setAttribute("aria-modal", "true");
      surface.setAttribute("aria-label", "Board");
      const search = el("input", "koi-board-search");
      search.placeholder = "Search tabs";
      const grid = el("div", "koi-board-grid");
      surface.append(search, grid);
      document.body.append(surface);

      let open = false;
      let closingCard = false;

      // Thumbnails --------------------------------------------------------
      // 16:10, the card's thumb (koi-board.css).
      const THUMB_W = 400;
      const THUMB_H = 250;

      // Each capture is a paint request to a content process, so they run a
      // few at a time. Closing empties the queue, a tab closed while queued
      // is skipped, and a card dropped mid-capture is checked on resolve.
      // Not before capturing: cardFor() queues the capture before the card
      // is in the grid, so the thumb is never connected yet.
      const CAPTURES_AT_ONCE = 4;
      const captureQueue = [];
      let capturesRunning = 0;

      const pumpCaptures = () => {
        while (capturesRunning < CAPTURES_AT_ONCE && captureQueue.length) {
          const { tab, thumb } = captureQueue.shift();
          const browser = tab.linkedBrowser;
          if (!browser?.browsingContext?.currentWindowGlobal) {
            continue;
          }
          const canvas = el("canvas");
          canvas.width = THUMB_W * devicePixelRatio;
          canvas.height = THUMB_H * devicePixelRatio;
          capturesRunning++;
          PageThumbs.captureTabPreviewThumbnail(browser, canvas)
            .then(
              // False when the browser went away before drawing.
              drawn => drawn && thumb.isConnected && thumb.append(canvas),
              // The glass fallback stays; log why.
              error =>
                console.warn("koi-board: thumbnail capture failed", error)
            )
            .finally(() => {
              capturesRunning--;
              pumpCaptures();
            });
        }
      };

      const requestThumbnail = (tab, thumb) => {
        if (tab.hasAttribute("pending") || tab.isEmpty) {
          return; // Nothing to capture; the glass fallback stays.
        }
        captureQueue.push({ tab, thumb });
        pumpCaptures();
      };

      // Cards -------------------------------------------------------------

      const cardFor = tab => {
        const card = el("div", "koi-card");
        card.setAttribute("role", "button");
        card.koiTab = tab;

        const header = el("div", "koi-card-header");
        const icon = el("img", "koi-card-icon");
        icon.alt = "";
        const label = el("span", "koi-card-label");
        const close = el("button", "koi-card-close");
        close.setAttribute("aria-label", "Close tab");

        // Shown while the tab plays or is muted; a click toggles mute, as
        // the strip's speaker does.
        const audio = el("button", "koi-card-audio");
        audio.addEventListener("click", () => tab.toggleMuteAudio());
        header.append(icon, label, audio);

        // Redrawn when the tab's selection, title, favicon or audio changes
        // (onTabAttrModified).
        const redraw = () => {
          card.classList.toggle("koi-card-current", tab.selected);
          const image = favicon(tab);
          if (icon.src !== image) {
            icon.src = image; // Re-setting a data: src would re-decode it.
          }
          label.textContent = tab.label;
          const muted = tab.hasAttribute("muted");
          audio.classList.toggle("playing", tab.hasAttribute("soundplaying"));
          audio.classList.toggle("muted", muted);
          audio.setAttribute("aria-label", muted ? "Unmute tab" : "Mute tab");
        };
        redraw();
        card.koiRedraw = redraw;

        const thumb = el("div", "koi-card-thumb");
        card.append(thumb, header, close);
        requestThumbnail(tab, thumb);

        card.addEventListener("click", event => {
          if (event.target === audio) {
            return; // The badge's own listener toggles mute.
          }
          if (event.target === close) {
            closingCard = true;
            gBrowser.removeTab(tab, { animate: false });
            closingCard = false;
            return; // TabClose reconciles the grid.
          }
          gBrowser.selectedTab = tab;
          // Selecting the current tab fires no TabSelect, so close here too;
          // closing twice is harmless.
          closeSurface();
        });
        return card;
      };

      const cardOf = tab =>
        [...grid.children].find(card => card.koiTab === tab);

      const shownCards = () => [...grid.children].filter(card => !card.hidden);

      let picked = null;
      const pick = card => {
        picked?.classList.remove("koi-card-picked");
        picked = card;
        picked?.classList.add("koi-card-picked");
        picked?.scrollIntoView({ block: "nearest" });
        search.ariaActiveDescendantElement = picked;
      };

      // A tab matches by its title or its site.
      const filter = () => {
        const query = search.value.trim().toLowerCase();
        for (const card of grid.children) {
          const { label, linkedBrowser } = card.koiTab;
          const { host } = new URL(linkedBrowser.currentURI.displaySpec);
          card.hidden = !`${label} ${host}`.toLowerCase().includes(query);
        }
      };

      search.addEventListener("input", () => {
        filter();
        pick(
          search.value.trim() ? shownCards()[0] : cardOf(gBrowser.selectedTab)
        );
      });

      // Every tab, folders flattened: Firefox's visibleTabs leaves out the
      // tabs of a closed folder.
      const boardTabs = () =>
        gBrowser.tabs.filter(tab => !tab.hidden && !tab.closing);

      // The strip changed shape (a tab opened, closed, moved, hidden or
      // shown): surviving cards keep their thumbnails, new ones are built,
      // and the strip's order applies.
      const reconcile = () => {
        const cards = new Map(
          [...grid.children].map(card => [card.koiTab, card])
        );
        const next = boardTabs().map(tab => cards.get(tab) ?? cardFor(tab));
        if (!next.length) {
          closeSurface();
          return;
        }
        const index = shownCards().indexOf(picked);
        grid.replaceChildren(...next);
        filter();
        if (!picked?.isConnected) {
          pick(shownCards().at(index) ?? shownCards().at(-1));
        }
      };

      const REDRAWN = ["selected", "label", "image", "soundplaying", "muted"];
      const onTabAttrModified = event => {
        if (event.detail.changed.some(attr => REDRAWN.includes(attr))) {
          cardOf(event.target)?.koiRedraw();
        }
      };

      // Any tab switch (a card, ⌘1, another caller) dismisses the surface,
      // except the one closing the current card makes.
      const onTabSelect = () => {
        if (!closingCard) {
          closeSurface();
        }
      };

      // Bound only while the surface shows.
      const tabListeners = [
        ["TabOpen", reconcile],
        ["TabClose", reconcile],
        ["TabMove", reconcile],
        ["TabHide", reconcile],
        ["TabShow", reconcile],
        ["TabSelect", onTabSelect],
        ["TabAttrModified", onTabAttrModified],
      ];

      const setOpen = value => {
        open = value;
        document.documentElement.toggleAttribute("koi-board-open", open);
        boardButton.toggleAttribute("open", open);
      };

      const toggleSurface = () => {
        if (open) {
          closeSurface();
          return;
        }
        grid.replaceChildren(...boardTabs().map(cardFor));
        for (const [type, listener] of tabListeners) {
          gBrowser.tabContainer.addEventListener(type, listener);
        }
        setOpen(true);
        search.value = "";
        search.focus();
        pick(cardOf(gBrowser.selectedTab));
      };

      // Focus returns to the page on close, unless the user moved it
      // elsewhere (the focusout handler).
      const closeSurface = ({ restoreFocus = true } = {}) => {
        if (!open) {
          return;
        }
        // The cards stay until the leave has faded them (below).
        setOpen(false);
        captureQueue.length = 0;
        for (const [type, listener] of tabListeners) {
          gBrowser.tabContainer.removeEventListener(type, listener);
        }
        if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
          grid.replaceChildren();
        }
        if (restoreFocus) {
          gBrowser.selectedBrowser?.focus();
        }
      };

      // The leave has faded the cards: they go, with their thumbnails.
      // Reduced motion has no transition to wait for (closeSurface).
      surface.addEventListener("transitionend", event => {
        if (
          !open &&
          event.target == surface &&
          event.propertyName == "visibility"
        ) {
          grid.replaceChildren();
        }
      });

      // A click between the cards dismisses.
      grid.addEventListener("click", event => {
        if (event.target === grid) {
          closeSurface();
        }
      });

      // The mouse never takes the keyboard from the search.
      grid.addEventListener("mousedown", event => event.preventDefault());

      // Focus moving somewhere real (the address field, the find bar)
      // dismisses and stays there. A tab switch landing late only blurs the
      // search (_adjustFocusBeforeTabSwitch, Tabbrowser.sys.mjs), so it takes
      // focus back. A window losing focus is neither.
      search.addEventListener("focusout", event => {
        if (!open) {
          return;
        }
        if (event.relatedTarget) {
          closeSurface({ restoreFocus: false });
        } else if (document.activeElement === document.body) {
          search.focus();
        }
      });

      // The page on screen is asking something (SubDialog.sys.mjs), behind the
      // board: make way.
      addEventListener("dialogopen", () => {
        if (gBrowser.selectedBrowser.hasAttribute("tabDialogShowing")) {
          closeSurface({ restoreFocus: false });
        }
      });

      // Up and down move by rendered row; Tab moves as the arrows do. With a
      // modifier they are Firefox's (⌃Tab, ⌥⌘→) or the text's (⌘←).
      search.addEventListener("keydown", event => {
        if (event.ctrlKey || event.altKey || event.metaKey) {
          return;
        }
        const cards = shownCards();
        const columns = cards.filter(
          card => card.offsetTop === cards[0].offsetTop
        ).length;
        const step = {
          ArrowRight: 1,
          ArrowLeft: -1,
          ArrowDown: columns,
          ArrowUp: -columns,
          Tab: event.shiftKey ? -1 : 1,
        }[event.key];
        if (step) {
          const index = cards.indexOf(picked) + step;
          pick(cards[Math.max(0, Math.min(cards.length - 1, index))]);
        } else if (event.key === "Enter") {
          picked?.click();
        } else if (event.key === "Escape") {
          closeSurface();
        } else {
          return;
        }
        event.preventDefault();
      });

      // A XUL <key> in Koi's own keyset, as WebExtensions add theirs
      // (ExtensionShortcuts.sys.mjs). Not `reserved`: the page sees the
      // keystroke first unless the user denied the site shortcut overrides.
      // ⇧⌘E, a letter on purpose: on macOS Firefox maps ⌘{ and ⌘} to tab
      // switching by charCode (ShortcutUtils.getSystemActionForEvent), and ⇧⌘
      // with punctuation varies by keyboard layout (⇧⌘\ can read as
      // previous-tab). Since 161 Firefox gives ⇧⌘E on macOS to Extensions and
      // Themes (browserSets.ftl, addons-shortcut-2), and its mainKeyset comes
      // first, so that key goes; Add-ons keeps its menu items.
      document.getElementById("key_openAddons")?.remove();
      const key = document.createXULElement("key");
      key.id = "key_koiBoard";
      key.setAttribute("key", "E");
      key.setAttribute("modifiers", "accel,shift");
      key.addEventListener("command", toggleSurface);
      const keyset = document.createXULElement("keyset");
      keyset.append(key);
      document.documentElement.append(keyset);

      // The tab row's leading button. skipintoolbarset keeps CustomizableUI
      // from managing it; koi-chrome.css places it.
      const boardButton = document.createXULElement("toolbarbutton");
      boardButton.id = "koi-board-button";
      boardButton.className = "toolbarbutton-1 chromeclass-toolbar-additional";
      boardButton.setAttribute("skipintoolbarset", "true");
      boardButton.setAttribute(
        "image",
        "chrome://browser/content/koi-icons/square-grid-2x2.svg"
      );
      boardButton.setAttribute(
        "tooltiptext",
        `Board (${ShortcutUtils.prettifyShortcut(key)})`
      );
      boardButton.addEventListener("command", toggleSurface);
      gBrowser.tabContainer.before(boardButton);
    },
    { once: true }
  );
})();
