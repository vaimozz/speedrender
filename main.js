const { app, BrowserWindow, session } = require('electron');
const path = require('path');

// BUG-FIX: Force Electron to use the Discrete High-Performance GPU (NVIDIA/AMD)
// instead of the slow Integrated GPU on laptops with dual graphics.
app.commandLine.appendSwitch('force_high_performance_gpu');

function createWindow() {
  const mainWindow = new BrowserWindow({
    width: 1366,
    height: 768,
    minWidth: 1024,
    minHeight: 600,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      enableRemoteModule: false,
      backgroundThrottling: false, // Fix: Prevent setTimeout throttling in background
      // BUG-016 FIX: webSecurity diaktifkan kembali untuk keamanan.
      // allowFileAccessFromFileUrls digunakan agar file lokal tetap bisa diakses.
      webSecurity: true,
      allowFileAccessFromFileUrls: true,
      webviewTag: false,
    },
    autoHideMenuBar: true, // Hide the default menu bar
    backgroundColor: '#0d0d1a',
  });

  // Load the index.html of the app.
  mainWindow.webContents.on('console-message', (event, level, message, line, sourceId) => {
    console.log(`[Renderer] ${message} (${sourceId}:${line})`);
  });

  mainWindow.loadFile('index.html');

  mainWindow.webContents.on('console-message', (event, level, message, line, sourceId) => {
    require('fs').appendFileSync(path.join(__dirname, 'renderer-logs.txt'), `[CONSOLE] ${message} at ${sourceId}:${line}\n`);
  });

  // Maximize by default
  mainWindow.maximize();
  
  // Set permission handlers for features like WebCodecs and Audio
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    // Allow everything for local app
    callback(true);
  });
}

app.whenReady().then(() => {
  createWindow();

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', function () {
  if (process.platform !== 'darwin') app.quit();
});
