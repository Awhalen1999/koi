// The scene for the Settings window and the window's color, 0.6.0
// (scripts/picture.sh): Settings over a tinted browser window, which is large
// enough to show around it.
Services.prefs.setStringPref("koi.tint", "pink");
window.resizeTo(1000, 718);
const tabs = ["serif", "grotesk", "light"].map(open);
for (const tab of tabs) {
  gBrowser.selectedTab = tab;
  await sleep(500);
}
gBrowser.selectedTab = tabs[0];
closeBlank();
window.openPreferences();
await sleep(1500);
const settings = Services.wm.getMostRecentWindow("Koi:Settings");
settings.moveTo(window.screenX + 140, window.screenY + 150);
settings.document.querySelectorAll("nav > button")[1].click();
// The capture brings the browser window forward, which would cover Settings.
window.focus = () => settings.focus();
