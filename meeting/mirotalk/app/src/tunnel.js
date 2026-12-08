'use strict';

const fs = require('fs');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const CLOUDFLARE_URL_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com\b/i;
const LHR_URL_RE = /https:\/\/[a-z0-9.-]+\.lhr\.life\b/i;

function normalizeProvider(raw) {
    const val = String(raw || '')
        .trim()
        .toLowerCase();
    if (!val || val === 'true' || val === '1' || val === 'auto') return 'auto';
    if (val === 'cloudflare' || val === 'cloudflared' || val === 'cf') return 'cloudflare';
    if (val === 'ssh' || val === 'localhost.run' || val === 'localhostrun' || val === 'lhr') return 'ssh';
    if (val === 'ngrok') return 'ngrok';
    return 'auto';
}

function parseTunnelArg(argv = process.argv, env = process.env) {
    const args = Array.isArray(argv) ? argv : [];
    for (let i = 0; i < args.length; i++) {
        const arg = String(args[i] || '');
        if (arg === '--tunnel' || arg === '-t') {
            const next = args[i + 1];
            const hasInlineVal = next && !String(next).startsWith('-');
            return {
                enabled: true,
                provider: normalizeProvider(hasInlineVal ? next : 'auto'),
            };
        }
        if (arg.startsWith('--tunnel=')) {
            return {
                enabled: true,
                provider: normalizeProvider(arg.slice('--tunnel='.length)),
            };
        }
    }

    const envFlag = String(env.TUNNEL || '')
        .trim()
        .toLowerCase();
    if (envFlag === 'true' || envFlag === '1' || env.TUNNEL_PROVIDER) {
        return {
            enabled: true,
            provider: normalizeProvider(env.TUNNEL_PROVIDER || envFlag),
        };
    }

    return { enabled: false, provider: 'auto' };
}

function extractTunnelUrl(text) {
    const input = String(text || '');
    const cfMatch = input.match(CLOUDFLARE_URL_RE);
    if (cfMatch) return cfMatch[0];
    const lhrMatch = input.match(LHR_URL_RE);
    if (lhrMatch) return lhrMatch[0];
    return null;
}

function findExecutable(cmdName, extraWindowsPaths = []) {
    try {
        const lookupCmd = process.platform === 'win32' ? 'where.exe' : 'which';
        const out = execFileSync(lookupCmd, [cmdName], {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
        });
        const firstLine = out
            .split(/\r?\n/)
            .map((line) => line.trim())
            .find(Boolean);
        if (firstLine && fs.existsSync(firstLine)) return firstLine;
    } catch {
        // Ignorar si no está en PATH
    }

    if (process.platform === 'win32') {
        for (const candidate of extraWindowsPaths) {
            if (candidate && fs.existsSync(candidate)) {
                return candidate;
            }
        }
    }

    return null;
}

function findCloudflaredBinary() {
    const localAppData = process.env.LOCALAPPDATA || '';
    const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
    const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';

    return findExecutable('cloudflared', [
        path.join(localAppData, 'Microsoft', 'WinGet', 'Links', 'cloudflared.exe'),
        path.join(programFiles, 'cloudflared', 'cloudflared.exe'),
        path.join(programFilesX86, 'cloudflared', 'cloudflared.exe'),
    ]);
}

function findSshBinary() {
    const winSys32 = process.env.SystemRoot ? path.join(process.env.SystemRoot, 'System32', 'OpenSSH', 'ssh.exe') : '';
    return findExecutable('ssh', [winSys32]);
}

function printTunnelBanner(url, providerLabel) {
    console.log('');
    console.log('============================================================');
    console.log(` Túnel HTTPS gratuito activo (${providerLabel})`);
    console.log(` URL pública para compartir: ${url}`);
    console.log('============================================================');
    console.log('');
}

function startFreeTunnel({ port, provider = 'auto', log = console } = {}) {
    const targetPort = Number(port) || 3000;
    const chosenProvider = normalizeProvider(provider);
    const cloudflaredPath = findCloudflaredBinary();

    let resolvedProvider = chosenProvider;
    if (resolvedProvider === 'auto') {
        resolvedProvider = cloudflaredPath ? 'cloudflare' : 'ssh';
    }

    if (resolvedProvider === 'cloudflare' && !cloudflaredPath) {
        const msg =
            'cloudflared no está instalado. Instálalo en Windows con: winget install --id Cloudflare.cloudflared -e';
        log.warn?.(msg) || console.warn(msg);
        return Promise.resolve({
            url: null,
            provider: 'cloudflare',
            error: msg,
            stop: () => {},
        });
    }

    if (chosenProvider === 'auto' && resolvedProvider === 'ssh') {
        const tip =
            'cloudflared no detectado; iniciando túnel gratuito con localhost.run (SSH). ' +
            'Para mayor estabilidad y velocidad instala Cloudflare: winget install --id Cloudflare.cloudflared -e';
        log.info?.(tip) || console.log(tip);
    }

    let binPath;
    let binArgs;
    let providerLabel;

    if (resolvedProvider === 'cloudflare') {
        binPath = cloudflaredPath;
        binArgs = ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${targetPort}`];
        providerLabel = 'Cloudflare Quick Tunnel';
    } else {
        binPath = findSshBinary();
        if (!binPath) {
            const msg = 'No se encontró cloudflared ni ssh en el sistema para abrir el túnel.';
            log.warn?.(msg) || console.warn(msg);
            return Promise.resolve({
                url: null,
                provider: 'ssh',
                error: msg,
                stop: () => {},
            });
        }
        binArgs = [
            '-T',
            '-o',
            'StrictHostKeyChecking=accept-new',
            '-o',
            'BatchMode=yes',
            '-o',
            'ServerAliveInterval=30',
            '-o',
            'ExitOnForwardFailure=yes',
            '-R',
            `80:127.0.0.1:${targetPort}`,
            'nokey@localhost.run',
        ];
        providerLabel = 'localhost.run (SSH)';
    }

    return new Promise((resolve) => {
        const child = spawn(binPath, binArgs, {
            stdio: ['ignore', 'pipe', 'pipe'],
            windowsHide: true,
        });

        let settled = false;
        let lastUrl = null;
        let stderrBuffer = '';

        const stop = () => {
            if (!child.killed) {
                try {
                    child.kill('SIGTERM');
                } catch {
                    // Ignorar
                }
            }
        };

        const timer = setTimeout(() => {
            if (!settled) {
                settled = true;
                log.warn?.(`Tiempo de espera agotado esperando URL del túnel (${providerLabel}).`) ||
                    console.warn(`Tiempo de espera agotado esperando URL del túnel (${providerLabel}).`);
                resolve({ url: lastUrl, provider: resolvedProvider, stop });
            }
        }, 20000);
        if (typeof timer.unref === 'function') timer.unref();

        const handleOutput = (chunk) => {
            const text = chunk.toString('utf8');
            stderrBuffer = (stderrBuffer + text).slice(-4000);
            const foundUrl = extractTunnelUrl(text);
            if (foundUrl && foundUrl !== lastUrl) {
                lastUrl = foundUrl;
                printTunnelBanner(foundUrl, providerLabel);
                if (!settled) {
                    settled = true;
                    clearTimeout(timer);
                    resolve({ url: foundUrl, provider: resolvedProvider, stop });
                }
            }
        };

        child.stdout.on('data', handleOutput);
        child.stderr.on('data', handleOutput);

        child.on('error', (err) => {
            if (!settled) {
                settled = true;
                clearTimeout(timer);
                log.warn?.(`Error iniciando túnel (${providerLabel}): ${err.message}`) ||
                    console.warn(`Error iniciando túnel (${providerLabel}): ${err.message}`);
                resolve({ url: null, provider: resolvedProvider, error: err.message, stop });
            }
        });

        child.on('exit', (code) => {
            if (!settled) {
                settled = true;
                clearTimeout(timer);
                const msg = `El proceso del túnel (${providerLabel}) terminó con código ${code}.`;
                log.warn?.(msg, stderrBuffer.trim()) || console.warn(msg);
                resolve({ url: lastUrl, provider: resolvedProvider, error: msg, stop });
            }
        });
    });
}

module.exports = {
    normalizeProvider,
    parseTunnelArg,
    extractTunnelUrl,
    findCloudflaredBinary,
    findSshBinary,
    startFreeTunnel,
};
