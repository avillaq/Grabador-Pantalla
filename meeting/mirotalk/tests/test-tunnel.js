'use strict';

const assert = require('assert/strict');
const { normalizeProvider, parseTunnelArg, extractTunnelUrl } = require('../app/src/tunnel');

describe('tunnel CLI argument and URL parsing', () => {
    it('disables tunnel by default when no flag or env is set', () => {
        assert.deepEqual(parseTunnelArg(['node', 'app/src/server.js'], {}), {
            enabled: false,
            provider: 'auto',
        });
    });

    it('parses --tunnel with default auto provider', () => {
        assert.deepEqual(parseTunnelArg(['node', 'app/src/server.js', '--tunnel'], {}), {
            enabled: true,
            provider: 'auto',
        });
    });

    it('parses --tunnel=<provider> and space-separated values with aliases', () => {
        assert.deepEqual(parseTunnelArg(['node', 'server.js', '--tunnel=cloudflare'], {}), {
            enabled: true,
            provider: 'cloudflare',
        });
        assert.deepEqual(parseTunnelArg(['node', 'server.js', '--tunnel', 'cf'], {}), {
            enabled: true,
            provider: 'cloudflare',
        });
        assert.deepEqual(parseTunnelArg(['node', 'server.js', '--tunnel=localhost.run'], {}), {
            enabled: true,
            provider: 'ssh',
        });
        assert.deepEqual(parseTunnelArg(['node', 'server.js', '--tunnel=ngrok'], {}), {
            enabled: true,
            provider: 'ngrok',
        });
    });

    it('supports TUNNEL and TUNNEL_PROVIDER env variables', () => {
        assert.deepEqual(parseTunnelArg(['node', 'server.js'], { TUNNEL: 'true' }), {
            enabled: true,
            provider: 'auto',
        });
        assert.deepEqual(parseTunnelArg(['node', 'server.js'], { TUNNEL_PROVIDER: 'cloudflared' }), {
            enabled: true,
            provider: 'cloudflare',
        });
    });

    it('normalizes unknown providers safely to auto', () => {
        assert.equal(normalizeProvider('unknown-provider'), 'auto');
    });

    it('extracts Cloudflare and localhost.run HTTPS URLs from tunnel output', () => {
        assert.equal(
            extractTunnelUrl('INF |  https://gentle-breeze-1234.trycloudflare.com  |'),
            'https://gentle-breeze-1234.trycloudflare.com'
        );
        assert.equal(
            extractTunnelUrl('fb97fb59841655.app.lhr.life tunneled with tls termination, https://fb97fb59841655.app.lhr.life'),
            'https://fb97fb59841655.app.lhr.life'
        );
        assert.equal(extractTunnelUrl('no url yet'), null);
    });
});
