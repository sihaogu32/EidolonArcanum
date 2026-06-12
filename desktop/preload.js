const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('DesktopAvatar', {
  close: () => ipcRenderer.invoke('desktop-avatar:close'),
  minimize: () => ipcRenderer.invoke('desktop-avatar:minimize'),
  quit: () => ipcRenderer.invoke('desktop-avatar:quit'),
});
