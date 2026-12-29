/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* What an agent may do in its tabs. Every command passes here first
 * (KoiAgentSteps.sys.mjs), and one that may not run is refused in words that
 * tell the agent what to do:
 *   - It reads any page it opens, but Koi asks the user once per site before
 *     it clicks or types there. The question stays up until it is answered.
 *   - A page that asks for a login is closed to it, so it cannot read what the
 *     user types, and its tab asks for attention (koi-agents.js). Looked for
 *     when the agent comes to the tab, so the tab stays closed until the agent
 *     comes back after the login, and the sign-in's own requests go unheard
 *     (KoiAgentTabs.sys.mjs). "Let Agent In" is for a page that only looks
 *     like a login.
 * Answers hold until Koi quits, the user disconnects or agents are switched
 * off (KoiAgents.sys.mjs). None of it is for pages of this Mac (localhost).
 *
 * A command is held for HOLD_MS in case the user answers at once, less than
 * the shortest wait in Mozilla's connector (5 s for a script). A script can
 * click, so it counts as clicking, except the connector's own that only read:
 * those in its two sandboxes, and READS. The limit: an agent that knows to
 * name one of those sandboxes for a script of its own is not asked about. */

import { BrowserWindowTracker } from "resource:///modules/BrowserWindowTracker.sys.mjs";
import { KoiDevMode } from "chrome://browser/content/koi-devmode/KoiDevMode.sys.mjs";
import { error } from "chrome://remote/content/shared/webdriver/Errors.sys.mjs";
import { setTimeout } from "resource://gre/modules/Timer.sys.mjs";

const HOLD_MS = 4000;
const DENY_MS = 60 * 1000;

// Commands that read a page or act in it, and those that act. The rest open,
// move between and close tabs.
const PAGE =
  /^(script|input)\.|^browsingContext\.(capture|print|locate|handle)|^WebDriver:(Accept|Dismiss|Element|Execute|Find|Get(Active|Alert|Computed|Element|Page|Shadow)|Is|Perform|Print|Send|Take)/;
const ACTS =
  /^(script|input)\.|^browsingContext\.handle|^WebDriver:(Accept|Element|Execute|Perform|Send)/;
const SANDBOXES = ["page-management", "snapshot-manager"];
const READS = [
  "el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true })",
  "document.body ? document.body.innerText : document.documentElement.innerText",
];

// Sites the agent may act on, and when the user last said no to one.
const allowed = new Set();
const denied = new Map();
// Sites whose logins the user let the agent see, and the tabs (by browser)
// that showed one when it last came to them.
const opened = new Set();
let logins = new WeakSet();
// The question on screen: its site, and the answer to come.
let question = null;

// The site a tab shows, or null for a page that is always the agent's: this
// Mac's own, a blank one.
function siteOf(browser) {
  const uri = browser?.currentURI;
  return /^https?$/.test(uri?.scheme) && !KoiDevMode.isLocal(uri)
    ? uri.hostPort
    : null;
}

function acts(name, params) {
  if (name == "browsingContext.navigate") {
    return /^\s*javascript:/i.test(params.url);
  }
  return (
    ACTS.test(name) &&
    !SANDBOXES.includes(params.target?.sandbox) &&
    !READS.includes(params.functionDeclaration ?? params.expression)
  );
}

const tabOf = browser =>
  browser.documentGlobal.gBrowser.getTabForBrowser(browser);

async function asksForLogin(browser) {
  const frames = browser.browsingContext.getAllBrowsingContextsInSubtree();
  const answers = frames.map(async frame => {
    try {
      return await frame.currentWindowGlobal
        .getActor("KoiAgentPage")
        .sendQuery("Login");
    } catch {
      // A frame that is gone, or that the actor does not run in.
      return false;
    }
  });
  return (await Promise.all(answers)).includes(true);
}

// Refuses a page that asks for a login, and has its tab say so.
async function checkLogin(site, browser) {
  const login = !opened.has(site) && (await asksForLogin(browser));
  if (login) {
    logins.add(browser);
  } else if (!logins.delete(browser)) {
    return;
  }
  const tab = tabOf(browser);
  tab.attention = login && !tab.selected;
  if (login) {
    throw new error.UnsupportedOperationError(
      "This page asks the user to sign in, so Koi keeps it closed to you until they have. Nothing was done. Ask them to sign in in Koi and tell you when they are done, then try again. If it is not a login, they can right-click the Agent folder and choose Let Agent In."
    );
  }
}

// Asks the user in the window in front, and keeps the answer.
async function ask(site, browser) {
  const answer = await BrowserWindowTracker.getTopWindow()?.gKoiAgents?.ask({
    site,
    icon: tabOf(browser)?.getAttribute("image"),
  });
  if (answer) {
    allowed.add(site);
  } else if (answer === false) {
    denied.set(site, Date.now());
  }
  if (question?.site == site) {
    question = null;
  }
  return answer;
}

export const KoiAgentGate = {
  /**
   * Returns once a command may run, or throws what to tell the agent.
   *
   * @param {string} name
   * @param {object} params
   * @param {?MozBrowser} browser The tab it is for. Not its page: a load
   *   while the command is held can replace that (bfcache).
   */
  async pass(name, params, browser) {
    const site = siteOf(browser);
    if (!site) {
      return;
    }
    // A tab's title is not kept from the agent: it lists its tabs by it.
    if (PAGE.test(name) && params.expression != "document.title") {
      await checkLogin(site, browser);
    }
    if (allowed.has(site) || !acts(name, params)) {
      return;
    }
    const refused = Date.now() - denied.get(site) < DENY_MS;
    if (!refused && question?.site != site) {
      question = { site, answer: ask(site, browser) };
    }
    const answer =
      !refused &&
      (await Promise.race([
        question.answer,
        new Promise(resolve => setTimeout(resolve, HOLD_MS)),
      ]));
    // The page may have moved on to another site meanwhile.
    if (answer && siteOf(browser) == site) {
      return;
    }
    throw new error.UnsupportedOperationError(
      answer === false
        ? `The user didn't allow you to click or type on ${site}. Nothing was done. You can still read the page. Ask them before you try again.`
        : `Koi is asking the user whether you may click and type on ${site}. Nothing was done. Wait a few seconds and try the same thing again. You can still read the page; don't look for another way.`
    );
  },

  /** @param {MozBrowser} browser */
  isAtLogin(browser) {
    return logins.has(browser);
  },

  /**
   * Opens the logins of a tab's site to the agent.
   *
   * @param {MozTabbrowserTab} tab
   */
  letIn(tab) {
    opened.add(siteOf(tab.linkedBrowser));
    tab.attention = false;
  },

  /** Forgets every answer. */
  reset() {
    opened.clear();
    logins = new WeakSet();
    allowed.clear();
    denied.clear();
    question = null;
  },
};
