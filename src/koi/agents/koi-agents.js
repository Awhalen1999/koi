/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* Browser-window globals (koi/ is outside eslint.config.mjs's browser-window
 * paths). */
/* global MozXULElement, delayedStartupPromise, gBrowser, gBrowserInit, FullScreen, PrivateBrowsingUtils, Tabbrowser, TabContextMenu, BrowsingContext, XULBrowserWindow */

/* Agent Connect, each window's half (KoiAgents.sys.mjs is the app's):
 *   - Its own button in the tab row, before downloads, on every page while
 *     Allow coding agents is on (Settings ▸ Agents). It opens a panel, so it
 *     has no pressed state.
 *   - The agents panel (the panel kit, koi-agents.css): the agent's status
 *     and the actions for it, sharing this tab, then Claude Code added in one
 *     click (its own `claude mcp add`) and Copy for any other agent.
 *   - Koi's prompt (gKoiAgents.ask, called by the modules), before a
 *     connection and before an agent first acts on a site
 *     (KoiAgentGate.sys.mjs): Allow or Don't Allow. An Allow holds until Koi
 *     quits, the agent is disconnected or agents are switched off. With Koi in
 *     the background, a macOS notification says it is waiting.
 *   - "Agent" at the end of the address field on the agent's tabs while one
 *     is connected; it opens the steps.
 *   - The steps (kept by KoiAgentSteps.sys.mjs): its last six, or all, each
 *     opening the tab it happened in, from the label or the folder chip's
 *     menu. While it acts on the tab on screen, the page card takes a ring
 *     and an input action a tag where it lands, for a beat.
 *   - The agent's folder (KoiAgentTabs.sys.mjs), drawn by koi-agents.css: a
 *     folder like any other, except that its chip has a menu of its own
 *     instead of Firefox's editor (nothing to edit) and shows the live dot
 *     while an agent is connected. While one of its tabs asks for attention, at
 *     a login (KoiAgentGate.sys.mjs) or with a dialog up, the chip says "Needs
 *     You" and a click goes to that tab. The panel counts its tabs and shows the
 *     folder; "Share with Agent" in the tab menu moves a tab in or back out,
 *     and the folder leads the "Add Tab to Folder" list. While an agent is
 *     connected its tabs stay awake, and tabs its pages open stay in the
 *     background.
 * Built after delayed startup. */

(() => {
  const XHTML = "http://www.w3.org/1999/xhtml";
  const el = (tag, className, text = "") => {
    const node = document.createElementNS(XHTML, tag);
    node.className = className;
    node.textContent = text;
    return node;
  };

  // The panel's [state]: ready, connected, or KoiAgents.problem, with its
  // title and note. Connected's note is written by render.
  const HEADS = {
    ready: ["Waiting for an agent", "Koi asks before one connects."],
    connected: ["Connected", ""],
    port: ["Couldn’t start", "Another app is using port 9222."],
    error: ["Couldn’t start", "Koi couldn’t open the connection."],
  };

  function build() {
    const { KoiAgents } = ChromeUtils.importESModule(
      "chrome://browser/content/koi-agents/KoiAgents.sys.mjs"
    );
    const { KoiAgentGate } = ChromeUtils.importESModule(
      "chrome://browser/content/koi-agents/KoiAgentGate.sys.mjs"
    );
    const { KoiAgentTabs } = ChromeUtils.importESModule(
      "chrome://browser/content/koi-agents/KoiAgentTabs.sys.mjs"
    );
    const { KoiAgentSteps } = ChromeUtils.importESModule(
      "chrome://browser/content/koi-agents/KoiAgentSteps.sys.mjs"
    );

    const fragment = MozXULElement.parseXULToFragment(`
      <panel id="koi-agents-panel" type="arrow" orient="vertical" class="panel-no-padding" aria-label="Agents">
        <html:div class="koi-agents-body">
          <html:div class="koi-agents-head">
            <html:span class="koi-agents-tile"/>
            <html:span class="koi-agents-who">
              <html:span class="koi-agents-title"/>
              <html:span class="koi-agents-note"/>
            </html:span>
          </html:div>
          <html:div class="koi-agents-actions">
            <html:button class="koi-agents-show koi-agents-primary">Show Folder</html:button>
            <html:button class="koi-agents-disconnect">Disconnect</html:button>
            <html:button class="koi-agents-retry koi-agents-primary">Try Again</html:button>
          </html:div>
          <html:div class="koi-agents-row koi-agents-this-tab">
            <html:span class="koi-agents-who">This tab</html:span>
            <html:button class="koi-agents-share"/>
          </html:div>
          <html:span class="koi-agents-heading">Agents</html:span>
          <html:div class="koi-agents-row koi-agents-double koi-agents-claude">
            <html:img class="koi-agents-icon" src="chrome://browser/content/koi-agents/claude-code.png" alt=""/>
            <html:span class="koi-agents-who">
              <html:span>Claude Code</html:span>
              <html:span class="koi-agents-sub"/>
            </html:span>
            <html:button class="koi-agents-add">Add</html:button>
          </html:div>
          <html:div class="koi-agents-row koi-agents-double">
            <html:span class="koi-agents-icon koi-agents-icon-other"/>
            <html:span class="koi-agents-who">
              <html:span>Other agents</html:span>
              <html:span class="koi-agents-sub">Copy the setup command</html:span>
            </html:span>
            <html:button class="koi-agents-copy">Copy</html:button>
          </html:div>
        </html:div>
      </panel>
      <panel id="koi-agents-prompt" type="arrow" orient="vertical" class="panel-no-padding" noautohide="true">
        <html:div class="koi-agents-body">
          <html:div class="koi-agents-join">
            <html:span class="koi-agents-tile"/>
            <html:span class="koi-agents-dots"/>
            <html:img class="koi-agents-koi" src="chrome://branding/content/about-logo-private.png" srcset="chrome://branding/content/about-logo-private@2x.png 2x" alt=""/>
            <html:span class="koi-agents-site"><html:img alt=""/></html:span>
          </html:div>
          <html:span class="koi-agents-title"/>
          <html:span class="koi-agents-note"/>
          <html:div class="koi-agents-actions">
            <html:button class="koi-agents-deny">Don’t Allow</html:button>
            <html:button class="koi-agents-allow koi-agents-primary">Allow</html:button>
          </html:div>
        </html:div>
      </panel>
      <panel id="koi-agents-steps" type="arrow" orient="vertical" class="panel-no-padding" aria-label="Agent steps">
        <html:div class="koi-agents-body">
          <html:div class="koi-agents-head">
            <html:span class="koi-agents-tile"/>
            <html:span class="koi-agents-who">
              <html:span class="koi-agents-title">Agent</html:span>
              <html:span class="koi-agents-note"/>
            </html:span>
          </html:div>
          <html:div class="koi-steps-list"/>
          <html:div class="koi-steps-empty">
            <html:span class="koi-steps-empty-title">No steps yet</html:span>
            <html:span>What the agent does shows up here.</html:span>
          </html:div>
          <html:span class="koi-steps-kept">Koi keeps the last 500 steps until it quits.</html:span>
          <html:div class="koi-steps-foot">
            <html:button class="koi-steps-more"/>
            <html:button class="koi-steps-close-tabs">Close Tabs</html:button>
            <html:button class="koi-steps-disconnect">Disconnect</html:button>
          </html:div>
        </html:div>
      </panel>
      <menupopup id="koi-agents-folder-menu">
        <menuitem class="koi-agents-show-steps" label="Show Steps"/>
        <menuitem class="koi-agents-open-panel" label="Open Agents Panel"/>
        <menuseparator/>
        <menuitem class="koi-agents-share-current" label="Share Current Tab"/>
        <menuitem class="koi-agents-let-in" label="Let Agent In"/>
        <menuitem class="koi-agents-close-tabs" label="Close Agent Tabs"/>
        <menuseparator/>
        <menuitem class="koi-agents-disconnect-item" label="Disconnect Agent"/>
      </menupopup>
    `);
    const panel = fragment.getElementById("koi-agents-panel");
    const folderMenu = fragment.getElementById("koi-agents-folder-menu");
    const steps = fragment.getElementById("koi-agents-steps");
    const stepsNote = steps.querySelector(".koi-agents-note");
    const stepsList = steps.querySelector(".koi-steps-list");
    const stepsKept = steps.querySelector(".koi-steps-kept");
    const stepsEmpty = steps.querySelector(".koi-steps-empty");
    const stepsMore = steps.querySelector(".koi-steps-more");
    const stepsCloseTabs = steps.querySelector(".koi-steps-close-tabs");
    const stepsDisconnect = steps.querySelector(".koi-steps-disconnect");
    const prompt = fragment.getElementById("koi-agents-prompt");
    const title = panel.querySelector(".koi-agents-title");
    const note = panel.querySelector(".koi-agents-note");
    const claudeRow = panel.querySelector(".koi-agents-claude");
    const addButton = panel.querySelector(".koi-agents-add");
    const copyButton = panel.querySelector(".koi-agents-copy");
    const showButton = panel.querySelector(".koi-agents-show");
    const shareButton = panel.querySelector(".koi-agents-share");
    document.getElementById("mainPopupSet").append(fragment);

    const label = el("button", "", "Agent");
    label.id = "koi-agents-label";
    label.hidden = true;
    document.getElementById("page-action-buttons").append(label);

    // skipintoolbarset keeps CustomizableUI from managing it, as ⚒.
    const button = document.createXULElement("toolbarbutton");
    button.id = "koi-agents-button";
    button.className = "toolbarbutton-1 chromeclass-toolbar-additional";
    button.setAttribute("skipintoolbarset", "true");
    button.setAttribute(
      "image",
      "chrome://browser/content/koi-agents/koi-agent.svg"
    );
    button.setAttribute("label", "Agents");
    button.setAttribute("tooltiptext", "Agents");
    button.addEventListener("command", () =>
      panel.openPopup(button, "bottomright topright")
    );
    // An agent works across the window, so its button is in the tab row,
    // before downloads (koi-chrome.css orders the row's end).
    document.getElementById("TabsToolbar-customization-target").append(button);

    // The panel ------------------------------------------------------------

    // What the connected agent is doing, read when shown; it does not tick
    // while a panel is open.
    const working = () => {
      const minutes = Math.floor((Date.now() - KoiAgents.connectedAt) / 60000);
      const tabs = KoiAgentTabs.all.length;
      if (!minutes) {
        return "Connected just now";
      }
      if (!tabs) {
        return `Connected for ${minutes} min`;
      }
      return `Working in ${tabs} ${tabs == 1 ? "tab" : "tabs"} for ${minutes} min`;
    };

    const setClaude = status => {
      const [text, action] = KoiAgents.CLAUDE[status];
      claudeRow.setAttribute("status", status);
      claudeRow.querySelector(".koi-agents-sub").textContent = text;
      addButton.textContent = action;
      addButton.hidden = !action;
    };

    panel.addEventListener("popupshowing", async event => {
      if (event.target != panel) {
        return;
      }
      render();
      setClaude(await KoiAgents.claudeStatus());
    });

    panel
      .querySelector(".koi-agents-retry")
      .addEventListener("click", () => KoiAgents.sync());
    panel
      .querySelector(".koi-agents-disconnect")
      .addEventListener("click", () => KoiAgents.disconnect());
    showButton.addEventListener("click", () => {
      const group = KoiAgentTabs.group(window);
      if (group) {
        group.collapsed = false;
        gBrowser.selectedTab = group.tabs[0];
      }
    });
    shareButton.addEventListener("click", () => {
      const tab = gBrowser.selectedTab;
      KoiAgentTabs.share(tab, !KoiAgentTabs.is(tab));
      render();
    });

    // The folder ----------------------------------------------------------

    const strip = gBrowser.tabContainer;
    const isAgentChip = node =>
      Tabbrowser.isTabGroupLabel(node) && node.group.hasAttribute("koi-agent");

    // The chip: Koi's menu instead of Firefox's editor. Capture, ahead of
    // Firefox's listener on the label.
    strip.addEventListener(
      "contextmenu",
      event => {
        if (isAgentChip(event.target)) {
          event.preventDefault();
          event.stopPropagation();
          folderMenu.openPopupAtScreen(event.screenX, event.screenY, true);
        }
      },
      true
    );
    // While a tab needs the user, a click on the chip goes there instead of
    // closing the folder.
    const needsUser = tab => tab.hasAttribute("attention");
    strip.addEventListener(
      "click",
      event => {
        const { group } = event.target;
        if (
          !event.button &&
          isAgentChip(event.target) &&
          group.hasAttribute("koi-needs-user")
        ) {
          event.stopPropagation();
          group.collapsed = false;
          gBrowser.selectedTab = group.tabs.find(needsUser);
        }
      },
      true
    );
    const atLogin = () =>
      KoiAgentTabs.group(window).tabs.filter(({ linkedBrowser }) =>
        KoiAgentGate.isAtLogin(linkedBrowser)
      );
    folderMenu.addEventListener("popupshowing", () => {
      folderMenu.querySelector(".koi-agents-let-in").disabled =
        !atLogin().length;
      folderMenu.querySelector(".koi-agents-show-steps").disabled =
        !KoiAgentSteps.list.length;
      folderMenu.querySelector(".koi-agents-share-current").disabled =
        KoiAgentTabs.is(gBrowser.selectedTab);
      folderMenu.querySelector(".koi-agents-disconnect-item").disabled =
        !KoiAgents.allowed;
    });
    folderMenu.addEventListener("command", event => {
      const action = event.target.className;
      if (action == "koi-agents-show-steps") {
        const chip =
          KoiAgentTabs.group(window)?.querySelector(".tab-group-label");
        openSteps(chip ?? button);
      } else if (action == "koi-agents-open-panel") {
        panel.openPopup(button, "bottomright topright");
      } else if (action == "koi-agents-share-current") {
        KoiAgentTabs.share(gBrowser.selectedTab);
      } else if (action == "koi-agents-let-in") {
        atLogin().forEach(KoiAgentGate.letIn);
      } else if (action == "koi-agents-close-tabs") {
        KoiAgentTabs.closeAll();
      } else if (action == "koi-agents-disconnect-item") {
        KoiAgents.disconnect();
      }
    });

    // The tab menu: "Share with Agent" after "Add Tab to Folder", present
    // while agents are allowed and the window is not private. Firefox lays
    // the menu out from a list of its items on first show and refuses one it
    // does not know (MenuSectionLayout), so the item is added after that and
    // taken out again when the menu closes. In the "Add Tab to Folder" list
    // the folder comes first, in the agent's blue.
    const tabMenu = document.getElementById("tabContextMenu");
    const shareItem = document.createXULElement("menuitem");
    shareItem.addEventListener("command", () => {
      const tabs = TabContextMenu.contextTabs;
      const on = !tabs.every(KoiAgentTabs.is, KoiAgentTabs);
      for (const tab of tabs) {
        KoiAgentTabs.share(tab, on);
      }
    });
    tabMenu.addEventListener("popupshowing", event => {
      if (event.target != tabMenu) {
        return;
      }
      if (!KoiAgents.enabled || PrivateBrowsingUtils.isWindowPrivate(window)) {
        return;
      }
      const tabs = TabContextMenu.contextTabs;
      const back = tabs.every(KoiAgentTabs.is, KoiAgentTabs);
      shareItem.setAttribute(
        "label",
        back ? "Take Back from Agent" : "Share with Agent"
      );
      document.getElementById("context_moveTabToGroup").after(shareItem);
    });
    tabMenu.addEventListener("popuphidden", event => {
      if (event.target == tabMenu) {
        shareItem.remove();
      }
    });
    document
      .getElementById("context_moveTabToGroupPopupMenu")
      .addEventListener("popupshowing", event => {
        const group = KoiAgentTabs.group(window);
        const item =
          group && event.target.querySelector(`[tab-group-id="${group.id}"]`);
        if (item) {
          document
            .getElementById("open-tab-groups-separator-upper")
            .after(item);
          item.style.setProperty("--tab-group-color", "var(--koi-agent)");
        }
      });

    addButton.addEventListener("click", async () => {
      addButton.disabled = true;
      setClaude(await KoiAgents.addToClaude());
      addButton.disabled = false;
    });

    copyButton.addEventListener("click", () => {
      Cc["@mozilla.org/widget/clipboardhelper;1"]
        .getService(Ci.nsIClipboardHelper)
        .copyString(KoiAgents.setup);
      copyButton.textContent = "Copied";
      setTimeout(() => (copyButton.textContent = "Copy"), 1500);
    });

    label.addEventListener("click", () => openSteps(label));

    // The steps --------------------------------------------------------------
    // Newest first: the last RECENT, or all of them. Read when the panel
    // opens and again as steps arrive while it is open; times do not tick.

    const RECENT = 6;
    let showAll = false;
    const ago = at => {
      const seconds = Math.round((Date.now() - at) / 1000);
      if (seconds < 5) {
        return "now";
      }
      if (seconds < 60) {
        return `${seconds}s`;
      }
      const minutes = Math.round(seconds / 60);
      return minutes < 60 ? `${minutes}m` : `${Math.round(minutes / 60)}h`;
    };
    // The tab a step happened in, wherever it is now; gone if it closed.
    const tabOf = browserId => {
      if (!browserId) {
        return null;
      }
      const browser =
        BrowsingContext.getCurrentTopByBrowserId(browserId)?.embedderElement;
      return browser?.documentGlobal.gBrowser?.getTabForBrowser(browser);
    };
    const stepRow = step => {
      const row = el("button", "koi-steps-row");
      const icon = el("img", "koi-steps-icon");
      icon.src = step.icon;
      icon.alt = "";
      const text = el("span", "koi-steps-text", step.text);
      if (step.count > 1) {
        text.append(" ", el("span", "koi-steps-count", `×${step.count}`));
      }
      const tab = tabOf(step.browserId);
      const favicon = el("img", "koi-steps-favicon");
      favicon.alt = "";
      favicon.hidden = !tab;
      if (tab) {
        favicon.src =
          tab.getAttribute("image") ||
          "chrome://browser/content/koi-icons/globe.svg";
      }
      row.append(
        icon,
        text,
        favicon,
        el("span", "koi-steps-when", ago(step.at))
      );
      row.addEventListener("click", () => {
        if (tab?.isConnected) {
          tab.documentGlobal.gBrowser.selectedTab = tab;
          tab.documentGlobal.focus();
        }
        steps.hidePopup();
      });
      return row;
    };
    const renderSteps = () => {
      const all = KoiAgentSteps.list;
      const { connected, allowed } = KoiAgents;
      steps.toggleAttribute("connected", connected);
      stepsNote.textContent = connected
        ? working()
        : `${allowed ? "Idle" : "Disconnected"} after ${all.length} ${all.length == 1 ? "step" : "steps"}`;
      const shown = (showAll ? all : all.slice(-RECENT)).toReversed();
      stepsList.replaceChildren(...shown.map(stepRow));
      stepsList.toggleAttribute("all", showAll);
      stepsEmpty.hidden = !!all.length;
      stepsKept.hidden = !showAll;
      stepsMore.hidden = !showAll && all.length <= RECENT;
      stepsMore.textContent = showAll ? "Recent" : `All ${all.length} Steps`;
      stepsCloseTabs.hidden = !KoiAgentTabs.all.length;
      stepsDisconnect.hidden = !allowed;
    };
    const openSteps = anchor => {
      showAll = false;
      panel.hidePopup();
      steps.openPopup(anchor, "bottomright topright");
    };
    steps.addEventListener("popupshowing", event => {
      if (event.target == steps) {
        renderSteps();
      }
    });
    stepsMore.addEventListener("click", () => {
      showAll = !showAll;
      renderSteps();
    });
    stepsCloseTabs.addEventListener("click", () => KoiAgentTabs.closeAll());
    stepsDisconnect.addEventListener("click", () => KoiAgents.disconnect());
    const stepsObserver = {
      observe: () => steps.state == "open" && renderSteps(),
    };
    Services.obs.addObserver(stepsObserver, "koi-agent-steps");

    // The moment it acts -----------------------------------------------------
    // A ring around the page card for RING after its last step, and, for an
    // input action, a tag on the element for TAG, drawn by the chrome over
    // the page (koi-agents.css): nothing is added to the page itself. Only
    // on the tab on screen. Steps that touch no element (a screenshot, a
    // read) keep the ring up and leave the tag where it is: an agent's click
    // is usually followed at once by a look, which would otherwise wipe the
    // tag before it is seen.

    const RING = 1500;
    const TAG = 2000;
    const touch = el("div", "koi-agent-touch");
    const touchBox = el("div", "koi-agent-touch-box");
    const touchTag = el("span", "koi-agent-touch-tag");
    touchBox.append(touchTag);
    touch.append(touchBox);
    let lit = null;
    let ringTimer = 0;
    let tagTimer = 0;
    const unlight = () => {
      lit?.removeAttribute("koi-agent-acting");
      lit = null;
    };

    /**
     * Called by KoiAgentSteps.sys.mjs as each step lands.
     *
     * @param {MozTabbrowserTab} tab
     * @param {{kind: string, rect: ?object}} [touchOf] An input action's
     *   kind and the box it lands on, in the page's CSS pixels.
     */
    const touched = (tab, touchOf) => {
      if (!tab.selected) {
        return;
      }
      const browser = tab.linkedBrowser;
      const card = browser.closest(".browserSidebarContainer");
      if (card != lit) {
        unlight();
        lit = card;
      }
      lit?.setAttribute("koi-agent-acting", "");
      clearTimeout(ringTimer);
      ringTimer = setTimeout(unlight, RING);
      const rect = touchOf?.rect;
      if (rect) {
        const zoom = browser.fullZoom;
        Object.assign(touchBox.style, {
          left: `${rect.left * zoom}px`,
          top: `${rect.top * zoom}px`,
          width: `${rect.width * zoom}px`,
          height: `${rect.height * zoom}px`,
        });
        // Below the element when there is no room above it for the tag, its
        // gap and the ring (koi-agents.css).
        touchBox.toggleAttribute("below", rect.top * zoom < 36);
        touchTag.textContent = touchOf.kind;
        browser.closest(".browserStack")?.append(touch);
        touch.setAttribute("shown", "");
        clearTimeout(tagTimer);
        tagTimer = setTimeout(() => touch.removeAttribute("shown"), TAG);
      }
    };

    // The prompt -----------------------------------------------------------
    // noautohide keeps it up through clicks elsewhere and app switches
    // (without it, a switch to Koi closes it, which reads as Don't Allow), so
    // it ends with an answer: Allow, or Don't Allow and Escape. Otherwise only
    // the window closing, access turning off (render), a newer question or, for
    // a connection, UNANSWERED_MS ends it, which refuses once without holding
    // off the next.

    const ALERT = "koi-agents-prompt";
    // The connector gives up on a session not accepted within 45 s; an Allow
    // after that makes a session it never uses, which keeps the agent out
    // until Disconnect. Ended unanswered just before, the agent's next call
    // asks again.
    const UNANSWERED_MS = 40 * 1000;
    // The alerts service is made the first time Koi has something to say:
    // making it registers Koi with Notification Center, which is when macOS
    // should ask the user about notifications, not at launch.
    let alerts = null;
    let answer;
    const answerPrompt = allow => {
      answer = allow;
      prompt.hidePopup();
    };
    prompt
      .querySelector(".koi-agents-allow")
      .addEventListener("click", () => answerPrompt(true));
    prompt
      .querySelector(".koi-agents-deny")
      .addEventListener("click", () => answerPrompt(false));
    prompt.addEventListener("keydown", event => {
      if (event.key == "Escape") {
        answerPrompt(false);
      }
    });

    window.gKoiAgents = {
      touched,

      /**
       * Asks about a connection, or about a site the agent wants to act on.
       *
       * @param {{site: string, icon: ?string}} [about]
       * @returns {Promise<boolean|null>} true for Allow, false for Don't
       *   Allow, null when the prompt ended unanswered.
       */
      async ask({ site, icon } = {}) {
        // A film is not stopped for a site: the agent tries again anyway.
        if (site && document.fullscreenElement) {
          return null;
        }
        if (prompt.state != "closed") {
          const hidden = new Promise(resolve =>
            prompt.addEventListener("popuphidden", resolve, { once: true })
          );
          prompt.hidePopup();
          await hidden;
        }
        const [question, detail] = site
          ? [
              `Let the agent use ${site}?`,
              "It can already read the page. This lets it click and type there, signed in as you.",
            ]
          : [
              "Allow an agent to use Koi?",
              "It works in a folder of its own and any tab you share, and can read their console and network until it disconnects.",
            ];
        prompt.setAttribute("aria-label", question);
        prompt.toggleAttribute("site", !!site);
        // Mid-task the user may be typing: the keyboard stays where it is.
        prompt.setAttribute("noautofocus", !!site);
        prompt.querySelector(".koi-agents-title").textContent = question;
        prompt.querySelector(".koi-agents-note").textContent = detail;
        prompt.querySelector(".koi-agents-site > img").src =
          icon || "chrome://browser/content/koi-icons/globe.svg";
        answer = null;
        panel.hidePopup();
        const answered = new Promise(resolve => {
          const done = new AbortController();
          const finish = () => {
            done.abort();
            clearTimeout(expire);
            prompt.hidePopup();
            alerts?.closeAlert(ALERT);
            resolve(answer);
          };
          const { signal } = done;
          prompt.addEventListener("popuphidden", finish, { signal });
          addEventListener("unload", finish, { signal });
          // Ends here even if the popup was refused and never opened. A site's
          // question that did open waits for its answer.
          const expire = setTimeout(
            () => (site && prompt.state == "open") || finish(),
            UNANSWERED_MS
          );
        });
        // The prompt hangs off the button, which is out of reach in fullscreen:
        // page fullscreen ends, as for Firefox's permission prompts, and window
        // fullscreen reveals the toolbar.
        if (document.fullscreenElement) {
          await document.exitFullscreen();
        }
        if (window.fullScreen) {
          FullScreen.showNavToolbox();
        }
        // A minimized window refuses popups (nsXULPopupManager.cpp), and with
        // every window minimized the frontmost is one of them. Restoring is
        // asynchronous on macOS, so the panel waits for it.
        if (window.windowState == window.STATE_MINIMIZED) {
          const restored = new Promise(resolve => {
            addEventListener("sizemodechange", resolve, { once: true });
            setTimeout(resolve, 1000);
          });
          window.restore();
          await restored;
        }
        // A panel opened while another of Koi's windows is active (a popup,
        // a dialog) rolls up at once, unseen, which reads as Don't Allow. So
        // this window comes forward first, and the panel waits a beat past
        // "activate", which fires before macOS has made it key. A timer, not
        // a frame: an occluded window gets no frames.
        const active = Services.focus.activeWindow;
        if (active && active != window) {
          const activated = new Promise(resolve => {
            addEventListener("activate", resolve, { once: true });
            setTimeout(resolve, 1000);
          });
          window.focus();
          await activated;
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        prompt.openPopup(button, "bottomright topright");
        // With another app in front (no active window), the agent's caller
        // would wait on a prompt nobody sees: the Dock icon bounces, and a
        // notification brings Koi forward to it. The only kind Koi sends,
        // for something the user started.
        if (!Services.focus.activeWindow) {
          window.getAttention();
          const alert = Cc["@mozilla.org/alert-notification;1"].createInstance(
            Ci.nsIAlertNotification
          );
          alert.init(ALERT, "", question, "Click to answer.", true);
          alerts ??= Cc["@mozilla.org/alerts-service;1"].getService(
            Ci.nsIAlertsService
          );
          alerts.showAlert(alert, (subject, topic) => {
            if (topic == "alertclickcallback") {
              window.focus();
            }
          });
        }
        return answered;
      },
    };

    // Awake tabs. A background tab is hidden to its page: Firefox pauses its
    // animation frames and throttles its timers, which freezes scrolling and
    // transitions in the agent's tabs and keeps state out of its screenshots.
    // While an agent is connected its tabs are made active the way the tab
    // on screen is (docShellIsActive; BrowsingContext.isActive alone leaves
    // frames paused, since a tab that renders no layers gets no refresh
    // ticks). That costs a rendered layer per agent tab, only while an agent
    // is connected. The tab switcher turns a tab off when the user leaves
    // it, so this runs again after each switch (TabSwitchDone).
    const awake = new WeakSet();
    // Smooth scrolls never move in a background tab, so an awake tab's are
    // made instant (KoiAgentPage.sys.mjs), again after each navigation.
    const scrolling = (tab, instant) => {
      try {
        tab.linkedBrowser.browsingContext?.currentWindowGlobal
          ?.getActor("KoiAgentPage")
          .sendAsyncMessage(instant ? "Instant" : "Smooth");
      } catch {
        // A document the actor does not run in (about:blank, a chrome page).
      }
    };
    const wake = connected => {
      for (const tab of gBrowser.tabs) {
        const browser = tab.linkedBrowser;
        if (!browser?.browsingContext) {
          continue;
        }
        // Read the tab's own state: the switcher may have turned it off.
        if (connected && !tab.selected && KoiAgentTabs.is(tab)) {
          if (!awake.has(tab)) {
            awake.add(tab);
            scrolling(tab, true);
          }
          if (!browser.docShellIsActive) {
            browser.docShellIsActive = true;
          }
        } else if (awake.delete(tab)) {
          scrolling(tab, false);
          if (!tab.selected) {
            browser.docShellIsActive = false;
          }
        }
      }
    };
    gBrowser.addTabsProgressListener({
      onLocationChange(browser, webProgress, request, location, flags) {
        const tab = gBrowser.getTabForBrowser(browser);
        if (
          webProgress.isTopLevel &&
          !(flags & Ci.nsIWebProgressListener.LOCATION_CHANGE_SAME_DOCUMENT) &&
          awake.has(tab)
        ) {
          scrolling(tab, true);
        }
      },
    });

    // Firefox brings a tab forward when a password dialog or a "Leave page?"
    // opens in it (Tabbrowser.sys.mjs). An agent's only asks for attention, as
    // Firefox has a page's own dialogs do: heard on the window's root, ahead
    // of Firefox.
    window.windowRoot.addEventListener(
      "DOMWillOpenModalDialog",
      event => {
        const tab = gBrowser.getTabForBrowser(event.originalTarget);
        if (KoiAgentTabs.is(tab) && !tab.selected) {
          event.stopImmediatePropagation();
          tab.attention = true;
        }
      },
      true
    );

    // Answered, often by the agent itself, with the user never there.
    gBrowser.addEventListener("DOMModalDialogClosed", ({ target }) => {
      const tab = gBrowser.getTabForBrowser(target);
      if (KoiAgentTabs.is(tab) && !KoiAgentGate.isAtLogin(target)) {
        tab.attention = false;
      }
    });

    // A link's address, at the foot of the window, comes to it from every tab
    // (BrowserParent::RecvSetLinkStatus), and says nothing of which: one the
    // agent's pointer or focus is on would stay over the user's page.
    const { setOverLink } = XULBrowserWindow;
    XULBrowserWindow.setOverLink = function (url, options) {
      if (!url || !KoiAgentSteps.isBusyBehind(window)) {
        setOverLink.call(this, url, options);
      }
    };

    // A tab an agent's page opens (a target="_blank" link, window.open)
    // stays in the background, as the agent's own do: Firefox brings such
    // tabs forward (browser.tabs.loadDivertedInBackground,
    // BrowserDOMWindow.sys.mjs). It lands in the agent's folder already,
    // since Firefox puts a related tab in its opener's group.
    const { addTab } = gBrowser;
    gBrowser.addTab = function (uri, options = {}) {
      const opener =
        options.openerBrowser && this.getTabForBrowser(options.openerBrowser);
      if (KoiAgentTabs.is(opener)) {
        options = { ...options, inBackground: true };
      }
      return addTab.call(this, uri, options);
    };

    // Rendering. The window follows the module's state; it holds none.

    const render = () => {
      const { enabled, listening, connected, problem } = KoiAgents;
      // Turned off or disconnected under an open prompt: the agent is refused.
      if (!listening || (prompt.hasAttribute("site") && !KoiAgents.allowed)) {
        prompt.hidePopup();
      }
      button.hidden = !enabled;
      const onAgentTab = KoiAgentTabs.is(gBrowser.selectedTab);
      label.hidden = !connected || !onAgentTab;
      const group = KoiAgentTabs.group(window);
      showButton.hidden = !group;
      if (group) {
        const needed = KoiAgents.allowed && group.tabs.some(needsUser);
        group.toggleAttribute("koi-live", connected);
        group.toggleAttribute("koi-needs-user", needed);
        // Only what is shown: Firefox saves the folder under its label.
        const shown = needed ? "Needs You" : group.label;
        group.setAttribute("label", shown);
        group.labelElement.setAttribute("aria-label", shown);
      }
      wake(connected);
      shareButton.textContent = onAgentTab ? "Take Back" : "Share";
      const state = connected ? "connected" : (problem ?? "ready");
      panel.setAttribute("state", state);
      panel.toggleAttribute("allowed", KoiAgents.allowed);
      title.textContent = HEADS[state][0];
      if (connected) {
        note.textContent = working();
      } else if (state == "ready" && KoiAgents.allowed) {
        note.textContent = "Allowed until you quit Koi.";
      } else {
        note.textContent = HEADS[state][1];
      }
    };

    const observer = { observe: render };
    Services.obs.addObserver(observer, "koi-agents");
    for (const type of [
      "TabSelect",
      "TabOpen",
      "TabClose",
      "TabGroupCreate",
      "TabGrouped",
      "TabUngrouped",
    ]) {
      strip.addEventListener(type, render);
    }
    strip.addEventListener("TabAttrModified", ({ detail }) => {
      if (detail.changed.includes("attention")) {
        render();
      }
    });
    gBrowser.addEventListener("TabSwitchDone", render);
    addEventListener(
      "unload",
      () => {
        Services.obs.removeObserver(observer, "koi-agents");
        Services.obs.removeObserver(stepsObserver, "koi-agent-steps");
      },
      { once: true }
    );

    render();

    // The setting survives a restart. Firefox means a start to wait for the
    // window's idle tasks, but awaits the {promise, resolve} pair itself, which
    // does not wait (RemoteAgent.sys.mjs startAtRuntime). Every window asks;
    // the first starts and the rest find it running.
    gBrowserInit.idleTasksFinished.promise.then(() => KoiAgents.resume());
  }

  addEventListener(
    "DOMContentLoaded",
    () => {
      // None in chromeless windows.
      if (window.toolbar.visible) {
        delayedStartupPromise.then(build);
      }
    },
    { once: true }
  );
})();
