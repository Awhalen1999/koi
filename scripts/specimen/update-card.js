// The scene for the update card, 0.5.3 (scripts/picture.sh). A dev build has
// no updater, so the card is told what to show: 0.5.2, with its real picture.
// The window is shorter than the usual one because the card trims the foot of
// its picture, which is where this feature is.
const { KoiUpdate } = ChromeUtils.importESModule(
  "chrome://browser/content/koi-newtab/KoiUpdate.sys.mjs"
);
KoiUpdate.card = async () => ({
  version: "0.5.2",
  ready: true,
  title: "Koi now has split view",
  picture: "https://update.koi.surf/pictures/0.5.2.png",
});
window.resizeTo(640, 410);
open("serif");
open("grotesk");
await sleep(1500);
gBrowser.moveTabToEnd(blank);
Services.obs.notifyObservers(null, "appMenu-notifications", "update");
