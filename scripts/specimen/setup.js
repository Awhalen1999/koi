// The scene for the setup, 0.7.0 (scripts/picture.sh): its first page, in a
// second window, since the picture's profile is already set up. The glass
// shows what is behind it, so the first window is put away and this one stands
// clear of the desktop's widgets. The size is the least the setup can have.
window.moveTo(440, 90);
window.resizeTo(780, 580);
Services.prefs.setBoolPref("koi.onboarding.done", false);
const setup = window.OpenBrowserWindow();
await sleep(2000);
setup.moveTo(window.screenX, window.screenY);
setup.resizeTo(780, 580);
window.minimize();
window.focus = () => setup.focus();
