// An empty window for scripts/look.mjs, which decides what to load in it.
const { app, BrowserWindow } = require('electron');
app.whenReady().then(() => {
  const window = new BrowserWindow({
    width: Number(process.env.LOOK_WIDTH),
    height: Number(process.env.LOOK_HEIGHT),
    useContentSize: true,
    frame: false,
    show: true,
  });
  window.loadURL('about:blank');
});
