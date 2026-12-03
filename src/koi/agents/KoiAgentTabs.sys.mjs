/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* The agent's folder: the tabs an agent works in, and the rule that its work
 * never changes what the user sees.
 *
 * The agent's tabs live in a folder of their own (a Firefox tab group,
 * src/koi/folders/, carrying the `koi-agent` attribute, named after the
 * agent let in last: KoiAgents.sys.mjs), one per window,
 * made at the end of the strip and moved like any folder: every tab the
 * agent opens, tabs those open (Firefox puts a related tab in its opener's
 * group), and any tab the user shares. Taking a tab back ungroups it, which
 * sets it down right after the folder. The folder is never made in a
 * private window; with Allow agents off it is released into an ordinary
 * folder. The attribute is not persisted, so after a restart a folder from
 * the last session is an ordinary one too.
 *
 * Firefox's remote code reaches tabs through a few exported objects, which
 * Koi bends here:
 *   - TabManager.allTabs (TabManager.sys.mjs) is what the agent lists
 *     (WebDriver:GetWindowHandles, browsingContext.getTree), so it holds the
 *     folder's tabs only.
 *   - TabManager.isTabForSession, a hook Koi patches into Firefox
 *     (src/remote/), says yes for the folder's tabs only: a session gets no
 *     events, dialogs, handles or network data from the user's tabs.
 *   - browser.Context.switchToTab (marionette/browser.sys.mjs) with no index
 *     is how a new session takes "the current tab"; it takes an agent tab
 *     instead, opening one if the window has none.
 *   - Selecting a tab (TabManager.selectTab) and raising a window
 *     (browser.Context.focusWindow, BiDi's browsingContext.activate) do
 *     nothing: the agent works in the background. geckodriver asks for focus
 *     on every switch (marionette.rs sends no focus flag), which would flip
 *     the strip through every tab on each listing.
 *   - New tabs (browser.Context.openTab, TabManager.addTab, BiDi's
 *     browsingContext.create) open in the background, in the folder, never
 *     in a private window. BiDi waits for the selected tab to hide when it
 *     opens a tab in front or brings one forward, which with selection a
 *     no-op would wait forever, so create always asks for the background
 *     and activate is answered at once.
 *   - A cache bypass for the whole browser (network.setCacheBehavior with
 *     no contexts) would reach every tab the user opens after it, so it
 *     is refused: an agent bypasses the cache per tab.
 * Install also registers KoiAgentPage, the agent tabs' page helper (instant
 * scrolling, and the element an action touches).
 *
 * Installed by KoiAgents.sys.mjs, never when Koi was launched for
 * automation. koi-agents.js draws the folder's chip, menu and live dot. */

import { BrowserWindowTracker } from "resource:///modules/BrowserWindowTracker.sys.mjs";
import { PrivateBrowsingUtils } from "resource://gre/modules/PrivateBrowsingUtils.sys.mjs";
import { TabManager } from "chrome://remote/content/shared/TabManager.sys.mjs";
import { error } from "chrome://remote/content/shared/webdriver/Errors.sys.mjs";
import { WebDriverSession } from "chrome://remote/content/shared/webdriver/Session.sys.mjs";
import { windowManager } from "chrome://remote/content/shared/WindowManager.sys.mjs";
import { browser } from "chrome://remote/content/marionette/browser.sys.mjs";

const ATTR = "koi-agent";

// The folders' name: the agent's (KoiAgents.sys.mjs).
let label = "Agent";

export const KoiAgentTabs = {
  /**
   * The window's agent folder, if it has one.
   *
   * @param {ChromeWindow} win
   * @returns {MozTabbrowserTabGroup|undefined}
   */
  group(win) {
    return win.gBrowser?.getAllTabGroups().find(g => g.hasAttribute(ATTR));
  },

  /** @param {MozTabbrowserTab} [tab] */
  is(tab) {
    return !!tab?.group?.hasAttribute(ATTR);
  },

  /**
   * Shares a tab with the agent (moves it into the folder, making the folder
   * if the window has none), or takes it back.
   *
   * @param {MozTabbrowserTab} tab
   * @param {boolean} [on]
   */
  share(tab, on = true) {
    const win = tab.documentGlobal;
    // Never in a private window: the agent sees every window's folder.
    if (on && PrivateBrowsingUtils.isWindowPrivate(win)) {
      return;
    }
    const { gBrowser } = win;
    const group = this.group(win);
    if (on) {
      // A pinned tab cannot be grouped (Tabbrowser.sys.mjs).
      if (tab.pinned) {
        gBrowser.unpinTab(tab);
      }
      if (group) {
        gBrowser.moveTabToExistingGroup(tab, group);
      } else {
        gBrowser
          .addTabGroup([tab], { label, color: "blue" })
          .setAttribute(ATTR, "");
        // Firefox announces the folder before it is the agent's.
        Services.obs.notifyObservers(null, "koi-agents");
      }
    } else if (this.is(tab)) {
      gBrowser.ungroupTab(tab);
    }
  },

  /** The agent's tabs, across windows; one being closed is already gone. */
  get all() {
    return windowManager.windows.flatMap(
      win => this.group(win)?.tabs.filter(tab => !tab.closing) ?? []
    );
  },

  /**
   * Opens an agent tab in a window's folder, in the background. Never in a
   * private window: the frontmost normal one takes it.
   *
   * @param {ChromeWindow} win
   */
  open(win) {
    if (PrivateBrowsingUtils.isWindowPrivate(win)) {
      win = BrowserWindowTracker.getTopWindow({ private: false });
      if (!win) {
        throw new Error("No window to open an agent tab in");
      }
    }
    const tab = win.gBrowser.addTab("about:blank", {
      skipAnimation: true,
      relatedToCurrent: false,
      tabGroup: this.group(win),
      triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
    });
    if (!tab.group) {
      this.share(tab);
    }
    return tab;
  },

  closeAll() {
    return Promise.all(this.all.map(tab => TabManager.removeTab(tab)));
  },

  /**
   * Names the agent folders after the agent let in, and those made later.
   *
   * @param {string} name
   */
  rename(name) {
    label = name;
    for (const win of windowManager.windows) {
      const group = this.group(win);
      if (group) {
        group.label = name;
      }
    }
  },

  /** Lets every agent folder go: an ordinary folder from here on. */
  release() {
    for (const win of windowManager.windows) {
      const group = this.group(win);
      group?.removeAttribute(ATTR);
      group?.removeAttribute("koi-live");
    }
  },

  install() {
    ChromeUtils.registerWindowActor("KoiAgentPage", {
      parent: {
        esModuleURI: "chrome://browser/content/koi-agents/KoiAgentPage.sys.mjs",
      },
      child: {
        esModuleURI: "chrome://browser/content/koi-agents/KoiAgentPage.sys.mjs",
      },
      messageManagerGroups: ["browsers"],
      // Web pages run in untrusted processes, which only admit actors that
      // say so (JSActorService.cpp). This one only answers Koi: it makes
      // scrolls instant when told, names the element under a point when
      // asked, and sends nothing on its own.
      safeForUntrustedWebProcess: true,
    });

    Object.defineProperty(TabManager, "allTabs", { get: () => this.all });
    TabManager.isTabForSession = tab => this.is(tab);

    const { addTab } = TabManager;
    TabManager.addTab = async function (options = {}) {
      const win = options.referenceTab
        ? TabManager.getWindowForTab(options.referenceTab)
        : (options.window ?? Services.wm.getMostRecentBrowserWindow());
      if (PrivateBrowsingUtils.isWindowPrivate(win)) {
        return KoiAgentTabs.open(win);
      }
      const tab = await addTab.call(this, options);
      if (!KoiAgentTabs.is(tab)) {
        KoiAgentTabs.share(tab);
      }
      return tab;
    };
    TabManager.selectTab = async () => {};

    const { execute } = WebDriverSession.prototype;
    WebDriverSession.prototype.execute = function (module, command, params) {
      if (module == "browsingContext" && command == "activate") {
        return Promise.resolve();
      }
      if (module == "browsingContext" && command == "create") {
        params = { ...params, background: true };
      }
      if (
        module == "network" &&
        command == "setCacheBehavior" &&
        !params.contexts
      ) {
        return Promise.reject(
          new error.UnsupportedOperationError("Koi bypasses the cache per tab")
        );
      }
      return execute.call(this, module, command, params);
    };

    const { prototype } = browser.Context;
    const { switchToTab } = prototype;
    prototype.switchToTab = function (index, window = this.window) {
      if (index === undefined && TabManager.getTabBrowser(window)?.tabs) {
        const tab =
          KoiAgentTabs.group(window)?.tabs[0] ?? KoiAgentTabs.open(window);
        window = tab.documentGlobal;
        index = TabManager.getTabsForWindow(window).indexOf(tab);
      }
      return switchToTab.call(this, index, window, false);
    };
    prototype.openTab = async function () {
      return KoiAgentTabs.open(this.window);
    };
    prototype.focusWindow = async () => {};
  },
};
