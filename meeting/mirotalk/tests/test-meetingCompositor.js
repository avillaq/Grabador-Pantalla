'use strict';

const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { pathToFileURL } = require('url');

let compositor;

describe('meetingCompositor fixed-grid, speaker focus, and audio deduplication', () => {
    before(async () => {
        const modUrl = pathToFileURL(path.join(__dirname, '../public/js/recorder/meetingCompositor.js')).href;
        compositor = await import(modUrl);
    });

    it('computes contain fit rects centered with black-bar aspect preservation', () => {
        const rect = { x: 10, y: 20, width: 1000, height: 500 };
        const contain = compositor.computeFitRect(800, 800, rect, 'contain');
        assert.equal(contain.dWidth, 500);
        assert.equal(contain.dHeight, 500);
        assert.equal(contain.dx, 260);
        assert.equal(contain.dy, 20);
        assert.equal(contain.sWidth, 800);
        assert.equal(contain.sHeight, 800);
    });

    it('computes cover fit rects cropping source cleanly to fill target', () => {
        const rect = { x: 0, y: 0, width: 160, height: 160 };
        const cover = compositor.computeFitRect(1920, 1080, rect, 'cover');
        assert.equal(cover.dx, 0);
        assert.equal(cover.dy, 0);
        assert.equal(cover.dWidth, 160);
        assert.equal(cover.dHeight, 160);
        assert.equal(Math.round(cover.sWidth), 1080);
        assert.equal(Math.round(cover.sHeight), 1080);
        assert.equal(Math.round(cover.sx), 420);
        assert.equal(cover.sy, 0);
    });

    it('lays out 1 to 6 cameras in deterministic non-overlapping fixed grid order', () => {
        const box = { x: 16, y: 16, width: 1888, height: 1048 };
        for (let count = 1; count <= 6; count++) {
            const rects = compositor.computeMeetingGridGeometry({ count, box, gap: 12 });
            assert.equal(rects.length, count);

            rects.forEach((r, idx) => {
                assert.equal(r.index, idx);
                assert.ok(r.x >= box.x && r.y >= box.y, 'tile inside top-left bounds');
                assert.ok(r.x + r.width <= box.x + box.width + 1, 'tile inside right bound');
                assert.ok(r.y + r.height <= box.y + box.height + 1, 'tile inside bottom bound');
                assert.ok(r.width > 50 && r.height > 50, 'tile has positive dimensions');
            });

            for (let i = 0; i < rects.length; i++) {
                for (let j = i + 1; j < rects.length; j++) {
                    const a = rects[i];
                    const b = rects[j];
                    const overlaps =
                        a.x < b.x + b.width &&
                        a.x + a.width > b.x &&
                        a.y < b.y + b.height &&
                        a.y + a.height > b.y;
                    assert.equal(overlaps, false, `tiles ${i} and ${j} must not overlap for count=${count}`);
                }
            }
        }
    });

    it('uses full canvas grid when no presentation is active', () => {
        const layout = compositor.computeMeetingLayout({
            canvasWidth: 1920,
            canvasHeight: 1080,
            screenCount: 0,
            cameraCount: 4,
        });
        assert.equal(layout.mode, 'grid-only');
        assert.equal(layout.screens.length, 0);
        assert.equal(layout.cameras.length, 4);
    });

    it('uses presentation-only layout when sharing screen with all cameras hidden', () => {
        const layout = compositor.computeMeetingLayout({
            canvasWidth: 1920,
            canvasHeight: 1080,
            screenCount: 1,
            cameraCount: 0,
        });
        assert.equal(layout.mode, 'presentation-only');
        assert.equal(layout.screens.length, 1);
        assert.equal(layout.cameras.length, 0);
        assert.ok(layout.screens[0].width > 1800);
    });

    it('places active presentation large on left and 0.24-ratio camera column on right in grid mode', () => {
        for (const camCount of [1, 2, 3, 4, 5]) {
            const layout = compositor.computeMeetingLayout({
                canvasWidth: 1920,
                canvasHeight: 1080,
                screenCount: 1,
                cameraCount: camCount,
            });
            assert.equal(layout.mode, 'presentation-grid');
            assert.equal(layout.screens.length, 1);
            assert.equal(layout.cameras.length, camCount);

            const stage = layout.screens[0];
            assert.ok(stage.width >= 1410, `stage should remain large (>=1410px) for camCount=${camCount}`);
            layout.cameras.forEach((camRect) => {
                assert.ok(
                    camRect.x >= stage.x + stage.width,
                    'camera tile must stay to the right of presentation stage'
                );
                assert.ok(camRect.width <= 460, 'camera column must stay around 0.24 ratio (<=460px at 1080p)');
            });
        }
    });

    it('focuses only the active speaker full-stage when layoutMode is speaker without presentation', () => {
        const layout = compositor.computeMeetingLayout({
            canvasWidth: 1920,
            canvasHeight: 1080,
            screenCount: 0,
            cameraCount: 4,
            layoutMode: 'speaker',
            activeSpeakerIndex: 2,
        });
        assert.equal(layout.mode, 'speaker-only');
        assert.equal(layout.screens.length, 0);
        assert.equal(layout.cameras.length, 1);
        assert.equal(layout.cameras[0].index, 2);
        assert.equal(layout.cameras[0].width, 1888);
        assert.equal(layout.cameras[0].height, 1048);

        const clamped = compositor.computeMeetingLayout({
            canvasWidth: 1920,
            canvasHeight: 1080,
            screenCount: 0,
            cameraCount: 3,
            layoutMode: 'speaker',
            activeSpeakerIndex: 99,
        });
        assert.equal(clamped.cameras[0].index, 2);
    });

    it('places presentation large on left and 0.22-ratio active speaker tile on right in speaker mode', () => {
        const layout = compositor.computeMeetingLayout({
            canvasWidth: 1920,
            canvasHeight: 1080,
            screenCount: 1,
            cameraCount: 4,
            layoutMode: 'speaker',
            activeSpeakerIndex: 3,
        });
        assert.equal(layout.mode, 'presentation-speaker');
        assert.equal(layout.screens.length, 1);
        assert.equal(layout.cameras.length, 1);
        assert.equal(layout.cameras[0].index, 3);

        const stage = layout.screens[0];
        const speakerTile = layout.cameras[0];
        assert.ok(stage.width >= 1450, 'presentation keeps ~77% width alongside 0.22 speaker column');
        assert.ok(speakerTile.x >= stage.x + stage.width, 'speaker tile stays to the right of stage');
        assert.ok(
            speakerTile.width >= 400 && speakerTile.width <= 430 && speakerTile.height >= 220,
            'speaker tile matches 0.22 sidebar ratio at 1080p'
        );
    });

    it('formats recorded participant label without "(Tú)" suffix even for local participant', () => {
        assert.equal(compositor.getCameraLabel({ name: 'Carlos', isLocal: true }), 'Carlos');
        assert.equal(compositor.getCameraLabel({ name: 'Ana', isLocal: false }), 'Ana');
        assert.equal(compositor.getCameraLabel({ name: '   ', isLocal: true }), 'Participante');
    });

    it('excludes #myAudio and raw RNNoise input track to prevent comb-filter echo in collectAllMeetingAudioTracks', () => {
        const clientSource = fs.readFileSync(path.join(__dirname, '../public/js/client.js'), 'utf8');
        const match = clientSource.match(/function collectAllMeetingAudioTracks\(\) \{[\s\S]*?\n\}/);
        assert.ok(match, 'collectAllMeetingAudioTracks not found in client.js');

        const rawTrack = { id: 'mic-raw-1', kind: 'audio', readyState: 'live' };
        const processedTrack = { id: 'mic-rnnoise-2', kind: 'audio', readyState: 'live' };
        const remoteTrack = { id: 'peer-bob-audio', kind: 'audio', readyState: 'live' };
        const screenAudioTrack = { id: 'screen-audio-3', kind: 'audio', readyState: 'live' };

        const audioEls = [
            { id: 'myAudio', srcObject: { getAudioTracks: () => [rawTrack] } },
            { id: 'bob___audio', srcObject: { getAudioTracks: () => [remoteTrack] } },
        ];

        const context = vm.createContext({
            getSlALL: () => audioEls,
            useAudio: true,
            isScreenStreaming: true,
            noiseProcessor: {
                originalStream: { getAudioTracks: () => [rawTrack] },
                processedStream: { getAudioTracks: () => [processedTrack] },
            },
            localAudioMediaStream: { getAudioTracks: () => [processedTrack] },
            localScreenMediaStream: { getAudioTracks: () => [screenAudioTrack] },
        });
        vm.runInContext(`${match[0]}\nglobalThis.collectAllMeetingAudioTracks = collectAllMeetingAudioTracks;`, context);

        const collectedIds = Array.from(context.collectAllMeetingAudioTracks(), (t) => t.id);
        assert.deepEqual(collectedIds, ['peer-bob-audio', 'mic-rnnoise-2', 'screen-audio-3']);
        assert.ok(!collectedIds.includes('mic-raw-1'), 'raw mic track must never be mixed alongside processed mic track');
    });
});
