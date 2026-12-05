import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CROSS_ORIGIN_PLACEHOLDER, DEFAULT_SCENE_ID, DEFAULT_SPACE_ID, THEME_PRESETS,
  buildEmbedUrl, buildHostSnippet, cloneTheme, defaultTheme, formatJson,
  summarizeEvent, withAccent,
} from '../src/demo/hostTools.js';

const HEX = /^#[0-9a-fA-F]{6}$/;

test('theme presets expose valid brand tokens and defensive copies', () => {
  assert.equal(new Set(THEME_PRESETS.map(preset => preset.id)).size, THEME_PRESETS.length);
  for (const preset of THEME_PRESETS) {
    assert.ok(preset.label);
    assert.ok(preset.theme.brand.name);
    assert.ok(preset.theme.brand.logoText);
    for (const value of Object.values(preset.theme.palette)) {
      assert.match(value, HEX, `${preset.id} palette`);
    }
  }

  const first = defaultTheme();
  first.brand.name = '被改掉';
  first.palette.accent = '#000000';
  assert.notEqual(THEME_PRESETS[0].theme.brand.name, '被改掉');
  assert.notEqual(THEME_PRESETS[0].theme.palette.accent, '#000000');

  const accented = withAccent(first, '#2563eb');
  assert.equal(accented.palette.accent, '#2563eb');
  assert.equal(first.palette.accent, '#000000');
});

test('buildEmbedUrl always points at embed.html with embed=/space=/scene=', () => {
  const url = buildEmbedUrl('https://show.example.com/app/pages/demo.html');
  assert.equal(url, `https://show.example.com/app/pages/embed.html?embed=1&space=${DEFAULT_SPACE_ID}&scene=${DEFAULT_SCENE_ID}`);

  const relative = buildEmbedUrl('http://127.0.0.1:5173/host-minimal.html', {
    space: 'custom-space',
    scene: 'office',
  });
  assert.equal(relative, 'http://127.0.0.1:5173/embed.html?embed=1&space=custom-space&scene=office');

  const cross = buildEmbedUrl('https://show.example.com/demo.html', { origin: CROSS_ORIGIN_PLACEHOLDER });
  assert.equal(new URL(cross).searchParams.get('origin'), CROSS_ORIGIN_PLACEHOLDER);
});

test('same-origin snippet creates a guarded iframe without an origin param', () => {
  const embedUrl = 'https://show.example.com/embed.html?embed=1&space=f11-office&scene=showroom';
  const snippet = buildHostSnippet({
    embedUrl,
    theme: { brand: { name: 'F11' }, palette: { accent: '#b4552f' } },
    mode: 'same',
  });
  assert.match(snippet, /getElementById\('f11-mount'\)/);
  assert.match(snippet, /event\.source !== frame\.contentWindow/);
  assert.match(snippet, /event\.origin !== embedOrigin/);
  assert.match(snippet, /type: 'f11:init'/);
  assert.match(snippet, /f11:event/);
  assert.match(snippet, /frame\.src = url\.href;/);
  assert.ok(!snippet.includes("searchParams.set('origin'"), 'same-origin must not need origin');
  assert.ok(!snippet.includes('&amp;'), 'iframe URL is built in JS, no HTML entity needed');
});

test('cross-origin snippet derives the allowlisted origin at runtime', () => {
  const snippet = buildHostSnippet({
    embedUrl: 'https://embed.example.com/embed.html?embed=1&space=f11-office&scene=showroom',
    theme: defaultTheme(),
    mode: 'cross',
  });
  assert.match(snippet, /url\.searchParams\.set\('origin', location\.origin\)/);
  assert.match(snippet, /跨域/);
});

test('snippet escapes closing script tags inside theme strings', () => {
  const snippet = buildHostSnippet({
    embedUrl: 'https://show.example.com/embed.html',
    theme: { brand: { name: '</script><img src=x onerror=alert(1)>' }, palette: { accent: '#ffffff' } },
    mode: 'same',
  });
  assert.ok(!snippet.includes('</script><img'), 'theme text must not close the host script');
  assert.match(snippet, /\\u003c\/script>/);
});

test('summarizeEvent renders readable join / interact / sceneChange / status lines', () => {
  assert.deepEqual(
    summarizeEvent('join', { name: '访客 A', sceneId: 'showroom', sessionId: 'abcdef123456' }),
    { title: 'join · 访客 A', detail: '场景 showroom · session abcdef12' },
  );
  assert.deepEqual(
    summarizeEvent('interact', {
      sceneId: 'showroom', objectId: 'spot-b', action: 'toggle', state: { 'spot-b': false },
    }),
    { title: 'interact · spot-b · toggle', detail: 'spot-b=false · showroom' },
  );
  assert.deepEqual(
    summarizeEvent('sceneChange', { sceneId: 'rooftop', label: '天台' }),
    { title: 'sceneChange · 天台', detail: 'sceneId=rooftop' },
  );
  assert.deepEqual(
    summarizeEvent('status', { text: '连接多人房间…', online: false }),
    { title: 'status · 连接多人房间…', detail: 'online=false' },
  );
  assert.deepEqual(
    summarizeEvent('peers', { peers: [{ name: 'A' }, { name: 'B' }] }),
    { title: 'peers · 2 人', detail: 'A、B' },
  );
  assert.deepEqual(
    summarizeEvent('error', { code: 'webgl-unavailable', message: '3D 视图不可用' }),
    { title: 'error · webgl-unavailable', detail: '3D 视图不可用' },
  );
  assert.equal(summarizeEvent('mystery', { a: 1 }).title, 'mystery');
  assert.equal(summarizeEvent('status', null).title, 'status · ');
});

test('formatJson is tolerant and truncates long payloads', () => {
  assert.equal(formatJson(null), '');
  assert.equal(formatJson('hi'), 'hi');
  assert.equal(formatJson({ a: 1 }), '{"a":1}');
  assert.equal(formatJson({ text: 'x'.repeat(40) }, 12).endsWith('…'), true);
  assert.equal(formatJson(undefined), '');
});

test('cloneTheme never shares nested objects with the source', () => {
  const source = defaultTheme();
  const copy = cloneTheme(source);
  copy.brand.logoText = 'X';
  copy.palette.text = '#ffffff';
  assert.notEqual(source.brand.logoText, 'X');
  assert.notEqual(source.palette.text, '#ffffff');
});