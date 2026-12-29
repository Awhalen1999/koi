/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* Agent Connect, the app-wide half (koi-agents.js is each window's).
 *
 * A coding agent works in Koi's tabs through Mozilla's firefox-devtools-mcp,
 * which drives the two remote-control servers Firefox can start at runtime
 * (RemoteControlServers.sys.mjs, allowed by agents.yaml). The machinery is
 * Firefox's; this module decides when it runs and who may use it:
 *   - Allow coding agents is a setting (ENABLED_PREF, Settings ▸ Agents),
 *     which also shows Agent Connect's button. Once on, the servers wait for
 *     agents until the user turns it off, and start again at launch unless
 *     Koi was launched for automation. A runtime start leaves the profile's
 *     prefs alone (WebDriverBiDi.sys.mjs start), so waiting costs browsing
 *     nothing.
 *   - Ports: Marionette takes a free port and writes it to
 *     ~/.firefox-devtools-mcp/instances/<pid>.port, where the connector's
 *     --lookup-marionette-port finds it. The Remote Agent always takes 9222
 *     (RemoteAgent.sys.mjs has no pref for it). Either server force-quits the
 *     app when its port is taken (Marionette.sys.mjs init, RemoteAgent.sys.mjs
 *     #listen), so 9222 is checked first and Marionette is given port 0.
 *   - Asking: Firefox asks before any session it was not launched for
 *     (ConnectionPrompt.sys.mjs), in a modal window; its show() is replaced
 *     by Koi's prompt. Once allowed, connections are let in without asking
 *     until Koi quits, the user disconnects or the setting goes off: the
 *     connector drops its session after 5 idle minutes and takes a new one
 *     on its next call, which would otherwise ask mid-task. Firefox allows
 *     one session and refuses a second before asking (WebDriverBiDi.sys.mjs
 *     createSession), so agents take turns. After Don't Allow, Koi refuses
 *     without asking for DENY_MS: an agent may retry at once. A prompt that
 *     ends unanswered (40 seconds, or its window closed) refuses only that connection.
 *   - Connected is any session on the servers. It ends when the agent quits,
 *     the connector drops it (5 idle minutes) or the user disconnects.
 *   - What it may do: it asks once per site before it clicks or types
 *     (KoiAgentGate.sys.mjs).
 *   - Steps: what the agent does, in words, and the moment it acts
 *     (KoiAgentSteps.sys.mjs).
 *   - Tabs: the agent works in a folder of its own, in the background, and
 *     sees only its tabs (KoiAgentTabs.sys.mjs). The setting going off
 *     releases the folder into an ordinary one.
 *
 * Windows listen on "koi-agents" (state changed) and answer the prompt
 * through window.gKoiAgents.ask(). */

import { BrowserWindowTracker } from "resource:///modules/BrowserWindowTracker.sys.mjs";
import { KoiAgentGate } from "chrome://browser/content/koi-agents/KoiAgentGate.sys.mjs";
import { KoiAgentSteps } from "chrome://browser/content/koi-agents/KoiAgentSteps.sys.mjs";
import { KoiAgentTabs } from "chrome://browser/content/koi-agents/KoiAgentTabs.sys.mjs";
import { RemoteControlServers } from "moz-src:///browser/components/remotecontrol/RemoteControlServers.sys.mjs";
import { RemoteAgent } from "chrome://remote/content/components/RemoteAgent.sys.mjs";
import {
  ConnectionPrompt,
  ConnectionPromptResult,
} from "chrome://remote/content/shared/webdriver/ConnectionPrompt.sys.mjs";

const ENABLED_PREF = "koi.agents.enabled";
const MARIONETTE_PORT_PREF = "marionette.port";
const REMOTE_AGENT_PORT = 9222;
const DENY_MS = 60 * 1000;

// What an agent runs to reach Koi. The connector is pinned to the release
// Koi was tested with, since a new one can rename or drop tools; bump it
// after testing. Its tool modules are its developer preset (the default set
// plus console and network) without the profiler, debugger, screencasts,
// extensions and downloads: coding agents rarely call them, and a client
// that loads every tool definition up front pays for each on every turn. It
// lets go of Koi after 5 idle minutes (its own default is 30): longer than an
// agent's pauses mid-task, and then another gets a turn.
const SERVER = [
  "npx",
  "-y",
  "@mozilla/firefox-devtools-mcp@0.10.7",
  "--connect-existing",
  "--lookup-marionette-port",
  "--idle-timeout",
  "300",
  "--tools",
  "pages",
  "snapshot",
  "input",
  "screenshot",
  "script",
  "utilities",
  "management",
  "console",
  "network",
];

// Claude Code's own installer, then Homebrew's prefixes. A shell's PATH is not
// an app's, so Koi looks where these put it.
const HOME = Services.dirsvc.get("Home", Ci.nsIFile).path;
const CLAUDE_PATHS = [
  PathUtils.join(HOME, ".local", "bin"),
  "/opt/homebrew/bin",
  "/usr/local/bin",
];
const CLAUDE_CONFIG = PathUtils.join(HOME, ".claude.json");

function portFree(port) {
  const socket = Cc["@mozilla.org/network/server-socket;1"].createInstance(
    Ci.nsIServerSocket
  );
  try {
    socket.initSpecialConnection(port, Ci.nsIServerSocket.LoopbackOnly, 1);
    socket.close();
    return true;
  } catch {
    return false;
  }
}

const notify = () => Services.obs.notifyObservers(null, "koi-agents");

// Launched for automation (--marionette, --remote-debugging-port), a server
// already runs for it, and Koi's would put its sessions behind the prompt.
// Read before Koi's own start, which would also set it.
const LAUNCHED_FOR_AUTOMATION = RemoteControlServers.enabled;
if (!LAUNCHED_FOR_AUTOMATION) {
  KoiAgentTabs.install();
  KoiAgentSteps.install();
}

let connectedAt = 0;
let allowed = false;
let deniedAt = -Infinity;
let problem = null;
let queue = Promise.resolve();

RemoteControlServers.addListener(() => {
  const { connected } = KoiAgents;
  if (connected != !!connectedAt) {
    connectedAt = connected ? Date.now() : 0;
  }
  notify();
});

const firefoxShow = ConnectionPrompt.show;
ConnectionPrompt.show = async function () {
  if (allowed) {
    return ConnectionPromptResult.ALLOW;
  }
  if (Date.now() - deniedAt < DENY_MS) {
    return ConnectionPromptResult.DENY;
  }
  // The frontmost window with a toolbar: popups have no agents UI. With no
  // window open (macOS keeps running), Firefox's own modal asks.
  const win = BrowserWindowTracker.getTopWindow();
  if (!win?.gKoiAgents) {
    return firefoxShow.call(this);
  }
  const answer = await win.gKoiAgents.ask();
  if (answer) {
    allowed = true;
    KoiAgentSteps.clear();
    return ConnectionPromptResult.ALLOW;
  }
  if (answer === false) {
    deniedAt = Date.now();
  }
  return ConnectionPromptResult.DENY;
};

// Firefox removes its port file when the servers stop or Koi quits
// (Marionette.sys.mjs uninit), but not after a crash or a kill, and the
// connector's lookup may then find a dead port. Only one Koi listens at a
// time (9222 is exclusive), so once Koi's own servers are up every other
// file is stale.
async function prunePortFiles() {
  const folder = PathUtils.join(HOME, ".firefox-devtools-mcp", "instances");
  const own = `${Services.appinfo.processID}.port`;
  for (const path of await IOUtils.getChildren(folder, {
    ignoreAbsent: true,
  })) {
    if (path.endsWith(".port") && PathUtils.filename(path) != own) {
      await IOUtils.remove(path, { ignoreAbsent: true });
    }
  }
}

async function startServers() {
  if (!portFree(REMOTE_AGENT_PORT)) {
    problem = "port";
    return;
  }
  // Marionette saves the port it bound into its pref (server.sys.mjs
  // TCPListener.start), so the profile's own value goes back afterwards.
  const savedPort = Services.prefs.prefHasUserValue(MARIONETTE_PORT_PREF)
    ? Services.prefs.getIntPref(MARIONETTE_PORT_PREF)
    : null;
  Services.prefs.setIntPref(MARIONETTE_PORT_PREF, 0);
  try {
    await RemoteControlServers.start();
    problem = null;
    prunePortFiles().catch(console.error);
  } catch (e) {
    console.error(e);
    problem = "error";
    // A failed start can leave one server up.
    await RemoteControlServers.stop();
  } finally {
    if (savedPort === null) {
      Services.prefs.clearUserPref(MARIONETTE_PORT_PREF);
    } else {
      Services.prefs.setIntPref(MARIONETTE_PORT_PREF, savedPort);
    }
  }
}

async function stopServers() {
  problem = null;
  await RemoteControlServers.stop();
}

// One start or stop at a time, each reading the setting when its turn comes,
// so a quick off-and-on ends where the switch does.
function sync() {
  queue = queue
    .then(() => {
      if (!KoiAgents.enabled) {
        KoiAgentGate.reset();
        KoiAgentTabs.release();
        return stopServers();
      }
      return KoiAgents.listening ? null : startServers();
    })
    .catch(console.error)
    .finally(notify);
  return queue;
}

export const KoiAgents = {
  setup: SERVER.join(" "),

  /** Claude Code's row by its status: the note, and the button if any. */
  CLAUDE: {
    found: ["Use Koi from Claude Code", "Add"],
    added: ["Added for every project", ""],
    missing: ["Not installed", ""],
    failed: ["Couldn’t add Koi", "Try Again"],
  },

  /** Allow coding agents: the user's setting. */
  get enabled() {
    return Services.prefs.getBoolPref(ENABLED_PREF, false);
  },

  /** True while the servers are up, waiting for an agent or serving one. */
  get listening() {
    return RemoteControlServers.runningDynamically;
  },

  /** True while an agent's session is open. */
  get connected() {
    return this.listening && RemoteControlServers.hasActiveSession;
  },

  /** Whether an agent may come back without asking, or is here now. */
  get allowed() {
    return allowed || this.connected;
  },

  /** When the agent connected (ms since epoch), or 0. */
  get connectedAt() {
    return connectedAt;
  },

  /**
   * Why the servers are down although enabled: "port" (9222 is taken) or
   * "error".
   */
  get problem() {
    return problem;
  },

  /** @param {boolean} on Whether agents are allowed. */
  setEnabled(on) {
    allowed &&= on;
    Services.prefs.setBoolPref(ENABLED_PREF, on);
    return sync();
  },

  /** Starts or stops the servers to match the setting, as after a problem. */
  sync,

  /**
   * At launch: starts the servers if the setting is on, unless Koi was
   * launched for automation.
   */
  resume() {
    return LAUNCHED_FOR_AUTOMATION ? Promise.resolve() : sync();
  },

  /** Ends the agent's session. The servers keep waiting for the next. */
  disconnect() {
    allowed = false;
    KoiAgentGate.reset();
    RemoteAgent.webDriverBiDi?.deleteSession();
    notify();
  },

  /** @returns {Promise<string|null>} Claude Code's executable, if installed. */
  async claudePath() {
    for (const dir of CLAUDE_PATHS) {
      const path = PathUtils.join(dir, "claude");
      if (await IOUtils.exists(path)) {
        return path;
      }
    }
    return null;
  },

  /**
   * @returns {Promise<string>} CLAUDE's key. An entry from an older Koi, with
   *   another command, counts as not added, so Add replaces it.
   */
  async claudeStatus() {
    if (!(await this.claudePath())) {
      return "missing";
    }
    try {
      const { koi } = (await IOUtils.readJSON(CLAUDE_CONFIG)).mcpServers;
      const added = [koi.command, ...koi.args].join(" ") == this.setup;
      return added ? "added" : "found";
    } catch {
      return "found";
    }
  },

  /** @returns {Promise<string>} CLAUDE's key after `claude mcp add`. */
  async addToClaude() {
    const command = await this.claudePath();
    if (!command) {
      return "missing";
    }
    const { Subprocess } = ChromeUtils.importESModule(
      "resource://gre/modules/Subprocess.sys.mjs"
    );
    // An npm-installed claude runs under node, which the app's PATH lacks.
    const claude = async args => {
      const proc = await Subprocess.call({
        command,
        arguments: ["mcp", ...args],
        environment: { PATH: `${CLAUDE_PATHS.join(":")}:/usr/bin:/bin` },
        environmentAppend: true,
      });
      return (await proc.wait()).exitCode;
    };
    try {
      // `mcp add` refuses a name it has, so an older Koi's entry goes first.
      await claude(["remove", "--scope", "user", "koi"]);
      const code = await claude([
        "add",
        "--scope",
        "user",
        "koi",
        "--",
        ...SERVER,
      ]);
      return code ? "failed" : "added";
    } catch (error) {
      // A claude that exists but will not run.
      console.error(error);
      return "failed";
    }
  },
};
