
const {
    app,
    BrowserWindow,
    dialog,
    ipcMain
} = require('electron');

const { autoUpdater } = require('electron-updater');

const path = require('path');
const net = require('net');
const fs = require('fs');
const http = require('http');
const { spawn } = require('child_process');

// --------------------------------------
// GLOBAL VARIABLES
// --------------------------------------

let mainWindow = null;
let backendProcess = null;
let backendStartedByApp = false;
let angularDevProcess = null;
let frontendServer = null;
let isQuitting = false;

let updateDownloaded = false;
let updateAvailable = false;
let updateCheckInProgress = false;
let updateDownloadInProgress = false;

// --------------------------------------
// CONFIGURATION
// --------------------------------------

const MONGO_HOST = '127.0.0.1';
const MONGO_PORT = 27017;

const BACKEND_HOST = '127.0.0.1';
const BACKEND_PORT = 8080;

const ANGULAR_DEV_HOST = '127.0.0.1';
const ANGULAR_DEV_PORT = 4200;
const ANGULAR_DEV_URL =
    `http://${ANGULAR_DEV_HOST}:${ANGULAR_DEV_PORT}`;

const ANGULAR_PROD_HOST = '127.0.0.1';
const ANGULAR_PROD_PORT = 4201;
const ANGULAR_PROD_URL =
    `http://${ANGULAR_PROD_HOST}:${ANGULAR_PROD_PORT}`;

// Replace this with your actual update hosting URL.
// It must end with / and contain latest.yml.
const UPDATE_SERVER_URL =
    'https://YOUR-UPDATE-SERVER.com/campusflow/releases/';

// --------------------------------------
// PATHS
// --------------------------------------

function getBackendJarPath() {

    if (app.isPackaged) {
        return path.join(
            process.resourcesPath,
            'backend',
            'campusflow-backend.jar'
        );
    }

    return path.join(
        __dirname,
        'backend',
        'campusflow-backend.jar'
    );
}

function getFrontendPath() {
    return path.join(__dirname, 'frontend');
}

function getAngularProjectPath() {
    return path.join(__dirname, '..', 'campusflow-web');
}

// --------------------------------------
// PORT CHECK
// --------------------------------------

function isPortOpen(host, port) {

    return new Promise((resolve) => {

        const socket = new net.Socket();

        socket.setTimeout(1500);

        socket.once('connect', () => {
            socket.destroy();
            resolve(true);
        });

        socket.once('timeout', () => {
            socket.destroy();
            resolve(false);
        });

        socket.once('error', () => {
            socket.destroy();
            resolve(false);
        });

        socket.connect(port, host);
    });
}

async function waitForPort(
    host,
    port,
    timeout = 120000,
    processToWatch = null,
    serviceName = 'Service'
) {

    const startTime = Date.now();

    while (Date.now() - startTime < timeout) {

        if (isQuitting) {
            throw new Error('Application is shutting down.');
        }

        if (await isPortOpen(host, port)) {
            return true;
        }

        if (
            processToWatch &&
            processToWatch.exitCode !== null
        ) {
            throw new Error(
                serviceName +
                ' stopped unexpectedly. Exit code: ' +
                processToWatch.exitCode
            );
        }

        await new Promise(resolve => setTimeout(resolve, 1000));
    }

    throw new Error(
        serviceName + ' did not start on port ' + port
    );
}

// --------------------------------------
// BACKEND STARTUP
// --------------------------------------

async function startBackend() {

    console.log('Checking MongoDB...');

    const mongoRunning = await isPortOpen(
        MONGO_HOST,
        MONGO_PORT
    );

    if (!mongoRunning) {
        throw new Error(
            'MongoDB is not running on port 27017.\n' +
            'Please start the MongoDB Windows service.'
        );
    }

    console.log('MongoDB is running.');

    const existingBackend = await isPortOpen(
        BACKEND_HOST,
        BACKEND_PORT
    );

    if (existingBackend) {
        console.log(
            'Backend already running. Using existing backend.'
        );

        backendStartedByApp = false;
        return;
    }

    const jarPath = getBackendJarPath();

    if (!fs.existsSync(jarPath)) {
        throw new Error(
            'Backend JAR not found:\n' + jarPath
        );
    }

    console.log(
        'Starting Spring Boot backend:',
        jarPath
    );

    backendProcess = spawn(
        'java',
        [
            '-jar',
            jarPath,
            '--server.address=127.0.0.1'
        ],
        {
            cwd: path.dirname(jarPath),
            windowsHide: true,
            stdio: 'ignore'
        }
    );

    backendStartedByApp = true;

    backendProcess.once('error', (error) => {
        console.error(
            'Backend process error:',
            error
        );
    });

    backendProcess.once('exit', (code) => {
        console.log(
            'Backend exited with code:',
            code
        );
    });

    console.log('Waiting for backend...');

    await waitForPort(
        BACKEND_HOST,
        BACKEND_PORT,
        120000,
        backendProcess,
        'Spring Boot backend'
    );

    console.log('Backend is ready.');
}

// --------------------------------------
// DEVELOPMENT ANGULAR STARTUP
// --------------------------------------

async function startAngularDevServer() {

    console.log(
        'Checking Angular development server...'
    );

    const alreadyRunning = await isPortOpen(
        ANGULAR_DEV_HOST,
        ANGULAR_DEV_PORT
    );

    if (alreadyRunning) {
        console.log(
            'Angular dev server already running.'
        );
        return;
    }

    const projectPath = getAngularProjectPath();

    const angularCli = path.join(
        projectPath,
        'node_modules',
        '@angular',
        'cli',
        'bin',
        'ng.js'
    );

    if (!fs.existsSync(angularCli)) {
        throw new Error(
            'Angular CLI not found:\n' +
            angularCli +
            '\nPlease run npm install inside campusflow-web.'
        );
    }

    console.log(
        'Starting Angular development server...'
    );

    angularDevProcess = spawn(
        process.execPath,
        [
            angularCli,
            'serve',
            '--host',
            ANGULAR_DEV_HOST,
            '--port',
            String(ANGULAR_DEV_PORT)
        ],
        {
            cwd: projectPath,
            windowsHide: true,
            stdio: 'ignore'
        }
    );

    angularDevProcess.once('error', (error) => {
        console.error(
            'Angular process error:',
            error
        );
    });

    angularDevProcess.once('exit', (code) => {
        console.log(
            'Angular dev server exited with code:',
            code
        );
    });

    console.log('Waiting for Angular...');

    await waitForPort(
        ANGULAR_DEV_HOST,
        ANGULAR_DEV_PORT,
        120000,
        angularDevProcess,
        'Angular development server'
    );

    console.log(
        'Angular development server is ready.'
    );
}

// --------------------------------------
// PRODUCTION ANGULAR LOCAL SERVER
// --------------------------------------

function getMimeType(filePath) {

    const ext = path.extname(filePath).toLowerCase();

    const mimeTypes = {
        '.html': 'text/html; charset=utf-8',
        '.js': 'application/javascript; charset=utf-8',
        '.mjs': 'application/javascript; charset=utf-8',
        '.css': 'text/css; charset=utf-8',
        '.json': 'application/json; charset=utf-8',
        '.svg': 'image/svg+xml',
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.gif': 'image/gif',
        '.ico': 'image/x-icon',
        '.webp': 'image/webp',
        '.woff': 'font/woff',
        '.woff2': 'font/woff2',
        '.ttf': 'font/ttf',
        '.eot': 'application/vnd.ms-fontobject',
        '.pdf': 'application/pdf',
        '.txt': 'text/plain; charset=utf-8',
        '.map': 'application/json'
    };

    return mimeTypes[ext] ||
        'application/octet-stream';
}

function startFrontendServer() {

    return new Promise((resolve, reject) => {

        const frontendPath = getFrontendPath();
        const indexPath = path.join(
            frontendPath,
            'index.html'
        );

        if (!fs.existsSync(indexPath)) {
            reject(
                new Error(
                    'Angular index.html not found:\n' +
                    indexPath
                )
            );
            return;
        }

        frontendServer = http.createServer(
            (req, res) => {

                let requestedPath;

                try {
                    requestedPath = decodeURIComponent(
                        new URL(
                            req.url,
                            'http://localhost'
                        ).pathname
                    );
                } catch (error) {
                    res.writeHead(400);
                    res.end('Bad Request');
                    return;
                }

                const safePath = path.resolve(
                    frontendPath,
                    '.' + requestedPath
                );

                const relativePath = path.relative(
                    frontendPath,
                    safePath
                );

                // Prevent access outside frontend directory.
                if (
                    relativePath.startsWith(
                        '..' + path.sep
                    ) ||
                    relativePath === '..' ||
                    path.isAbsolute(relativePath)
                ) {
                    res.writeHead(403);
                    res.end('Forbidden');
                    return;
                }

                let filePath = safePath;

                if (
                    !fs.existsSync(filePath) ||
                    !fs.statSync(filePath).isFile()
                ) {

                    // Angular SPA route fallback.
                    if (!path.extname(requestedPath)) {
                        filePath = indexPath;
                    } else {
                        res.writeHead(404);
                        res.end('File Not Found');
                        return;
                    }
                }

                res.writeHead(200, {
                    'Content-Type': getMimeType(filePath),
                    'Cache-Control': 'no-cache'
                });

                fs.createReadStream(filePath)
                    .on('error', () => {

                        if (!res.headersSent) {
                            res.writeHead(500);
                        }

                        res.end('Internal Server Error');
                    })
                    .pipe(res);
            }
        );

        frontendServer.once('error', reject);

        frontendServer.listen(
            ANGULAR_PROD_PORT,
            ANGULAR_PROD_HOST,
            () => {

                console.log(
                    'Angular production server running at:',
                    ANGULAR_PROD_URL
                );

                resolve();
            }
        );
    });
}

// --------------------------------------
// AUTO UPDATE
// --------------------------------------

function sendUpdateStatus(status, details = {}) {

    if (
        mainWindow &&
        !mainWindow.isDestroyed()
    ) {
        mainWindow.webContents.send(
            'desktop:update-status',
            {
                status,
                ...details
            }
        );
    }
}

function initializeAutoUpdater() {

    if (!app.isPackaged) {
        console.log(
            'Auto update disabled in development mode.'
        );
        return;
    }

    console.log('Initializing CampusFlow auto updater...');

    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.allowDowngrade = false;

    autoUpdater.setFeedURL({
        provider: 'generic',
        url: UPDATE_SERVER_URL
    });

    autoUpdater.on(
        'checking-for-update',
        () => {
            updateCheckInProgress = true;

            sendUpdateStatus('checking');
        }
    );

    autoUpdater.on(
        'update-available',
        (info) => {

            updateCheckInProgress = false;
            updateAvailable = true;

            sendUpdateStatus('available', {
                version: info.version,
                releaseDate: info.releaseDate,
                releaseNotes: info.releaseNotes
            });
        }
    );

    autoUpdater.on(
        'update-not-available',
        (info) => {

            updateCheckInProgress = false;
            updateAvailable = false;

            sendUpdateStatus('not-available', {
                version: info.version
            });
        }
    );

    autoUpdater.on(
        'download-progress',
        (progress) => {

            sendUpdateStatus('downloading', {
                percent: Math.round(progress.percent),
                transferred: progress.transferred,
                total: progress.total,
                bytesPerSecond: progress.bytesPerSecond
            });
        }
    );

    autoUpdater.on(
        'update-downloaded',
        (info) => {

            updateDownloaded = true;
            updateDownloadInProgress = false;

            sendUpdateStatus('downloaded', {
                version: info.version
            });
        }
    );

    autoUpdater.on(
        'error',
        (error) => {

            updateCheckInProgress = false;
            updateDownloadInProgress = false;

            console.error(
                'CampusFlow updater error:',
                error
            );

            sendUpdateStatus('error', {
                message: error.message
            });
        }
    );
}

// --------------------------------------
// AUTO UPDATE IPC HANDLERS
// --------------------------------------

ipcMain.handle(
    'desktop:get-version',
    () => {
        return app.getVersion();
    }
);

ipcMain.handle(
    'desktop:check-updates',
    async () => {

        if (!app.isPackaged) {
            return {
                success: false,
                message:
                    'Updates are available only in packaged application.'
            };
        }

        if (updateCheckInProgress) {
            return {
                success: false,
                message:
                    'Update check is already running.'
            };
        }

        try {

            const result =
                await autoUpdater.checkForUpdates();

            return {
                success: true,
                version:
                    result?.updateInfo?.version || null
            };

        } catch (error) {

            console.error(
                'Update check failed:',
                error
            );

            return {
                success: false,
                message: error.message
            };
        }
    }
);

ipcMain.handle(
    'desktop:download-update',
    async () => {

        if (!app.isPackaged) {
            return {
                success: false,
                message:
                    'Update download is unavailable in development.'
            };
        }

        if (!updateAvailable) {
            return {
                success: false,
                message:
                    'Please check for updates first.'
            };
        }

        if (updateDownloadInProgress) {
            return {
                success: false,
                message:
                    'Update download is already running.'
            };
        }

        if (updateDownloaded) {
            return {
                success: true,
                message:
                    'Update has already been downloaded.'
            };
        }

        try {

            updateDownloadInProgress = true;

            await autoUpdater.downloadUpdate();

            return {
                success: true
            };

        } catch (error) {

            updateDownloadInProgress = false;

            console.error(
                'Update download failed:',
                error
            );

            return {
                success: false,
                message: error.message
            };
        }
    }
);

ipcMain.handle(
    'desktop:install-update',
    () => {

        if (!app.isPackaged) {
            return {
                success: false,
                message:
                    'Update installation is unavailable in development.'
            };
        }

        if (!updateDownloaded) {
            return {
                success: false,
                message:
                    'No downloaded update is available.'
            };
        }

        // Install update and restart application.
        autoUpdater.quitAndInstall(false, true);

        return {
            success: true
        };
    }
);

// --------------------------------------
// STOP SERVICES
// --------------------------------------

function stopAngularDevServer() {

    if (
        angularDevProcess &&
        angularDevProcess.exitCode === null
    ) {
        console.log(
            'Stopping Angular development server...'
        );

        angularDevProcess.kill();
    }

    angularDevProcess = null;
}

function stopFrontendServer() {

    if (frontendServer) {

        console.log(
            'Stopping Angular production frontend...'
        );

        frontendServer.close();
        frontendServer = null;
    }
}

function stopBackend() {

    if (
        backendStartedByApp &&
        backendProcess &&
        backendProcess.exitCode === null
    ) {
        console.log(
            'Stopping CampusFlow backend...'
        );

        backendProcess.kill();
    }

    backendProcess = null;
}

// --------------------------------------
// ELECTRON WINDOW
// --------------------------------------

async function createWindow() {

    mainWindow = new BrowserWindow({

        width: 1440,
        height: 900,

        minWidth: 1100,
        minHeight: 700,

        show: false,

        title: 'CampusFlow ERP',

        webPreferences: {
            preload: path.join(
                __dirname,
                'preload.js'
            ),

            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true
        }
    });

    mainWindow.once(
        'ready-to-show',
        () => {
            mainWindow.show();
        }
    );

    mainWindow.webContents.on(
        'did-fail-load',
        (event, code, description) => {

            console.error(
                'Angular loading failed:',
                code,
                description
            );
        }
    );

    if (app.isPackaged) {

        await mainWindow.loadURL(
            ANGULAR_PROD_URL
        );

    } else {

        await mainWindow.loadURL(
            ANGULAR_DEV_URL
        );
    }

    mainWindow.on('closed', () => {
        mainWindow = null;
    });
}

// --------------------------------------
// APPLICATION STARTUP
// --------------------------------------

app.whenReady().then(async () => {

    try {

        console.log('Starting CampusFlow ERP...');

        // Register updater before opening the UI.
        initializeAutoUpdater();

        // Start MongoDB-dependent backend.
        await startBackend();

        if (isQuitting) return;

        if (app.isPackaged) {

            console.log(
                'Starting Angular production frontend...'
            );

            await startFrontendServer();

        } else {

            await startAngularDevServer();
        }

        if (isQuitting) return;

        await createWindow();

        // Automatically check for updates after startup.
        if (app.isPackaged) {

            setTimeout(() => {

                if (
                    !isQuitting &&
                    mainWindow &&
                    !mainWindow.isDestroyed()
                ) {

                    console.log(
                        'Checking for CampusFlow updates...'
                    );

                    autoUpdater.checkForUpdates()
                        .catch((error) => {

                            console.error(
                                'Initial update check failed:',
                                error
                            );

                            sendUpdateStatus('error', {
                                message: error.message
                            });
                        });
                }

            }, 10000);
        }

    } catch (error) {

        console.error(
            'CampusFlow startup failed:',
            error
        );

        dialog.showErrorBox(
            'CampusFlow Startup Error',
            error.message
        );

        app.quit();
    }
});

// --------------------------------------
// APPLICATION ACTIVATION
// --------------------------------------

app.on('activate', async () => {

    if (
        BrowserWindow.getAllWindows().length === 0
    ) {

        try {
            await createWindow();

        } catch (error) {

            dialog.showErrorBox(
                'CampusFlow Window Error',
                error.message
            );
        }
    }
});

// --------------------------------------
// APPLICATION SHUTDOWN
// --------------------------------------

app.on('before-quit', () => {

    isQuitting = true;

    stopAngularDevServer();
    stopFrontendServer();
    stopBackend();
});

app.on('window-all-closed', () => {

    if (process.platform !== 'darwin') {
        app.quit();
    }
});
