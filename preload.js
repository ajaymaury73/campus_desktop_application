
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('campusFlowDesktop', {

    isDesktop: true,

    applicationName: 'CampusFlow',

    version: () =>
        ipcRenderer.invoke('desktop:get-version'),

    checkForUpdates: () =>
        ipcRenderer.invoke('desktop:check-updates'),

    downloadUpdate: () =>
        ipcRenderer.invoke('desktop:download-update'),

    installUpdate: () =>
        ipcRenderer.invoke('desktop:install-update'),

    onUpdateStatus: (callback) => {

        if (typeof callback !== 'function') {
            throw new TypeError('Callback must be a function.');
        }

        const listener = (event, data) => {
            callback(data);
        };

        ipcRenderer.on(
            'desktop:update-status',
            listener
        );

        return () => {
            ipcRenderer.removeListener(
                'desktop:update-status',
                listener
            );
        };
    }

});
