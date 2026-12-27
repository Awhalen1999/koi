/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* What Koi brings over from Safari, Chrome and Firefox, a browser profile at
 * a time, all of it into the Koi profile that is running. The setup's Import
 * page (koi-onboarding.js) and a new profile's editor (koi-profiles.js) show
 * it.
 *
 * The work is done by Firefox's migrators (MigratorBase.sys.mjs), used
 * directly: Chrome's as it is, Safari's taught about Safari's profiles, and
 * one written here for Firefox, which has none for itself outside a profile
 * refresh. Another browser is another line in BROWSERS. */

import { ChromeProfileMigrator } from "moz-src:///browser/components/migration/ChromeProfileMigrator.sys.mjs";
import { FileUtils } from "resource://gre/modules/FileUtils.sys.mjs";
import { MigrationUtils } from "moz-src:///browser/components/migration/MigrationUtils.sys.mjs";
import { MigratorBase } from "moz-src:///browser/components/migration/MigratorBase.sys.mjs";
import { PlacesUtils } from "resource://gre/modules/PlacesUtils.sys.mjs";
import { SafariProfileMigrator } from "moz-src:///browser/components/migration/SafariProfileMigrator.sys.mjs";

const lazy = {};

ChromeUtils.defineESModuleGetters(lazy, {
  AddonManager: "resource://gre/modules/AddonManager.sys.mjs",
});

const { BOOKMARKS, HISTORY, PASSWORDS, EXTENSIONS } =
  MigrationUtils.resourceTypes;

const LIBRARY = PathUtils.join(
  Services.dirsvc.get("Home", Ci.nsIFile).path,
  "Library"
);

// Visits kept of a page, the newest, as Firefox's migrators do: enough for
// the address field to rank it.
const VISITS = 5;

// Reading a browser's files ---------------------------------------------------

/**
 * @param {string} path A database its browser may have open.
 * @param {string} sql
 * @returns {Promise<Array[]>} The rows, each an array of its columns.
 */
const query = async (path, sql) =>
  (await MigrationUtils.getRowsFromDBWithoutLocks(path, path, sql)).map(row =>
    Array.from({ length: row.numEntries }, (_, i) => row.getResultByIndex(i))
  );

// One kind of thing to bring, in the shape a migrator hands it over.
const resource = (type, bring) => ({
  type,
  migrate: done =>
    bring().then(
      () => done(true),
      error => {
        console.error(error);
        done(false);
      }
    ),
});

/**
 * @param {string} path The database.
 * @param {string} visits A query for every visit: url, title, time (in
 *   milliseconds, by that name) and Places' transition type.
 */
const history = (path, visits) =>
  resource(HISTORY, async () => {
    const since = Date.now() - MigrationUtils.HISTORY_MAX_AGE_IN_MILLISECONDS;
    const found = await query(
      path,
      `SELECT * FROM (${visits}) WHERE time > ${since} ORDER BY time DESC`
    );
    const pages = [...Map.groupBy(found, ([url]) => url)]
      .filter(([url]) => URL.canParse(url))
      .map(([url, all]) => ({
        url: new URL(url),
        title: all[0][1] ?? "",
        visits: all.slice(0, VISITS).map(([, , time, transition]) => ({
          date: new Date(time),
          transition,
        })),
      }));
    if (pages.length) {
      await MigrationUtils.insertVisitsWrapper(pages);
    }
  });

// Safari ------------------------------------------------------------------------

/**
 * Firefox's migrator knows only Safari's first profile. Every other has a
 * history of its own in Safari's container, in the same format, and one set
 * of bookmarks serves them all. A profile's id is its history's path.
 */
class Safari extends SafariProfileMigrator {
  #broughtBookmarks = false;

  async getSourceProfiles() {
    const container = PathUtils.join(
      LIBRARY,
      ...["Containers", "com.apple.Safari", "Data", "Library", "Safari"]
    );
    const first = PathUtils.join(LIBRARY, "Safari", "History.db");
    // The first profile has no name until its user gives it one. The
    // container is behind a door of its own: if macOS keeps it shut, the
    // first profile is still there to bring.
    const profiles = await query(
      PathUtils.join(container, "SafariTabs.db"),
      `SELECT external_uuid, title FROM bookmarks
       WHERE subtype = 2 ORDER BY order_index`
    ).catch(() => [["DefaultProfile", ""]]);

    const found = [];
    for (const [uuid, title] of profiles) {
      const id =
        uuid == "DefaultProfile"
          ? first
          : PathUtils.join(container, "Profiles", uuid, "History.db");
      // The first has the bookmarks too, so it counts without a history.
      if (id == first || (await IOUtils.exists(id))) {
        found.push({ id, name: title || "Personal" });
      }
    }
    return found;
  }

  async getResources({ id }) {
    const resources = await super.getResources();
    const bookmarks = resources.find(({ type }) => type == BOOKMARKS);
    return [
      // The first profile imported brings them for all.
      bookmarks && {
        type: BOOKMARKS,
        migrate: done => {
          if (this.#broughtBookmarks) {
            done(true);
          } else {
            this.#broughtBookmarks = true;
            bookmarks.migrate(done);
          }
        },
      },
      // Safari's clock starts in 2001. It does not say how a page was
      // reached, so a visit is a typed one, as in Firefox's migrator.
      (await IOUtils.exists(id)) &&
        history(
          id,
          `SELECT url, title, visit_time * 1000 + 978307200000 AS time,
             ${PlacesUtils.history.TRANSITIONS.TYPED}
           FROM history_visits JOIN history_items i ON i.id = history_item
           WHERE load_successful AND redirect_destination IS NULL`
        ),
    ].filter(Boolean);
  }
}

// Firefox -----------------------------------------------------------------------

/** Its profile is Koi's own format. A profile's id is its folder's path. */
class Firefox extends MigratorBase {
  static get key() {
    return "firefox";
  }

  static get brandImage() {
    return "chrome://browser/content/koi-onboarding/firefox.png";
  }

  async getSourceProfiles() {
    const home = PathUtils.join(LIBRARY, "Application Support", "Firefox");
    const list = PathUtils.join(home, "profiles.ini");
    if (!(await IOUtils.exists(list))) {
      return [];
    }
    const ini = Cc["@mozilla.org/xpcom/ini-parser-factory;1"]
      .getService(Ci.nsIINIParserFactory)
      .createINIParser(new FileUtils.File(list));

    const found = [];
    for (const section of ini.getSections()) {
      if (!section.startsWith("Profile")) {
        continue;
      }
      const keys = [...ini.getKeys(section)];
      const get = key =>
        keys.includes(key) ? ini.getString(section, key) : "";
      // The profiles a user makes in Firefox itself are one entry here, and
      // are listed in a database of their own.
      const group = PathUtils.join(
        home,
        "Profile Groups",
        `${get("StoreID")}.sqlite`
      );
      const profiles = (await IOUtils.exists(group))
        ? await query(group, "SELECT path, name FROM Profiles ORDER BY id")
        : [[get("Path"), get("Name")]];
      for (const [path, name] of profiles) {
        const id = path.startsWith("/")
          ? path
          : PathUtils.joinRelative(home, path);
        // Firefox makes a second profile for itself that is never opened.
        if (await IOUtils.exists(PathUtils.join(id, "places.sqlite"))) {
          found.push({ id, name });
        }
      }
    }
    return found;
  }

  async getResources({ id }) {
    const places = PathUtils.join(id, "places.sqlite");
    const extensions = await this.#extensions(id);
    return [
      resource(BOOKMARKS, async () => {
        const urls = await this.#bringBookmarks(places);
        const icons = PathUtils.join(id, "favicons.sqlite");
        await this.#bringIcons(icons, urls).catch(console.error);
      }),
      history(
        places,
        `SELECT url, title, visit_date / 1000 AS time, visit_type
         FROM moz_historyvisits JOIN moz_places p ON p.id = place_id
         WHERE NOT hidden`
      ),
      extensions.length &&
        resource(EXTENSIONS, () => this.#bringExtensions(extensions)),
    ].filter(Boolean);
  }

  async #bringBookmarks(places) {
    const { TYPE_BOOKMARK, TYPE_FOLDER, menuGuid, toolbarGuid, unfiledGuid } =
      PlacesUtils.bookmarks;
    const items = Map.groupBy(
      await query(
        places,
        `SELECT parent.guid, b.guid, b.type, b.title, url
         FROM moz_bookmarks b JOIN moz_bookmarks parent ON parent.id = b.parent
         LEFT JOIN moz_places p ON p.id = b.fk
         -- The folder every new Firefox starts with.
         WHERE NOT (b.type = ${TYPE_FOLDER} AND b.title = 'Mozilla Firefox')
         ORDER BY b.position`
      ),
      ([parent]) => parent
    );
    const inside = folder =>
      (items.get(folder) ?? [])
        // Places' own queries ("Most Visited") are place: addresses.
        .filter(
          ([, , type, , url]) =>
            type != TYPE_BOOKMARK ||
            (URL.canParse(url) && !url.startsWith("place:"))
        )
        .map(([, guid, type, title, url]) => ({
          type,
          ...(type == TYPE_BOOKMARK && { title: title ?? "", url }),
          ...(type == TYPE_FOLDER && {
            title: title ?? "",
            children: inside(guid),
          }),
        }));
    for (const root of [toolbarGuid, menuGuid, unfiledGuid]) {
      const children = inside(root);
      if (children.length) {
        await MigrationUtils.insertManyBookmarksWrapper(children, root);
      }
    }
    return [...items.values()].flat().map(([, , , , url]) => url);
  }

  // The icon Firefox saved for each bookmark, so that none is a globe until
  // it is visited: the page's own, or its site's favicon.ico.
  async #bringIcons(favicons, urls) {
    const pages = urls.filter(url => /^https?:/.test(url));
    const quoted = pages.map(url => `'${url.replaceAll("'", "''")}'`);
    const found = await query(
      favicons,
      // The last of a page's icons is the one kept: the largest, and a touch
      // icon (the only flag there is) if it has no other.
      `SELECT page_url, icon_url, data FROM moz_icons i
       LEFT JOIN moz_icons_to_pages ON icon_id = i.id
       LEFT JOIN moz_pages_w_icons p ON p.id = page_id
       WHERE root OR page_url IN (${quoted})
       ORDER BY flags DESC, width`
    );
    const icons = new Map();
    for (const [page, url, data] of found) {
      // Firefox saves PNGs, which Places knows by their bytes whatever they
      // are called, and SVGs, which it may not.
      const image = `data:image/svg+xml;base64,${new Uint8Array(data).toBase64()}`;
      icons.set(page, { url, image }).set(url, { url, image });
    }
    const uri = spec => Services.io.newURI(spec);
    for (const page of pages) {
      const icon =
        icons.get(page) ?? icons.get(new URL("/favicon.ico", page).href);
      if (icon) {
        await PlacesUtils.favicons
          .setFaviconForPage(uri(page), uri(icon.url), uri(icon.image))
          // Of a bookmark that was left out, such as Firefox's own.
          .catch(() => {});
      }
    }
  }

  // The files of the extensions its user added and has on.
  async #extensions(profile) {
    const { addons } = await IOUtils.readJSON(
      PathUtils.join(profile, "extensions.json")
    ).catch(() => ({ addons: [] }));
    return addons
      .filter(
        ({ type, location, userDisabled }) =>
          type == "extension" && location == "app-profile" && !userDisabled
      )
      .map(({ id }) => ({
        id,
        file: PathUtils.join(profile, "extensions", `${id}.xpi`),
      }));
  }

  // From Firefox's own copies: no download, and the same versions.
  async #bringExtensions(extensions) {
    for (const { id, file } of extensions) {
      if (!(await lazy.AddonManager.getAddonByID(id))) {
        const install = await lazy.AddonManager.getInstallForFile(
          new FileUtils.File(file)
        );
        await install.install();
      }
    }
  }
}

// The rows ----------------------------------------------------------------------

// In the order the Import page lists them, with all that each can bring.
const BROWSERS = [
  {
    name: "Chrome",
    migrator: new ChromeProfileMigrator(),
    types: BOOKMARKS | HISTORY | PASSWORDS,
  },
  {
    name: "Safari",
    migrator: new Safari(),
    types: BOOKMARKS | HISTORY,
  },
  {
    name: "Firefox",
    migrator: new Firefox(),
    types: BOOKMARKS | HISTORY | EXTENSIONS,
  },
];

// Each kind of thing: its bit, its name, and one of it.
const KINDS = [
  [BOOKMARKS, "bookmarks", "bookmark"],
  [HISTORY, "history", "page"],
  [PASSWORDS, "passwords", "password"],
  [EXTENSIONS, "extensions", "extension"],
];

// How many of each Koi has, in the same order. MigrationUtils keeps a count
// of its own, but of folders and visits too.
const holds = async () => {
  const places = await PlacesUtils.promiseDBConnection();
  const [row] = await places.execute(
    `SELECT (SELECT count(*) FROM moz_bookmarks WHERE type = 1),
       (SELECT count(DISTINCT place_id) FROM moz_historyvisits)`
  );
  return [
    row.getResultByIndex(0),
    row.getResultByIndex(1),
    await Services.logins.countLoginsAsync("", "", ""),
    (await lazy.AddonManager.getAddonsByTypes(["extension"])).length,
  ];
};

// "A, b and c": British English has no comma before the "and".
const sentence = words =>
  new Intl.ListFormat("en-GB")
    .format(words)
    .replace(/^./, c => c.toUpperCase());

const brings = types =>
  sentence(KINDS.filter(([type]) => types & type).map(([, name]) => name));

// A row for each of a browser's profiles that has something to bring.
const rowsOf = async browser => {
  const { name, migrator } = browser;
  const icon = migrator.constructor.brandImage;
  // macOS keeps Safari's folder shut until the user opens it (open(), below),
  // and its profiles' names are in there too.
  if (!(await migrator.hasPermissions())) {
    return (await migrator.canGetPermissions())
      ? [{ browser, icon, name, brings: brings(browser.types), locked: true }]
      : [];
  }
  const rows = [];
  for (const profile of await migrator.getSourceProfiles()) {
    const types = (await migrator.getMigrateData(profile)) & browser.types;
    if (types) {
      rows.push({ browser, icon, name, profile, types, brings: brings(types) });
    }
  }
  if (rows.length > 1) {
    for (const row of rows) {
      row.own = row.profile.name;
      row.name += ` (${row.own})`;
    }
  }
  return rows;
};

export const KoiImport = {
  /**
   * @returns {Promise<{icon: string, name: string, own?: string,
   *   brings: string, locked?: boolean}[]>} Every browser profile on this Mac
   *   with something to bring, those of the browser links open in first. `own`
   *   is its own name, if its browser has several. A locked one goes to open()
   *   before import().
   */
  async rows() {
    const rows = await Promise.all(
      BROWSERS.map(browser =>
        rowsOf(browser).catch(error => {
          console.error(error);
          return [];
        })
      )
    );
    const main = Cc["@mozilla.org/uriloader/external-protocol-service;1"]
      .getService(Ci.nsIExternalProtocolService)
      .getApplicationDescription("https");
    return rows
      .flat()
      .sort(
        (a, b) => main.endsWith(b.browser.name) - main.endsWith(a.browser.name)
      );
  },

  /**
   * Asks for the folder of a locked row, in macOS's own dialog.
   *
   * @param {object} row
   * @param {Window} window The dialog's.
   * @returns {Promise<object[]>} The browser's rows, or none after a no.
   */
  async open(row, window) {
    return (await row.browser.migrator.getPermissions(window))
      ? rowsOf(row.browser)
      : [];
  },

  /**
   * One at a time: what came is the difference it made.
   *
   * @param {object} row
   * @returns {Promise<{came: string, whole: boolean}>} What came over, in
   *   words, none if nothing could, and whether that was all of it.
   */
  async import(row) {
    const { browser, profile, types } = row;
    const before = await holds();
    let whole = true;
    await browser.migrator.migrate(types, false, profile, (_type, success) => {
      whole &&= success;
    });
    const after = await holds();
    const came = KINDS.map(([, , one], index) => {
      const count = after[index] - before[index];
      return count && `${count.toLocaleString()} ${one}${count > 1 ? "s" : ""}`;
    }).filter(Boolean);
    return {
      came: came.length || !whole ? sentence(came) : "Nothing new to bring",
      whole,
    };
  },
};
