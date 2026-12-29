/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* Browser-window globals (koi/ is outside eslint.config.mjs's browser-window
 * paths). */
/* global gBrowser, gDialogBox, gURLBar, MozXULElement */

/* First launch: five short pages over the first browser window of a new
 * profile. It is the real window, where it opens and at the size it opens
 * at, with both rows and the page hidden underneath; at the end they fade
 * in and nothing has moved. A short film (koi-film.worker.js) opens it.
 *
 * MARKUP is every page, in order. PAGES is what each does besides going on
 * to the next, and one with nothing to ask is left out. The page on show is
 * named on the root, [koi-onboarding], which is all koi-onboarding.css
 * reads. KoiOnboarding.sys.mjs is the app-wide half. */

(() => {
  // Every window but a new profile's first stops here.
  if (Services.prefs.getBoolPref("koi.onboarding.done", false)) {
    return;
  }
  const { KoiOnboarding } = ChromeUtils.importESModule(
    "chrome://browser/content/koi-onboarding/KoiOnboarding.sys.mjs"
  );
  if (!KoiOnboarding.claim(window)) {
    return;
  }

  const root = document.documentElement;
  // Before anything is drawn, so the rows are never seen.
  root.setAttribute("koi-onboarding", "welcome");
  // In the middle of the screen: browser.xhtml puts a first window in the
  // corner, and Firefox has just given it its size (browser-init.js).
  addEventListener("MozBeforeInitialXULLayout", () => {
    const { availLeft, availTop, availWidth, availHeight } = screen;
    const x = availLeft + (availWidth - root.getAttribute("width")) / 2;
    const y = availTop + (availHeight - root.getAttribute("height")) / 2;
    root.setAttribute("screenX", Math.round(x));
    root.setAttribute("screenY", Math.round(y));
  });

  // Koi's icon as the Dock shows it, from the app itself.
  const APP_ICON = `moz-icon://${
    Services.io.newFileURI(
      Services.dirsvc.get("GreD", Ci.nsIFile).parent.parent
    ).spec
  }?size=128&amp;scale=2`;

  const MARKUP = `
    <html:div id="koi-onboarding" role="dialog" aria-label="Set Up Koi">
      <html:canvas class="koi-onboarding-film" aria-hidden="true"/>
      <html:div class="koi-onboarding-steps" aria-hidden="true"/>
      <html:button class="koi-onboarding-skip koi-onboarding-quiet">Skip Setup</html:button>
      <html:div class="koi-onboarding-pages">
        <html:section data-page="welcome">
          <html:div class="koi-onboarding-mark"/>
          <html:h1>Welcome to Koi</html:h1>
          <html:p>A simple, private browser. Let’s set it up.</html:p>
          <html:div class="koi-onboarding-actions">
            <html:button class="koi-onboarding-main">Get Started</html:button>
          </html:div>
        </html:section>

        <html:section data-page="import">
          <html:h2>Bring everything with you</html:h2>
          <html:p>Your old browser stays just as it is.</html:p>
          <html:div class="koi-onboarding-rows" role="group" aria-label="Browsers" tabindex="-1"/>
          <html:p class="koi-onboarding-note" role="status"/>
          <html:div class="koi-onboarding-actions">
            <html:button class="koi-onboarding-main">Import</html:button>
            <html:button class="koi-onboarding-next koi-onboarding-quiet">Not Now</html:button>
          </html:div>
        </html:section>

        <html:section data-page="extensions">
          <html:h2>Recommended extensions</html:h2>
          <html:p>Koi never tracks you. These extensions help stop websites from tracking you too.</html:p>
          <html:div class="koi-onboarding-rows">
            <html:label>
              <html:img src="chrome://browser/content/koi-onboarding/ublock-origin.png" alt=""/>
              <html:span><html:b>uBlock Origin</html:b><html:small>Blocks ads, pop-ups and trackers</html:small></html:span>
              <html:input type="checkbox" role="switch" value="ublock-origin" checked=""/>
            </html:label>
            <html:label>
              <html:img src="chrome://browser/content/koi-onboarding/privacy-badger.png" alt=""/>
              <html:span><html:b>Privacy Badger</html:b><html:small>Blocks hidden trackers</html:small></html:span>
              <html:input type="checkbox" role="switch" value="privacy-badger17"/>
            </html:label>
          </html:div>
          <html:p class="koi-onboarding-note" role="status"/>
          <html:div class="koi-onboarding-actions">
            <html:button class="koi-onboarding-main">Continue</html:button>
          </html:div>
        </html:section>

        <html:section data-page="color">
          <html:h2>Choose a window color</html:h2>
          <html:p>You can change it anytime in Settings.</html:p>
          <html:div class="koi-onboarding-colors" role="radiogroup" aria-label="Color"/>
          <html:b/>
          <html:div class="koi-onboarding-actions">
            <html:button class="koi-onboarding-main koi-onboarding-next">Continue</html:button>
          </html:div>
        </html:section>

        <html:section data-page="default">
          <html:h2>Make Koi your default browser</html:h2>
          <html:p>Links from Mail, Messages and your other apps will open in Koi.</html:p>
          <html:img src="${APP_ICON}" alt=""/>
          <html:div class="koi-onboarding-actions">
            <html:button class="koi-onboarding-main">Make Default</html:button>
            <html:button class="koi-onboarding-next koi-onboarding-quiet">Not Now</html:button>
          </html:div>
        </html:section>

        <html:button class="koi-onboarding-back koi-onboarding-quiet" aria-label="Back"/>
      </html:div>
    </html:div>
  `;

  // Settings' colours (koi-settings.js).
  const COLORS = [
    "None",
    "Blue",
    "Cyan",
    "Orange",
    "Yellow",
    "Pink",
    "Green",
    "Red",
  ];

  const el = (tag, properties = {}, ...children) => {
    const node = document.createElementNS("http://www.w3.org/1999/xhtml", tag);
    node.append(...children);
    return Object.assign(node, properties);
  };

  let layer;
  let sections;
  // The page on show, none once the setup is over, and since when.
  let current = null;
  let since = 0;
  let unlock;
  // Ends every listener on the window with the setup.
  const over = new AbortController();

  const mainOf = section => section.querySelector(".koi-onboarding-main");

  // Going from page to page -------------------------------------------------------

  const show = section => {
    current = section;
    since = performance.now();
    root.setAttribute("koi-onboarding", section.dataset.page);
    for (const other of sections) {
      other.classList.toggle("koi-onboarding-on", other == section);
    }
    // A dot for each page after Welcome.
    const step = sections.indexOf(section) - 1;
    [...layer.querySelector(".koi-onboarding-steps").children].forEach(
      (dot, index) => dot.classList.toggle("koi-onboarding-on", index == step)
    );
    mainOf(section).focus({ focusVisible: false });
  };

  const go = by => {
    const section = sections[sections.indexOf(current) + by];
    if (section) {
      show(section);
    } else {
      finish();
    }
  };

  // The menus and commands that are on go quiet until the end, as under one of
  // Firefox's dialogs (gDialogBox, browser.js). Quitting and minimizing stay.
  const lock = () => {
    const on = document.querySelectorAll(
      `:is(menubar > menu, command, key:not([command])):not(
        [disabled="true"], #cmd_quitApplication, #cmd_minimizeWindow)`
    );
    on.forEach(element => element.setAttribute("disabled", "true"));
    unlock = () => on.forEach(element => element.removeAttribute("disabled"));
  };

  const finish = () => {
    current = null;
    over.abort();
    KoiOnboarding.finish();
    unlock();
    root.setAttribute("koi-onboarding", "leaving");
    // Extensions open welcome pages of their own: they stay, behind this one.
    gBrowser.selectedTab = gBrowser.tabs[0];
    gURLBar.focus();
    // The empty tab draws what came over (koi-newtab.js).
    dispatchEvent(new Event("koi-setup-done"));
    // Once the rows have faded in (koi-onboarding.css).
    setTimeout(() => {
      root.removeAttribute("koi-onboarding");
      layer.remove();
    }, 700);
  };

  // What each page does -------------------------------------------------------------

  // Each gets its section and main button while Welcome is up, and returns
  // false if it has nothing to ask.
  const PAGES = {
    async import(section, main) {
      const { KoiImport } = ChromeUtils.importESModule(
        "chrome://browser/content/koi-onboarding/KoiImport.sys.mjs"
      );
      // tabindex, as Firefox makes a list that scrolls a stop of its own.
      const list = section.querySelector(".koi-onboarding-rows");
      const note = section.querySelector(".koi-onboarding-note");
      const notNow = main.nextElementSibling;
      // Each row's node, and what it stands for (KoiImport.rows). Once its
      // things are over, its box stays ticked and is done with: disabled.
      const rows = new Map();

      const picked = () =>
        [...rows.keys()].filter(
          ({ control }) => control.checked && !control.disabled
        );
      const settle = () => {
        const some = !!picked().length;
        const done = !some && !!list.querySelector(":disabled");
        main.textContent = done ? "Continue" : "Import";
        main.disabled = !some && !done;
        notNow.hidden = done;
      };
      const explain = () => {
        note.textContent = section.matches(".koi-onboarding-several")
          ? "Everything you pick goes into your main Koi profile. You can create more profiles later."
          : "";
      };
      // Puts rows where a node stands.
      const add = (found, place) => {
        const nodes = found.map(({ icon, name, brings }) =>
          el(
            "label",
            {},
            el("input", { type: "checkbox" }),
            el("img", { src: icon, alt: "" }),
            el(
              "span",
              {},
              el("b", { textContent: name }),
              el("small", { textContent: brings })
            )
          )
        );
        nodes.forEach((node, index) => rows.set(node, found[index]));
        nodes[0].control.checked = !found[0].locked;
        place.replaceWith(...nodes);
        rows.delete(place);

        const browsers = new Set([...rows.values()].map(row => row.browser));
        section.classList.toggle(
          "koi-onboarding-several",
          browsers.size < rows.size
        );
        explain();
        settle();
      };

      list.addEventListener("change", async ({ target }) => {
        const node = target.closest("label");
        const row = rows.get(node);
        // The tick is what asks macOS, and only a yes puts it in the box.
        if (row.locked) {
          target.checked = false;
          const opened = await KoiImport.open(row, window);
          if (opened.length) {
            add(opened, node);
          }
        }
        settle();
      });

      main.addEventListener("click", async () => {
        if (!picked().length) {
          go(1);
          return;
        }
        // Bookmarks brought twice are there twice, so from here on quitting
        // does not come back to the setup.
        KoiOnboarding.finish();
        list.inert = main.disabled = notNow.hidden = true;
        main.textContent = "Importing…";
        explain();
        for (const node of picked()) {
          const row = rows.get(node);
          const words = node.querySelector("small");
          words.textContent = "Importing…";
          node.scrollIntoView({ block: "nearest" });
          const { came, whole } = await KoiImport.import(row).catch(error => {
            console.error(error);
            return { came: "", whole: false };
          });
          words.textContent = came || row.brings;
          node.control.disabled = !!came;
          if (!whole) {
            note.textContent = `Koi could not bring everything from ${row.name}.`;
          }
        }
        list.inert = false;
        settle();
        if (current == section) {
          main.focus({ focusVisible: false });
        }
      });

      const found = await KoiImport.rows();
      if (!found.length) {
        return false;
      }
      add(found, list.appendChild(el("label")));
      return true;
    },

    extensions(section, main) {
      const note = section.querySelector(".koi-onboarding-note");
      main.addEventListener("click", async () => {
        const wanted = [...section.querySelectorAll(":checked:enabled")];
        main.disabled = true;
        main.textContent = "Adding…";
        note.textContent = "";
        try {
          // A slow network is not waited for: the rest arrives behind the
          // next pages.
          await Promise.race([
            Promise.all(
              wanted.map(({ value }) => KoiOnboarding.addExtension(value))
            ),
            new Promise(resolve => setTimeout(resolve, 4000)),
          ]);
          for (const input of wanted) {
            input.disabled = true;
          }
          if (current == section) {
            go(1);
          }
        } catch (error) {
          console.error(error);
          for (const input of wanted) {
            input.checked = false;
          }
          note.textContent =
            "Koi could not reach the add-ons site. You can add extensions later, from the menu.";
        }
        main.disabled = false;
        main.textContent = "Continue";
      });
    },

    color(section) {
      const dots = section.querySelector(".koi-onboarding-colors");
      const name = section.querySelector("b");
      const tint = Services.prefs.getStringPref("koi.tint");
      for (const color of COLORS) {
        const value = color.toLowerCase();
        const dot = el("input", {
          type: "radio",
          name: "koi-onboarding-color",
          value,
          title: color,
          checked: value == tint,
        });
        dot.style.setProperty(
          "--koi-onboarding-color",
          `var(--koi-folder-${value})`
        );
        dots.append(dot);
        if (dot.checked) {
          name.textContent = color;
        }
      }
      dots.addEventListener("change", ({ target }) => {
        Services.prefs.setStringPref("koi.tint", target.value);
        name.textContent = target.title;
      });
    },

    default(section, main) {
      // macOS asks the user itself and tells Koi nothing, so the answer is
      // read off the system until it is yes or the page is left. After a no
      // the page stays.
      let asking;
      main.addEventListener("click", () => {
        KoiOnboarding.makeDefault().catch(console.error);
        clearInterval(asking);
        asking = setInterval(() => {
          if (current != section) {
            clearInterval(asking);
          } else if (KoiOnboarding.isDefault) {
            go(1);
          }
        }, 500);
      });
      return !KoiOnboarding.isDefault;
    },
  };

  // Leaves out the pages with nothing to ask, or that failed.
  const prepare = async () => {
    for (const [name, fill] of Object.entries(PAGES)) {
      const section = layer.querySelector(`[data-page="${name}"]`);
      try {
        if ((await fill(section, mainOf(section))) !== false) {
          continue;
        }
      } catch (error) {
        console.error(error);
      }
      section.remove();
      sections.splice(sections.indexOf(section), 1);
    }
    layer
      .querySelector(".koi-onboarding-steps")
      .append(...sections.slice(1).map(() => el("i")));
  };

  // The film -------------------------------------------------------------------------

  // Plays once, under Welcome, whose mark and words wait for it while the
  // canvas is there (koi-onboarding.css). The canvas starts to fade as the
  // words arrive. Until then Welcome takes no answer, and a click or a key
  // cuts straight to it.
  const play = () => {
    since = Infinity;
    const film = layer.querySelector(".koi-onboarding-film");
    const worker = new Worker(
      "chrome://browser/content/koi-onboarding/koi-film.worker.js"
    );
    // By the first frame the window has its size.
    requestAnimationFrame(() => {
      film.width = innerWidth * devicePixelRatio;
      film.height = innerHeight * devicePixelRatio;
      const canvas = film.transferControlToOffscreen();
      const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
      worker.postMessage({ canvas, still }, [canvas]);
    });

    const playing = new AbortController();
    const arrive = () => {
      since = performance.now();
      playing.abort();
    };
    const end = () => {
      worker.terminate();
      film.remove();
    };
    const cut = () => {
      clearTimeout(late);
      arrive();
      end();
    };
    // A film that is not ready by now is not worth a black window.
    const late = setTimeout(cut, 8000);
    // Its light and the page's half start together, however long the worker
    // took to get here.
    worker.addEventListener("message", () => {
      clearTimeout(late);
      film.classList.add("koi-onboarding-playing");
      worker.postMessage("play");
    });
    film.addEventListener("animationstart", arrive);
    film.addEventListener("animationend", end);
    addEventListener("mousedown", cut, { signal: playing.signal });
    addEventListener("keydown", cut, { signal: playing.signal });
    // No WebGL to draw with.
    worker.addEventListener("error", cut);
  };

  // Starting -------------------------------------------------------------------------

  const build = () => {
    document.body.append(MozXULElement.parseXULToFragment(MARKUP));
    layer = document.getElementById("koi-onboarding");
    sections = [...layer.querySelectorAll("section")];
    lock();
    show(sections[0]);
    play();

    const ready = prepare();
    const [welcome] = sections;
    mainOf(welcome).addEventListener("click", async () => {
      await ready;
      if (current == welcome) {
        go(1);
      }
    });

    // One answer a page: the next one is under the pointer before it has
    // faded in, so the second click of a double click would answer it unread.
    layer.addEventListener(
      "click",
      event => {
        if (performance.now() - since < 400) {
          event.preventDefault();
          event.stopPropagation();
        }
      },
      true
    );
    layer.addEventListener("click", ({ target }) => {
      if (target.matches(".koi-onboarding-next")) {
        go(1);
      } else if (target.matches(".koi-onboarding-back")) {
        go(-1);
      } else if (target.matches(".koi-onboarding-skip")) {
        finish();
      }
    });

    const { signal } = over;
    // Return is the page's main action wherever the keyboard is, but on
    // another button; held down, it is still one Return. No shortcut works
    // but quit, hide and minimize: the lock leaves a dozen on (Settings, the
    // developer tools).
    addEventListener(
      "keydown",
      event => {
        const { key, metaKey, repeat, target } = event;
        // Quitting asks first, and the answer is not the page's.
        if (gDialogBox.isOpen) {
          return;
        }
        const barred = metaKey && !"qhm".includes(key);
        const held = key == "Enter" && repeat;
        if (barred || held) {
          event.preventDefault();
        } else if (key == "Enter" && !target.closest("button")) {
          mainOf(current).click();
        }
      },
      { capture: true, signal }
    );
    // Closing the window ends the setup; quitting leaves it for next time.
    // A quit closes the windows before it counts as shutting down
    // (nsAppStartup.cpp), so both are asked.
    addEventListener(
      "unload",
      () => {
        const { attemptingQuit, shuttingDown } = Services.startup;
        if (!attemptingQuit && !shuttingDown) {
          KoiOnboarding.finish();
        }
      },
      { signal }
    );
  };

  addEventListener(
    "DOMContentLoaded",
    () => {
      // Whatever goes wrong here, a new user must still get a browser.
      try {
        build();
      } catch (error) {
        console.error(error);
        KoiOnboarding.finish();
        root.removeAttribute("koi-onboarding");
        layer?.remove();
      }
    },
    { once: true }
  );
})();
