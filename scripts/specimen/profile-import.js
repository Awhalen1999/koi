// The scene for importing into a profile, 0.7.2 (scripts/picture.sh): New
// Profile, with a profile of the VM's Chrome picked.
const { SelectableProfileService: service } = ChromeUtils.importESModule(
  "resource:///modules/profiles/SelectableProfileService.sys.mjs"
);
const { KoiProfiles } = ChromeUtils.importESModule(
  "chrome://browser/content/koi-profiles/KoiProfiles.sys.mjs"
);
await service.createNewProfile(false);
await KoiProfiles.setColor(service.currentProfile, "orange", window);

const tabs = ["grotesk", "serif"].map(open);
for (const tab of tabs) {
  gBrowser.selectedTab = tab;
  await sleep(500);
}
gBrowser.selectedTab = tabs[0];
closeBlank();

const { document } = window;
const panel = document.getElementById("koi-profiles-panel");
const editor = document.getElementById("koi-profiles-editor");
panel.setAttribute("noautohide", "true");
panel.firstElementChild.setAttribute("mainViewId", editor.id);
editor.setAttribute("koi-new", "true");
editor.querySelector(".panel-header span").textContent = "New Profile";
window.focus();
await sleep(500);
await window.PanelMultiView.openPopup(
  panel,
  document.getElementById("koi-profiles-button"),
  "bottomright topright"
);
[...editor.querySelectorAll("menuitem")]
  .find(item => item.label == "Chrome (Work)")
  .doCommand();
// The card focuses the name once it is up.
await sleep(500);
editor.querySelector(".koi-profiles-name").blur();
