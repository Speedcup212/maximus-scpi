import { existsSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HOME_VIDEO, type HomeVideoConfig } from '../config/homeVideo';
import {
  buildHomeVideoObject,
  createHomeVideoProgressTracker,
  formatVideoDuration,
  pickHomeVideoSource,
  resolveHomeHeroMode,
} from '../utils/homeVideo';

const ready = (overrides: Partial<HomeVideoConfig> = {}): HomeVideoConfig => ({
  ...HOME_VIDEO,
  enabled: true,
  sources: { hd: '/videos/presentation-v1-1080p.mp4', sd: '/videos/presentation-v1-720p.mp4' },
  captions: { kind: 'vtt', src: '/videos/presentation-v1.fr.vtt', srclang: 'fr', label: 'Français' },
  durationSeconds: 107,
  posterSrc: '/videos/presentation-v1-poster.webp',
  structuredData: { enabled: true, description: 'Démonstration du comparateur.', uploadDate: '2026-12-15' },
  ...overrides,
});

describe('home hero video switch keeps the current four blocks until a real file exists', () => {
  it('committed configuration never exposes a video without real files and captions', () => {
    const publicFile = (url: string) => new URL(`../../public${url}`, import.meta.url);
    // Tout fichier déclaré doit exister, même interrupteur coupé (l'aperçu ?apercu-video=1 l'expose).
    for (const url of [HOME_VIDEO.sources.hd, HOME_VIDEO.sources.sd, HOME_VIDEO.posterSrc]) {
      if (url && url.startsWith('/')) expect(existsSync(publicFile(url)), url).toBe(true);
    }
    if (HOME_VIDEO.captions?.kind === 'vtt') {
      expect(existsSync(publicFile(HOME_VIDEO.captions.src)), HOME_VIDEO.captions.src).toBe(true);
      expect(readFileSync(publicFile(HOME_VIDEO.captions.src), 'utf8').startsWith('WEBVTT')).toBe(true);
    }
    const mode = resolveHomeHeroMode(HOME_VIDEO, '');
    if (!HOME_VIDEO.enabled) {
      expect(mode.mode).toBe('tools');
      return;
    }
    expect(HOME_VIDEO.captions).not.toBeNull();
  });

  it('shows the four blocks without a source, even with the preview parameter', () => {
    const empty = { ...HOME_VIDEO, enabled: true, sources: { hd: null, sd: null } };
    expect(resolveHomeHeroMode(empty, '')).toEqual({ mode: 'tools', reason: 'no_source' });
    expect(resolveHomeHeroMode(empty, '?apercu-video=1')).toEqual({ mode: 'tools', reason: 'no_source' });
  });

  it('requires declared captions before showing the video', () => {
    expect(resolveHomeHeroMode(ready({ captions: null }), '')).toEqual({ mode: 'tools', reason: 'no_captions' });
    expect(resolveHomeHeroMode(ready({ captions: { kind: 'burned_in' } }), '').mode).toBe('video');
  });

  it('supports owner preview before activation and an immediate forced fallback', () => {
    expect(resolveHomeHeroMode(ready({ enabled: false }), '')).toEqual({ mode: 'tools', reason: 'disabled' });
    expect(resolveHomeHeroMode(ready({ enabled: false }), '?apercu-video=1')).toEqual({ mode: 'video', preview: true });
    expect(resolveHomeHeroMode(ready(), '')).toEqual({ mode: 'video', preview: false });
    expect(resolveHomeHeroMode(ready(), '?apercu-video=0')).toEqual({ mode: 'tools', reason: 'forced_off' });
  });
});

describe('home hero video delivery', () => {
  const sources = { hd: 'hd.mp4', sd: 'sd.mp4' };

  it('serves 720p to small screens and data savers, 1080p to large screens', () => {
    expect(pickHomeVideoSource(sources, { viewportWidth: 390 })).toBe('sd.mp4');
    expect(pickHomeVideoSource(sources, { viewportWidth: 820 })).toBe('sd.mp4');
    expect(pickHomeVideoSource(sources, { viewportWidth: 1440, saveData: true })).toBe('sd.mp4');
    expect(pickHomeVideoSource(sources, { viewportWidth: 1440 })).toBe('hd.mp4');
    expect(pickHomeVideoSource({ hd: 'hd.mp4', sd: null }, { viewportWidth: 390 })).toBe('hd.mp4');
    expect(pickHomeVideoSource({ hd: null, sd: null }, { viewportWidth: 390 })).toBeNull();
  });

  it('formats a real duration and refuses an absent one', () => {
    expect(formatVideoDuration(107)).toBe('1:47');
    expect(formatVideoDuration(120)).toBe('2:00');
    expect(formatVideoDuration(null)).toBeNull();
    expect(formatVideoDuration(0)).toBeNull();
  });
});

describe('home hero video progress milestones', () => {
  it('emits 25/50/75 once each, in order, including after a forward seek', () => {
    const track = createHomeVideoProgressTracker();
    expect(track(10, 100)).toEqual([]);
    expect(track(26, 100)).toEqual([25]);
    expect(track(27, 100)).toEqual([]);
    expect(track(80, 100)).toEqual([50, 75]);
    expect(track(30, 100)).toEqual([]);
  });

  it('emits 100 only at the real end, once', () => {
    const track = createHomeVideoProgressTracker();
    expect(track(98, 100)).toEqual([25, 50, 75]);
    expect(track(99.8, 100, true)).toEqual([100]);
    expect(track(100, 100, true)).toEqual([]);
  });

  it('ignores unknown durations before metadata is loaded', () => {
    const track = createHomeVideoProgressTracker();
    expect(track(5, Number.NaN)).toEqual([]);
    expect(track(5, 0)).toEqual([]);
  });
});

describe('home hero VideoObject structured data', () => {
  it('describes the committed video with its real files only when it is switched on', () => {
    const schema = buildHomeVideoObject(HOME_VIDEO);
    if (!HOME_VIDEO.enabled || !HOME_VIDEO.structuredData.enabled) {
      expect(schema).toBeNull();
      return;
    }
    expect(schema).toMatchObject({
      '@type': 'VideoObject',
      name: HOME_VIDEO.title,
      duration: 'PT3M17S',
      uploadDate: '2026-12-08',
      thumbnailUrl: ['https://maximusscpi.com/videos/maximusscpi-presentation-v1-vignette.webp'],
      contentUrl: 'https://maximusscpi.com/videos/maximusscpi-presentation-v1-1080p.mp4',
    });
  });

  it('is absent when any required real field is missing', () => {
    expect(buildHomeVideoObject(ready({ posterSrc: null }))).toBeNull();
    expect(buildHomeVideoObject(ready({ durationSeconds: null }))).toBeNull();
    expect(buildHomeVideoObject(ready({ enabled: false }))).toBeNull();
    expect(buildHomeVideoObject(ready({
      structuredData: { enabled: true, description: 'x', uploadDate: null },
    }))).toBeNull();
  });

  it('describes the real file with absolute URLs once everything is provided', () => {
    expect(buildHomeVideoObject(ready())).toMatchObject({
      '@type': 'VideoObject',
      name: HOME_VIDEO.title,
      duration: 'PT1M47S',
      uploadDate: '2026-12-15',
      thumbnailUrl: ['https://maximusscpi.com/videos/presentation-v1-poster.webp'],
      contentUrl: 'https://maximusscpi.com/videos/presentation-v1-1080p.mp4',
    });
  });
});

describe('home hero video tracking reaches the existing first-party funnel', () => {
  const videoEvents = [
    'home_video_impression',
    'home_video_started',
    'home_video_progress',
    'home_video_error',
    'hero_comparator_clicked',
  ];

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  });

  it('client event names and both server allowlists stay in sync', () => {
    const client = readFileSync(new URL('../utils/funnelAnalytics.ts', import.meta.url), 'utf8');
    const endpoint = readFileSync(new URL('../../netlify/functions/funnel-event.ts', import.meta.url), 'utf8');
    const legacy = readFileSync(new URL('../../netlify/functions/track-funnel-event.mts', import.meta.url), 'utf8');
    const union = client.match(/export type FunnelEventName =([\s\S]*?);/)?.[1] ?? '';
    const clientNames = [...union.matchAll(/'([a-z0-9_]+)'/g)].map((match) => match[1]);
    const endpointSet = endpoint.match(/const EVENTS = new Set\(\[([\s\S]*?)\]\);/)?.[1] ?? '';
    for (const name of clientNames) expect(endpointSet, name).toContain(`'${name}'`);
    for (const name of videoEvents) {
      expect(clientNames).toContain(name);
      expect(legacy).toContain(`'${name}'`);
    }
  });

  it('records a video milestone with the approved metadata keys only', async () => {
    const write = vi.fn(async () => new Response(null, { status: 201 }));
    vi.stubGlobal('fetch', write);
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-only-not-a-real-key';
    const { handler } = await import('../../netlify/functions/funnel-event');
    const call = (eventName: string, metadata: Record<string, unknown>) => handler({
      httpMethod: 'POST',
      headers: { origin: 'https://maximusscpi.com' },
      body: JSON.stringify({
        event_name: eventName,
        session_id: '622489bf-981b-4cee-b2ce-ea8ca988b724',
        path: '/',
        metadata,
      }),
    } as never, {} as never);

    for (const name of videoEvents) {
      const response = await call(name, { source: 'home_hero', action: 'presentation_v1', threshold: 50, measurement: 'exempt' });
      expect(response?.statusCode, name).toBe(204);
    }
    expect(write).toHaveBeenCalledTimes(videoEvents.length);
    const rejected = await call('home_video_progress', { video_url: 'https://example.com' });
    expect(rejected?.statusCode).toBe(400);
  });
});

describe('home tools showcase keeps the production dashboard and adds the section only with the video', () => {
  const showcase = readFileSync(new URL('../components/home/HomeToolsShowcase.tsx', import.meta.url), 'utf8');
  const home = readFileSync(new URL('../HomeApp.tsx', import.meta.url), 'utf8');

  it('hero variant reuses the exact production dashboard classes', () => {
    expect(showcase).toContain(
      "'mx-auto grid w-full max-w-2xl grid-cols-1 gap-3 lg:mx-0 lg:w-[128%] lg:max-w-none lg:-translate-x-8 lg:-translate-y-2.5 lg:grid-cols-12 lg:gap-3'",
    );
    expect(showcase).toContain("'relative h-full rounded-2xl border border-slate-700 bg-slate-800/95 shadow-xl shadow-black/20'");
    for (const span of ["compare: 'lg:col-span-7'", "analysis: 'lg:col-span-5'", "trend: 'lg:col-span-7'", "simulation: 'lg:col-span-5'"]) {
      expect(showcase).toContain(span);
    }
  });

  it('each section block links to an existing tool route', () => {
    for (const route of ['/comparateur-scpi/', '/analyses/', '/surveillance/', '/simulateurs/']) {
      expect(showcase).toContain(`href: '${route}'`);
    }
  });

  it('home renders the four blocks in the hero unless the video is shown, then in the tools section', () => {
    expect(home).toMatch(/showHeroVideo \? \([\s\S]*?<HomeHeroVideo[\s\S]*?\) : \([\s\S]*?<HomeToolsShowcase variant="hero" \/>/);
    expect(home).toMatch(/\{showHeroVideo && \([\s\S]*?id="outils-analyse"[\s\S]*?<HomeToolsShowcase[\s\S]*?variant="section"/);
    expect(home.indexOf('id="outils-analyse"')).toBeLessThan(home.indexOf('id="quiz-section"'));
    expect(home.match(/<HomeToolsShowcase/g)).toHaveLength(2);
  });
});
