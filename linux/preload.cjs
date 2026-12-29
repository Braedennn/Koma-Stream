// What Koma's interface can ask of the Linux app. Sign-in pages and embeds get none of it.
const { contextBridge, ipcRenderer } = require('electron');

if (location.hostname === '127.0.0.1') {
  const ask = name => value => ipcRenderer.invoke(name, value);
  contextBridge.exposeInMainWorld('koma', {
    platform: 'Linux',
    version: ask('version'),
    update: { check: ask('update') },
    notify: ask('notify'),
    data: { save: ask('save'), read: ask('read') },
    casting: ask('casting'),
    download: list => ipcRenderer.sendSync('download', list),
    stopDownload: ask('stopDownload'),
  });
}
