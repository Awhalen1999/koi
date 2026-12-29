/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* The agent's tabs, page side: instant scrolling, the element an action
 * touches, and whether the page asks for a login.
 *
 * Firefox hands a page's smooth scrolls to the compositor
 * (ScrollContainerFrame.cpp, ScrollToImpl), which only animates the tab on
 * screen, so in a background tab a smooth scroll never moves: a nav link
 * updates the address and the page stays at the top. While a tab is the
 * agent's, its smooth scrolls are made instant: a user sheet overrides CSS
 * scroll-behavior (anchor links), and the scroll methods take "smooth" as
 * "instant" (scripted navigation); anything else passes through. Undone when
 * the tab stops being the agent's, or the user is looking at it.
 *
 * "Touch" names the element an input action is about to land on (at a
 * viewport point, or the focused field for typing) and gives its box, for
 * the step's words and the tag drawn over it (KoiAgentSteps.sys.mjs).
 *
 * "Login" says whether a login field shows (KoiAgentGate.sys.mjs). It is asked
 * of every frame, since some logins are one.
 *
 * Koi asks a tab's document for it (getActor, then a message), so the actor
 * exists only in the agent's tabs: nothing runs in the user's. Registered by
 * KoiAgentTabs.sys.mjs. */

const SHEET =
  "data:text/css," +
  encodeURIComponent("* { scroll-behavior: auto !important; }");

const METHODS = ["scroll", "scrollTo", "scrollBy"];
// An element a person would name: the control around the point.
const NAMED =
  "a, button, input, select, textarea, summary, label, [role], [contenteditable]";
// A password, the name that goes with it (some sites ask for that first, on a
// page of its own) or a code sent to the user.
const LOGIN =
  "input[type=password], input[autocomplete~=username], input[autocomplete~=one-time-code]";
const OPTIONS = ["top", "left", "block", "inline", "container"];

/**
 * The parent side only carries the messages of koi-agents.js,
 * KoiAgentSteps.sys.mjs and KoiAgentGate.sys.mjs.
 */
export class KoiAgentPageParent extends JSWindowActorParent {}

/**
 * Makes the page's smooth scrolls instant on "Instant", undoes it on
 * "Smooth", and answers "Touch" with an element's name and box and "Login"
 * with whether the page asks for one.
 */
export class KoiAgentPageChild extends JSWindowActorChild {
  #undo = [];

  receiveMessage({ name, data }) {
    switch (name) {
      case "Instant":
        this.#instant();
        return null;
      case "Smooth":
        this.#restore();
        return null;
      case "Touch":
        return this.#touch(data);
      case "Login":
        return this.#login();
    }
    return null;
  }

  #touch({ x, y }) {
    const doc = this.document;
    let element =
      x === undefined ? doc?.activeElement : doc?.elementFromPoint(x, y);
    if (!element || element == doc.body || element == doc.documentElement) {
      return null;
    }
    element = element.closest(NAMED) ?? element;
    const label = (
      element.getAttribute("aria-label") ||
      element.labels?.[0]?.textContent ||
      element.getAttribute("placeholder") ||
      element.getAttribute("alt") ||
      element.getAttribute("title") ||
      element.innerText ||
      ""
    )
      .replace(/\s+/g, " ")
      .trim();
    const { left, top, width, height } = element.getBoundingClientRect();
    return {
      label: label.length > 40 ? label.slice(0, 39) + "…" : label,
      rect: { left, top, width, height },
    };
  }

  #login() {
    const doc = this.document;
    return [doc, ...doc.getConnectedShadowRoots()].some(root =>
      [...root.querySelectorAll(LOGIN)].some(field => {
        const { width, height } = field.getBoundingClientRect();
        return (
          width > 1 &&
          height > 1 &&
          field.checkVisibility({
            opacityProperty: true,
            visibilityProperty: true,
          })
        );
      })
    );
  }

  didDestroy() {
    this.#undo = [];
  }

  #instant() {
    const win = this.contentWindow;
    if (this.#undo.length || !win) {
      return;
    }
    win.windowUtils.loadSheetUsingURIString(SHEET, win.windowUtils.USER_SHEET);
    this.#undo.push(() =>
      win.windowUtils.removeSheetUsingURIString(
        SHEET,
        win.windowUtils.USER_SHEET
      )
    );

    // A smooth request becomes the same request, instant: options are copied
    // into the page as a fresh object, the rest of the arguments as given.
    const instant = options => {
      if (options?.behavior != "smooth") {
        return options;
      }
      const copy = { behavior: "instant" };
      for (const key of OPTIONS) {
        if (options[key] !== undefined) {
          copy[key] = options[key];
        }
      }
      return Cu.cloneInto(copy, win);
    };
    const targets = [
      [win, METHODS],
      [win.Element.prototype, [...METHODS, "scrollIntoView"]],
    ];
    for (const [target, names] of targets) {
      const page = Cu.waiveXrays(target);
      for (const name of names) {
        const native = target[name];
        const before = Object.getOwnPropertyDescriptor(page, name);
        Cu.exportFunction(
          function (options, ...rest) {
            return native.call(this, instant(options), ...rest);
          },
          target,
          { defineAs: name }
        );
        this.#undo.push(() => {
          if (before) {
            Object.defineProperty(page, name, before);
          } else {
            delete page[name];
          }
        });
      }
    }
  }

  #restore() {
    for (const undo of this.#undo.splice(0)) {
      undo();
    }
  }
}
