// The scene for asking before an agent acts, 0.8.0 (scripts/picture.sh): an
// agent at work in its folder, asking about a site. Marionette has this Koi, so
// no agent can connect: the module is told that one has.
const { KoiAgents } = ChromeUtils.importESModule(
  "chrome://browser/content/koi-agents/KoiAgents.sys.mjs"
);
const { KoiAgentTabs } = ChromeUtils.importESModule(
  "chrome://browser/content/koi-agents/KoiAgentTabs.sys.mjs"
);
KoiAgentTabs.install();
for (const state of ["enabled", "listening", "connected"]) {
  Object.defineProperty(KoiAgents, state, { get: () => true });
}
const tabs = ["light", "serif"].map(open);
for (const tab of tabs) {
  gBrowser.selectedTab = tab;
  await sleep(500);
}
gBrowser.selectedTab = tabs[0];
closeBlank();
KoiAgentTabs.share(tabs[1]);
window.focus();
await sleep(500);
window.gKoiAgents.ask({
  site: "specimen.koi",
  icon: tabs[1].getAttribute("image"),
});
