const { app, BrowserWindow, session } = require('electron');
const path = require('path');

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
      // Need this for some local file operations to work smoothly
      webSecurity: false 
    },
    autoHideMenuBar: true, // Hide the default menu bar
    backgroundColor: '#0d0d1a',
  });

  // Load the index.html of the app.
  mainWindow.loadFile('index.html');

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
