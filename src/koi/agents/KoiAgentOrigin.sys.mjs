/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* Who an agent is: the connector process behind a Marionette connection,
 * and the git repository it works in (KoiAgents.sys.mjs).
 *
 * Firefox passes the client port of the connection that asks for a session
 * (server.sys.mjs). The other end of it is geckodriver, which the connector
 * started; the connector runs in the folder Claude Code started it in, its
 * project's. A linked worktree counts as its main repository. */

import { Subprocess } from "resource://gre/modules/Subprocess.sys.mjs";

const PS = "/bin/ps";

// What a command prints on stdout.
async function run(command, ...args) {
  const proc = await Subprocess.call({ command, arguments: args });
  let text = "";
  let chunk;
  while ((chunk = await proc.stdout.readString())) {
    text += chunk;
  }
  await proc.wait();
  return text;
}

// What lsof prints. macOS kills lsof when Koi starts it (SIGKILL, before it
// prints anything) but not when a shell does, so a shell starts it.
function lsof(...args) {
  return run("/bin/sh", "-c", '/usr/sbin/lsof "$@" | /bin/cat', "sh", ...args);
}

// The values of one field in lsof's -F output ("p123", "n/path").
function field(text, name) {
  return text
    .split("\n")
    .filter(line => line.startsWith(name))
    .map(line => line.slice(1));
}

// The repository a folder is in: its main worktree's folder name, or null.
async function repository(folder) {
  for (let dir = folder; dir; dir = PathUtils.parent(dir)) {
    const git = PathUtils.join(dir, ".git");
    let info;
    try {
      info = await IOUtils.stat(git);
    } catch {
      continue;
    }
    if (info.type == "directory") {
      return PathUtils.filename(dir);
    }
    // A linked worktree's .git file points into the main repository's .git.
    const gitdir = (await IOUtils.readUTF8(git)).match(/^gitdir: (.+)$/m)?.[1];
    const main = gitdir?.match(/^(.+)\/\.git\/worktrees\/[^/]+\/?$/)?.[1];
    return PathUtils.filename(main ?? dir);
  }
  return null;
}

export const KoiAgentOrigin = {
  /**
   * The agent behind a Marionette connection.
   *
   * @param {number} clientPort The connection's port on the client's end.
   * @returns {Promise<{key: string, name: string, pid: number}|null>} Keyed
   *   by the connector's process id and named after its repository ("Agent"
   *   outside one), or null when the connection cannot be traced.
   */
  async lookup(clientPort) {
    try {
      const own = String(Services.appinfo.processID);
      const peer = field(
        await lsof("-nP", `-iTCP:${clientPort}`, "-sTCP:ESTABLISHED", "-Fp"),
        "p"
      ).find(pid => pid != own);
      if (!peer) {
        return null;
      }
      const connector = (await run(PS, "-o", "ppid=", "-p", peer)).trim();
      if (!connector) {
        return null;
      }
      const [cwd] = field(
        await lsof("-a", "-p", connector, "-d", "cwd", "-Fn"),
        "n"
      );
      return {
        key: `pid:${connector}`,
        name: (cwd && (await repository(cwd))) || "Agent",
        pid: Number(connector),
      };
    } catch (e) {
      console.error(e);
      return null;
    }
  },

  /**
   * Whether an agent's connector still runs, so it can come back.
   *
   * @param {number} [pid] Its connector's (lookup); none for an untraced
   *   agent, which cannot come back.
   * @returns {Promise<boolean>}
   */
  async alive(pid) {
    return !!pid && !!(await run(PS, "-o", "pid=", "-p", String(pid))).trim();
  },
};
