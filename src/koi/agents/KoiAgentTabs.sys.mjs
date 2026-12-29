/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* The agent's folder: the tabs an agent works in, and the rule that its work
 * never changes what the user sees.
 *
 * The agent's tabs live in a folder of their own (a Firefox tab group,
 * src/koi/folders/, carrying the `koi-agent` attribute), one per window,
 * made at the end of the strip and moved like any folder: every tab the
 * agent opens, tabs those open (Firefox puts a related tab in its opener's
 * group), and any tab the user shares. Taking a tab back ungroups it, which
 * sets it down right after the folder. The folder is never made in a
 * private window; with agents switched off it is released into an ordinary
 * folder. The attribute is not persisted, so after a restart a folder from
 * the last session is an ordinary one too.
 *
 * Firefox's remote code reaches tabs through a few exported objects, which
 * Koi bends here with no patch:
 *   - TabManager.allTabs (TabManager.sys.mjs) is what the agent lists
 *     (WebDriver:GetWindowHandles, browsingContext.getTree) and what BiDi
 *     events are gathered from, so it holds the folder's tabs only. The
 *     network and the console come from every tab all the same
 *     (webdriver/Session.sys.mjs), so the user's are dropped there, with
 *     those of a tab at a login (KoiAgentGate.sys.mjs).
 *   - browser.Context.switchToTab (marionette/browser.sys.mjs) with no index
 *     is how a new session takes "the current tab"; it takes the tab the
 *     agent was last on instead, in whichever window that is, or opens one if
 *     there is no agent tab. The connector lets go of Koi after 5 quiet
 *     minutes (KoiAgents.sys.mjs, SERVER), so an agent can come back
 *     mid-task. They never say who they are: with two at work, one can come
 *     back to the other's tab.
 *   - GeckoDriver.setWindowHandle (marionette/driver.sys.mjs), asked for a tab
 *     in a window this session has not been in, takes the tab on show there
 *     whichever was asked for. Asked again it takes the right one.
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
 * A workspace, not a lock: a tab's handle still reaches it. Install also
 * registers KoiAgentPage, the agent tabs' page helper (instant scrolling,
 * the element an action touches, whether the page asks for a login).
 *
 * Installed by KoiAgents.sys.mjs, never when Koi was launched for
 * automation. koi-agents.js draws the folder's chip, menu and live dot. */

import { BrowserWindowTracker } from "resource:///modules/BrowserWindowTracker.sys.mjs";
import { KoiAgentGate } from "chrome://browser/content/koi-agents/KoiAgentGate.sys.mjs";
import { NavigableManager } from "chrome://remote/content/shared/NavigableManager.sys.mjs";
import { PrivateBrowsingUtils } from "resource://gre/modules/PrivateBrowsingUtils.sys.mjs";
import { TabManager } from "chrome://remote/content/shared/TabManager.sys.mjs";
import { WebDriverSession } from "chrome://remote/content/shared/webdriver/Session.sys.mjs";
import { windowManager } from "chrome://remote/content/shared/WindowManager.sys.mjs";
import { browser } from "chrome://remote/content/marionette/browser.sys.mjs";
import { GeckoDriver } from "chrome://remote/content/marionette/driver.sys.mjs";

const ATTR = "koi-agent";

const LABEL = "Agent";
const isPassword = ({ value }) => /^basic /i.test(value.value);

// The tab the agent was last on, by the key it keeps for life.
let lastKey = null;

export const KoiAgentTabs = {
  /**
   * The window's agent folder, if it has one.
   *
   * @param {ChromeWindow} win
   * @returns {MozTabbrowserTabGroup|undefined}
   */
  group(win) {
    return win.gBrowser?.tabGroups?.find(g => g.hasAttribute(ATTR));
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
          .addTabGroup([tab], { label: LABEL, color: "blue" })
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

  /** Lets every agent folder go: an ordinary folder from here on. */
  release() {
    for (const win of windowManager.windows) {
      const group = this.group(win);
      if (group) {
        group.label = LABEL;
        for (const attribute of [ATTR, "koi-live", "koi-needs-user"]) {
          group.removeAttribute(attribute);
        }
      }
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
      allFrames: true,
      messageManagerGroups: ["browsers"],
      // Web pages run in untrusted processes, which only admit actors that
      // say so (JSActorService.cpp). This one only answers Koi: it makes
      // scrolls instant when told, names the element under a point or finds a
      // login when asked, and sends nothing on its own.
      safeForUntrustedWebProcess: true,
    });

    Object.defineProperty(TabManager, "allTabs", { get: () => this.all });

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
      return execute.call(this, module, command, params);
    };

    const { _onMessageHandlerProtocolEvent: send } = WebDriverSession.prototype;
    WebDriverSession.prototype._onMessageHandlerProtocolEvent = function (
      name,
      event
    ) {
      if (/^(network|log)\./.test(event.name)) {
        const id = event.data.context ?? event.data.source?.context;
        const page =
          NavigableManager.getBrowsingContextById(id)?.top.embedderElement;
        const tab = page?.documentGlobal.gBrowser?.getTabForBrowser(page);
        if (!KoiAgentTabs.is(tab) || KoiAgentGate.isAtLogin(page)) {
          return;
        }
        // The password typed into Firefox's own dialog goes with every request.
        const headers = event.data.request?.headers ?? [];
        for (const { value } of headers.filter(isPassword)) {
          value.value = "(hidden by Koi)";
        }
      }
      send.call(this, name, event);
    };

    const { prototype } = browser.Context;
    const { switchToTab } = prototype;
    prototype.switchToTab = async function (index, window = this.window) {
      if (index === undefined && TabManager.getTabBrowser(window)?.tabs) {
        const { all } = KoiAgentTabs;
        const tab =
          all.find(({ permanentKey }) => permanentKey == lastKey) ??
          all[0] ??
          KoiAgentTabs.open(window);
        window = tab.documentGlobal;
        index = TabManager.getTabsForWindow(window).indexOf(tab);
      }
      const tab = await switchToTab.call(this, index, window, false);
      lastKey = tab?.permanentKey;
      return tab;
    };
    prototype.openTab = async function () {
      return KoiAgentTabs.open(this.window);
    };
    prototype.focusWindow = async () => {};

    const { setWindowHandle } = GeckoDriver.prototype;
    GeckoDriver.prototype.setWindowHandle = async function (...asked) {
      await setWindowHandle.apply(this, asked);
      await setWindowHandle.apply(this, asked);
    };
  },
};
