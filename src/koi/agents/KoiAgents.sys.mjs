/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* Agent Connect, the app-wide half (koi-agents.js is each window's).
 *
 * A coding agent works in Koi's tabs through Mozilla's firefox-devtools-mcp,
 * which drives the two remote-control servers Firefox can start at runtime
 * (RemoteControlServers.sys.mjs, allowed by agents.yaml). The machinery is
 * Firefox's; this module decides when it runs and who may use it:
 *   - Allow agents is a setting (ENABLED_PREF). Once on, the servers wait for
 *     agents until the user turns it off, and start again at launch unless
 *     Koi was launched for automation. A runtime start leaves the profile's
 *     prefs alone (WebDriverBiDi.sys.mjs start), so waiting costs browsing
 *     nothing.
 *   - Ports: Marionette takes a free port and writes it to
 *     ~/.firefox-devtools-mcp/instances/<pid>.port, where the connector's
 *     --lookup-marionette-port finds it. The Remote Agent takes 9222, or any
 *     free port when another app (another profile's Koi) has it: the
 *     connector learns its port from Marionette. Either server force-quits
 *     the app when its port is taken (Marionette.sys.mjs init,
 *     RemoteAgent.sys.mjs #listen), so 9222 is checked first and Marionette
 *     is given port 0.
 *   - Profiles: each profile's Koi has servers and a port file of its own.
 *     The connector takes the newest file, so Koi touches its own as one of
 *     its windows comes to the front: an agent joins the profile last used.
 *   - Who: an agent is the connector behind a connection, named after the
 *     git repository it works in (KoiAgentOrigin.sys.mjs); its folder takes
 *     that name. A session Koi cannot trace (a BiDi-only client, a failed
 *     lookup) is an agent of its own, named "Agent".
 *   - Asking: Firefox asks before any session it was not launched for
 *     (ConnectionPrompt.sys.mjs), in a modal window; its show() is replaced
 *     by Koi's prompt. One Allow lets every agent in without asking until
 *     Koi quits or Allow agents goes off: the connector drops its session
 *     after 30 idle minutes and takes a new one on its next call, which
 *     would otherwise ask mid-task. Disconnect is per agent: that agent asks
 *     again next time. Several agents can be connected at once; one that
 *     asks while the prompt is up waits for its answer. After Don't Allow,
 *     Koi refuses that agent without asking for DENY_MS: it may retry at
 *     once. A prompt that ends unanswered (40 seconds, or its window
 *     closed) refuses only that connection. Untraced sessions share one
 *     Disconnect and one Don't Allow.
 *   - An agent is connected while it has a session on the servers
 *     (KoiAgents.agents). That ends when it quits, the connector drops the
 *     session (30 idle minutes) or the user disconnects it.
 *   - Steps: what each agent does, in words, and the moment it acts
 *     (KoiAgentSteps.sys.mjs).
 *   - Tabs: each agent works in a folder of its own, in the background, and
 *     sees only its tabs (KoiAgentTabs.sys.mjs). Its connector gone a moment
 *     after its session ended or later (GONE_MS, POLL_MS; an idle drop keeps
 *     it), or Allow agents off, releases its folders into ordinary ones.
 *
 * Windows listen on "koi-agents" (state changed) and answer the prompt
 * through window.gKoiAgents.ask(). */

import { BrowserWindowTracker } from "resource:///modules/BrowserWindowTracker.sys.mjs";
import { KoiAgentOrigin } from "chrome://browser/content/koi-agents/KoiAgentOrigin.sys.mjs";
import { KoiAgentSteps } from "chrome://browser/content/koi-agents/KoiAgentSteps.sys.mjs";
import { KoiAgentTabs } from "chrome://browser/content/koi-agents/KoiAgentTabs.sys.mjs";
import { RemoteControlServers } from "moz-src:///browser/components/remotecontrol/RemoteControlServers.sys.mjs";
import { clearTimeout, setTimeout } from "resource://gre/modules/Timer.sys.mjs";
import { RemoteAgent } from "chrome://remote/content/components/RemoteAgent.sys.mjs";
import { WebDriverBiDi } from "chrome://remote/content/webdriver-bidi/WebDriverBiDi.sys.mjs";
import {
  ConnectionPrompt,
  ConnectionPromptResult,
} from "chrome://remote/content/shared/webdriver/ConnectionPrompt.sys.mjs";

const ENABLED_PREF = "koi.agents.enabled";
const SHOWN_PREF = "koi.agents.shown";
const MARIONETTE_PORT_PREF = "marionette.port";
const REMOTE_AGENT_PORT = 9222;
const DENY_MS = 60 * 1000;
// How long after an agent's session ends Koi looks for its connector: one
// that quits drops the connection a moment before it exits.
const GONE_MS = 5 * 1000;
// How often Koi looks again while a disconnected agent keeps folders: its
// connector can quit long after an idle drop or a Disconnect, unannounced.
const POLL_MS = 60 * 1000;
// Agents' colours: blue for the first, then Koi's folder colours in turn.
const COLORS = ["cyan", "orange", "yellow", "pink", "green", "red"];

// What an agent runs to reach Koi. The connector is pinned to the release
// Koi was tested with, since a new one can rename or drop tools; bump it
// after testing. Its tool modules are its developer preset (the default set
// plus console and network) without the profiler, debugger, screencasts,
// extensions and downloads: coding agents rarely call them, and a client
// that loads every tool definition up front pays for each on every turn.
const SERVER = [
  "npx",
  "-y",
  "@mozilla/firefox-devtools-mcp@0.10.7",
  "--connect-existing",
  "--lookup-marionette-port",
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
// Where Marionette writes the port files (RemoteControlServers.sys.mjs).
const PORT_FILES = PathUtils.join(HOME, ".firefox-devtools-mcp", "instances");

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
// Set when KoiAgentTabs.install refused: the servers stay down.
let installFailed = false;
if (!LAUNCHED_FOR_AUTOMATION) {
  const sessionKey = session => KoiAgents.agentOf(session)?.key ?? null;
  try {
    KoiAgentTabs.install(sessionKey);
    KoiAgentSteps.install(sessionKey);
  } catch (e) {
    console.error(e);
    installFailed = true;
  }
}

let allowed = false;
let problem = null;
let queue = Promise.resolve();
// The user's answers by agent key ("untraced" for all untraced sessions):
// the agents disconnected, which ask again, and when Don't Allow refused one.
const askAgain = new Set();
const deniedAt = new Map();
// The agents let in, by key: {key, name, color, connectedAt, pid,
// answerKey}.
const agents = new Map();
// The origin Firefox passes to show() -> the key of the agent let in on it,
// and the session it then makes -> that key.
const askers = new WeakMap();
const bySession = new WeakMap();
let untraced = 0;

// The open sessions, several at once.
const sessions = () => RemoteAgent.webDriverBiDi?.sessions ?? [];

// Lets an agent in on a session: its entry gets a name no other connected
// agent has ("demo 2"), its folders take the name, and tabs shared while no
// agent was connected are its.
function admit(asker, origin) {
  let agent = agents.get(asker.key);
  if (!agent) {
    const color = agents.size
      ? COLORS[(agents.size - 1) % COLORS.length]
      : "blue";
    agent = {
      key: asker.key,
      color,
      pid: asker.pid,
      answerKey: asker.answerKey,
    };
    agents.set(agent.key, agent);
  }
  const taken = KoiAgents.agents
    .filter(other => other != agent)
    .map(other => other.name);
  agent.name = asker.name;
  for (let n = 2; taken.includes(agent.name); n++) {
    agent.name = `${asker.name} ${n}`;
  }
  agent.connectedAt = Date.now();
  askers.set(origin, agent.key);
  KoiAgentTabs.rename(agent.key, agent.name, agent.color);
  for (const tab of KoiAgentTabs.tabsOf("")) {
    KoiAgentTabs.share(tab, agent.key);
  }
  return ConnectionPromptResult.ALLOW;
}

const isConnected = key => KoiAgents.agents.some(agent => agent.key == key);

// The agents with folders but no session: an idle drop, a Disconnect, or a
// connector that quit.
const waiting = () =>
  [...agents.keys()].filter(
    key => !isConnected(key) && KoiAgentTabs.tabsOf(key).length
  );

// An agent that never comes back: its connector quit (not an idle drop), or
// it was untraced and cannot be recognised.
async function releaseIfGone(key) {
  if (!isConnected(key) && !(await KoiAgentOrigin.alive(agents.get(key).pid))) {
    KoiAgentTabs.release(key);
    notify();
  }
}

let looking;
function lookForGone(delay) {
  clearTimeout(looking);
  looking = setTimeout(async () => {
    await Promise.all(
      waiting().map(key => releaseIfGone(key).catch(console.error))
    );
    if (waiting().length) {
      lookForGone(POLL_MS);
    }
  }, delay);
}

// Firefox announces a session before WebDriverBiDi lists it
// (WebDriverBiDi.sys.mjs createSession), so this looks a moment later.
RemoteControlServers.addListener(() =>
  Promise.resolve().then(() => {
    if (waiting().length) {
      lookForGone(GONE_MS);
    }
    notify();
  })
);

const firefoxShow = ConnectionPrompt.show;
// One prompt at a time: an agent that asks while it is up waits for its
// answer.
let asking = Promise.resolve();
ConnectionPrompt.show = function (origin = {}) {
  const answer = asking.then(() => ask.call(this, origin));
  asking = answer.catch(() => {});
  return answer;
};

async function ask(origin) {
  const traced =
    origin.clientPort && (await KoiAgentOrigin.lookup(origin.clientPort));
  const asker = traced
    ? { ...traced, answerKey: traced.key }
    : { key: `untraced:${++untraced}`, name: "Agent", answerKey: "untraced" };
  const { answerKey } = asker;
  if (allowed && !askAgain.has(answerKey)) {
    return admit(asker, origin);
  }
  if (Date.now() - (deniedAt.get(answerKey) ?? -Infinity) < DENY_MS) {
    return ConnectionPromptResult.DENY;
  }
  // The frontmost window with a toolbar: popups have no agents UI. With no
  // window open (macOS keeps running), Firefox's own modal asks.
  const win = BrowserWindowTracker.getTopWindow();
  if (!win?.gKoiAgents) {
    const result = await firefoxShow.call(this);
    return result == ConnectionPromptResult.ALLOW
      ? admit(asker, origin)
      : result;
  }
  const answer = await win.gKoiAgents.ask();
  if (answer) {
    allowed = true;
    askAgain.delete(answerKey);
    return admit(asker, origin);
  }
  if (answer === false) {
    deniedAt.set(answerKey, Date.now());
  }
  return ConnectionPromptResult.DENY;
}

// Firefox makes the session after the prompt let it in; it is that agent's,
// and the panel can show it now.
const { createSession } = WebDriverBiDi.prototype;
WebDriverBiDi.prototype.createSession = async function (
  capabilities,
  flags,
  connection,
  origin = {}
) {
  const session = await createSession.call(
    this,
    capabilities,
    flags,
    connection,
    origin
  );
  bySession.set(session, askers.get(origin));
  notify();
  return session;
};

// Firefox removes its port file when the servers stop or Koi quits
// (Marionette.sys.mjs uninit), but not after a crash or a kill, and the
// connector's lookup fails when the newest file is such a one. Another
// profile's Koi listens on the port in its file; nothing does on a stale
// one's.
async function prunePortFiles() {
  for (const path of await IOUtils.getChildren(PORT_FILES, {
    ignoreAbsent: true,
  })) {
    if (
      path.endsWith(".port") &&
      portFree(Number(await IOUtils.readUTF8(path)))
    ) {
      await IOUtils.remove(path, { ignoreAbsent: true });
    }
  }
}

async function startServers() {
  if (installFailed) {
    problem = "error";
    return;
  }
  // Marionette saves the port it bound into its pref (server.sys.mjs
  // TCPListener.start), so the profile's own value goes back afterwards.
  const savedPort = Services.prefs.prefHasUserValue(MARIONETTE_PORT_PREF)
    ? Services.prefs.getIntPref(MARIONETTE_PORT_PREF)
    : null;
  Services.prefs.setIntPref(MARIONETTE_PORT_PREF, 0);
  try {
    // RemoteControlServers.start() would take 9222 only, and leaves a
    // running Remote Agent alone.
    await RemoteAgent.startAtRuntime({
      isBrowserAutomation: false,
      port: portFree(REMOTE_AGENT_PORT) ? REMOTE_AGENT_PORT : 0,
    });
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

  /** Allow agents: the user's setting. */
  get enabled() {
    return Services.prefs.getBoolPref(ENABLED_PREF, false);
  },

  /**
   * Agent Connect's button is in the tab row: switched on from ☰, and held
   * on while Allow agents is, so a browser that listens always shows it.
   */
  get shown() {
    return this.enabled || Services.prefs.getBoolPref(SHOWN_PREF, false);
  },

  /** True while the servers are up, waiting for an agent or serving one. */
  get listening() {
    return RemoteControlServers.runningDynamically;
  },

  /** True once an agent was allowed, until Koi quits or agents go off. */
  get allowed() {
    return allowed;
  },

  /** "error" while the servers are down although enabled. */
  get problem() {
    return problem;
  },

  /**
   * Makes this profile's Koi the one an agent starting now joins: the
   * connector takes the newest port file. koi-agents.js calls it as one of
   * its windows comes to the front.
   */
  claimNewAgents() {
    if (this.listening) {
      IOUtils.setModificationTime(
        PathUtils.join(PORT_FILES, `${Services.appinfo.processID}.port`)
      ).catch(console.error);
    }
  },

  /** @param {boolean} on Turns Allow agents on or off. */
  setEnabled(on) {
    allowed &&= on;
    Services.prefs.setBoolPref(ENABLED_PREF, on);
    return sync();
  },

  /**
   * @param {boolean} on Shows or hides the button. Hiding it turns Allow
   *   agents off too.
   */
  setShown(on) {
    Services.prefs.setBoolPref(SHOWN_PREF, on);
    if (!on) {
      return this.setEnabled(false);
    }
    notify();
    return Promise.resolve();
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

  /**
   * The agents with a session open.
   *
   * @returns {Array<object>}
   */
  get agents() {
    return sessions()
      .map(session => this.agentOf(session))
      .filter(Boolean);
  },

  /**
   * The agent a session belongs to.
   *
   * @param {WebDriverSession} [session]
   * @returns {object|undefined}
   */
  agentOf(session) {
    return agents.get(bySession.get(session));
  },

  /**
   * Ends an agent's session; it asks again next time. The servers keep
   * waiting.
   *
   * @param {string} key
   */
  disconnect(key) {
    askAgain.add(agents.get(key).answerKey);
    for (const session of sessions()) {
      if (this.agentOf(session)?.key == key) {
        RemoteAgent.webDriverBiDi.deleteSession(session);
      }
    }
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
   * @returns {Promise<boolean>} Whether Claude Code runs this Koi's command:
   *   an entry from an older Koi counts as missing, so Add replaces it.
   */
  async claudeHasKoi() {
    try {
      const koi = (await IOUtils.readJSON(CLAUDE_CONFIG)).mcpServers?.koi;
      return !!koi && [koi.command, ...koi.args].join(" ") == this.setup;
    } catch {
      return false;
    }
  },

  /** @returns {Promise<boolean>} Whether `claude mcp add` succeeded. */
  async addToClaude() {
    const command = await this.claudePath();
    if (!command) {
      return false;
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
      return (
        (await claude(["add", "--scope", "user", "koi", "--", ...SERVER])) === 0
      );
    } catch (error) {
      // A claude that exists but will not run.
      console.error(error);
      return false;
    }
  },
};
