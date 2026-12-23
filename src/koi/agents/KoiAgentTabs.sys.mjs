/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* The agents' folders: the tabs each agent works in, and the rule that their
 * work never changes what the user sees.
 *
 * Each agent's tabs live in a folder of its own (a Firefox tab group,
 * src/koi/folders/, whose `koi-agent` attribute holds the agent's key, named
 * and coloured after the agent: KoiAgents.sys.mjs), one per agent per
 * window, made at the end of the strip and moved like any folder: every tab
 * the agent opens, tabs those open (Firefox puts a related tab in its
 * opener's group), and any tab the user shares with it. A tab shared while
 * no agent is connected waits in a folder keyed "", which the next agent
 * let in takes. Taking a tab back ungroups it, which sets it down right
 * after the folder. A folder is never made in a private window; once its
 * agent's connector is gone, or with Allow agents off, it is released into
 * an ordinary folder. The attribute is not persisted, so after a restart a
 * folder from the last session is an ordinary one too.
 *
 * Firefox's remote code reaches tabs through a few exported objects, which
 * Koi bends here:
 *   - TabManager.isTabForSession, a hook Koi patches into Firefox
 *     (src/remote/), says yes for the session's agent's tabs only. A session
 *     lists only those (WebDriver:GetWindowHandles, browsingContext.getTree,
 *     a subscription to every tab) and gets no events, dialogs, handles or
 *     network data from the user's tabs or another agent's. Marionette finds
 *     the tab a session is on through GeckoDriver.getBrowsingContext, which
 *     asks it too: a tab that left the folder is "no such window" at once.
 *     TabManager.allTabs holds every agent's tabs.
 *   - browser.Context.switchToTab (marionette/browser.sys.mjs) with no index
 *     is how a new session takes "the current tab"; it takes one of its
 *     agent's tabs instead, opening one if the window has none.
 *   - Selecting a tab (TabManager.selectTab) and raising a window
 *     (browser.Context.focusWindow, BiDi's browsingContext.activate) do
 *     nothing: agents work in the background. geckodriver asks for focus
 *     on every switch (marionette.rs sends no focus flag), which would flip
 *     the strip through every tab on each listing.
 *   - New tabs (browser.Context.openTab, TabManager.addTab, BiDi's
 *     browsingContext.create) open in the background, in the opening
 *     session's agent's folder, never in a private window. BiDi waits for
 *     the selected tab to hide when it opens a tab in front or brings one
 *     forward, which with selection a no-op would wait forever, so create
 *     always asks for the background and activate is answered at once.
 *   - A cache bypass for the whole browser (network.setCacheBehavior with
 *     no contexts) would reach every tab the user opens after it, so it
 *     is refused: an agent bypasses the cache per tab.
 *   - browser.close would close the user's tabs and quit Koi, so it is
 *     refused too. (The connector's sessions never get there: Firefox
 *     refuses it to a Marionette session.)
 * Install also registers KoiAgentPage, the agent tabs' page helper (instant
 * scrolling, and the element an action touches).
 *
 * Installed by KoiAgents.sys.mjs, never when Koi was launched for
 * automation. koi-agents.js draws the folders' chips, menu and live dots. */

import { BrowserWindowTracker } from "resource:///modules/BrowserWindowTracker.sys.mjs";
import { PrivateBrowsingUtils } from "resource://gre/modules/PrivateBrowsingUtils.sys.mjs";
import { updateCacheBehavior } from "chrome://remote/content/shared/NetworkCacheManager.sys.mjs";
import { TabManager } from "chrome://remote/content/shared/TabManager.sys.mjs";
import { error } from "chrome://remote/content/shared/webdriver/Errors.sys.mjs";
import { WebDriverSession } from "chrome://remote/content/shared/webdriver/Session.sys.mjs";
import { windowManager } from "chrome://remote/content/shared/WindowManager.sys.mjs";
import { browser } from "chrome://remote/content/marionette/browser.sys.mjs";
import { GeckoDriver } from "chrome://remote/content/marionette/driver.sys.mjs";

const ATTR = "koi-agent";

// How each agent's folders look, by key (KoiAgents.sys.mjs).
const looks = new Map([["", { name: "Agent", color: "blue" }]]);

export const KoiAgentTabs = {
  /**
   * A window's agent folders: an agent's, or with no key every agent's. A
   * null key is no agent's.
   *
   * @param {ChromeWindow} win
   * @param {string|null} [key]
   * @returns {MozTabbrowserTabGroup[]}
   */
  groups(win, key) {
    return (
      win.gBrowser
        ?.getAllTabGroups()
        .filter(
          group =>
            group.hasAttribute(ATTR) &&
            (key === undefined || group.getAttribute(ATTR) === key)
        ) ?? []
    );
  },

  /**
   * A window's folder of an agent, or with no key its first agent folder.
   *
   * @param {ChromeWindow} win
   * @param {string|null} [key]
   * @returns {MozTabbrowserTabGroup|undefined}
   */
  group(win, key) {
    return this.groups(win, key)[0];
  },

  /**
   * The agent whose folder a tab is in.
   *
   * @param {MozTabbrowserTab} [tab]
   * @returns {string|null}
   */
  keyOf(tab) {
    return tab?.group?.getAttribute(ATTR) ?? null;
  },

  /**
   * Whether a tab is in an agent's folder: that agent's, or with no key any.
   *
   * @param {MozTabbrowserTab} [tab]
   * @param {string|null} [key]
   */
  is(tab, key) {
    const own = this.keyOf(tab);
    return own !== null && (key === undefined || own === key);
  },

  /**
   * Shares a tab with an agent (moves it into the agent's folder, making the
   * folder if the window has none), or with a null key takes it back.
   *
   * @param {MozTabbrowserTab} tab
   * @param {string|null} key
   */
  share(tab, key) {
    const win = tab.documentGlobal;
    const { gBrowser } = win;
    if (key === null) {
      if (this.is(tab)) {
        gBrowser.ungroupTab(tab);
      }
      return;
    }
    // Never in a private window: an agent sees every window's folder.
    if (PrivateBrowsingUtils.isWindowPrivate(win)) {
      return;
    }
    // A pinned tab cannot be grouped (Tabbrowser.sys.mjs).
    if (tab.pinned) {
      gBrowser.unpinTab(tab);
    }
    const group = this.group(win, key);
    if (group) {
      gBrowser.moveTabToExistingGroup(tab, group);
    } else {
      const { name, color } = looks.get(key) ?? looks.get("");
      gBrowser
        .addTabGroup([tab], { label: name, color })
        .setAttribute(ATTR, key);
      // Firefox announces the folder before it is the agent's.
      Services.obs.notifyObservers(null, "koi-agents");
    }
  },

  /**
   * An agent's tabs across windows, or with no key every agent's; one being
   * closed is already gone.
   *
   * @param {string|null} [key]
   * @returns {MozTabbrowserTab[]}
   */
  tabsOf(key) {
    return windowManager.windows.flatMap(win =>
      this.groups(win, key).flatMap(group =>
        group.tabs.filter(tab => !tab.closing)
      )
    );
  },

  /**
   * Opens a tab in an agent's folder in a window, in the background. Never
   * in a private window: the frontmost normal one takes it.
   *
   * @param {ChromeWindow} win
   * @param {string|null} key
   */
  open(win, key) {
    if (PrivateBrowsingUtils.isWindowPrivate(win)) {
      win = BrowserWindowTracker.getTopWindow({ private: false });
      if (!win) {
        throw new Error("No window to open an agent tab in");
      }
    }
    const tab = win.gBrowser.addTab("about:blank", {
      skipAnimation: true,
      relatedToCurrent: false,
      tabGroup: this.group(win, key),
      triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
    });
    if (!tab.group) {
      this.share(tab, key);
    }
    return tab;
  },

  /**
   * Closes an agent's tabs.
   *
   * @param {string} key
   */
  closeAll(key) {
    return Promise.all(this.tabsOf(key).map(tab => TabManager.removeTab(tab)));
  },

  /**
   * Names and colours an agent's folders, those open and those made later.
   *
   * @param {string} key
   * @param {string} name
   * @param {string} color A tab group colour.
   */
  rename(key, name, color) {
    looks.set(key, { name, color });
    for (const win of windowManager.windows) {
      for (const group of this.groups(win, key)) {
        group.label = name;
        group.color = color;
      }
    }
  },

  /**
   * Lets an agent's folders go, or with no key every agent's: ordinary
   * folders from here on.
   *
   * @param {string} [key]
   */
  release(key) {
    for (const win of windowManager.windows) {
      for (const group of this.groups(win, key)) {
        group.removeAttribute(ATTR);
        group.removeAttribute("koi-live");
        // Firefox resets a cache bypass on agent tabs only
        // (NetworkCacheManager.sys.mjs cleanup), so a released tab keeps it.
        updateCacheBehavior(
          "default",
          group.tabs.map(tab => tab.linkedBrowser.browsingContext)
        );
      }
    }
  },

  /**
   * @param {function(WebDriverSession=): (string|null)} sessionKey The key of
   *   a session's agent, or null (KoiAgents.sys.mjs).
   */
  install(sessionKey) {
    // What install bends: if a Firefox update renamed one, its rule would
    // be gone without a word, so install refuses first, changing nothing.
    for (const [owner, ...names] of [
      [TabManager, "allTabs", "addTab", "selectTab"],
      [WebDriverSession.prototype, "execute"],
      [browser.Context.prototype, "switchToTab", "openTab", "focusWindow"],
      [GeckoDriver.prototype, "getBrowsingContext"],
    ]) {
      const gone = names.find(name => !(name in owner));
      if (gone) {
        throw new Error(`Agent folders need Firefox's ${gone}, which is gone`);
      }
    }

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

    Object.defineProperty(TabManager, "allTabs", { get: () => this.tabsOf() });
    // Only its own agent's: a session of no agent reaches no tab.
    TabManager.isTabForSession = (tab, session) => {
      const key = sessionKey(session);
      return key !== null && this.keyOf(tab) === key;
    };

    const { addTab } = TabManager;
    TabManager.addTab = async function (options = {}) {
      const key = sessionKey(options.session);
      const win = options.referenceTab
        ? TabManager.getWindowForTab(options.referenceTab)
        : (options.window ?? Services.wm.getMostRecentBrowserWindow());
      if (PrivateBrowsingUtils.isWindowPrivate(win)) {
        return KoiAgentTabs.open(win, key);
      }
      const tab = await addTab.call(this, options);
      if (!KoiAgentTabs.is(tab, key)) {
        KoiAgentTabs.share(tab, key);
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
      if (module == "browser" && command == "close") {
        return Promise.reject(
          new error.UnsupportedOperationError("Koi stays open for the user")
        );
      }
      return execute.call(this, module, command, params);
    };

    const { prototype } = browser.Context;
    const { switchToTab } = prototype;
    prototype.switchToTab = function (index, window = this.window) {
      if (index === undefined && TabManager.getTabBrowser(window)?.tabs) {
        const key = sessionKey(this.driver.currentSession);
        const tab =
          KoiAgentTabs.group(window, key)?.tabs[0] ??
          KoiAgentTabs.open(window, key);
        window = tab.documentGlobal;
        index = TabManager.getTabsForWindow(window).indexOf(tab);
      }
      return switchToTab.call(this, index, window, false);
    };
    prototype.openTab = async function () {
      return KoiAgentTabs.open(
        this.window,
        sessionKey(this.driver.currentSession)
      );
    };
    prototype.focusWindow = async () => {};

    const { getBrowsingContext } = GeckoDriver.prototype;
    GeckoDriver.prototype.getBrowsingContext = function (options = {}) {
      const context = getBrowsingContext.call(this, options);
      if (
        context &&
        (options.context ?? this.context) == "content" &&
        !TabManager.isBrowsingContextForSession(context, this.currentSession)
      ) {
        throw new error.NoSuchWindowError(
          "The current window is out of the session's reach"
        );
      }
      return context;
    };
  },
};
