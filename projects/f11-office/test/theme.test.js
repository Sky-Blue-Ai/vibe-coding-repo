import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  DEFAULT_THEME, applyAccentColor, applyTheme, isSafeLogoUrl, registerAccentMaterial,
  resolveTheme, themeCssVariables,
} from '../src/builders/theme.js';

function fakeRoot() {
  const values = new Map();
  const docValues = new Map();
  const attributes = new Map();
  const nodes = {
    '#brand-logo': {
      hidden: true,
      src: '',
      alt: '',
      removeAttribute(name) { if (name === 'src') this.src = ''; },
    },
    '#brand-logo-text': { textContent: '', hidden: false },
    '#brand-name': { textContent: '', hidden: false },
  };
  const meta = {
    setAttribute(name, value) { attributes.set(name, value); },
    getAttribute(name) { return attributes.get(name); },
  };
  const documentElement = {
    style: {
      setProperty(name, value) { docValues.set(name, value); },
      getPropertyValue(name) { return docValues.get(name) ?? ''; },
    },
  };
  const root = {
    style: {
      setProperty(name, value) { values.set(name, value); },
      getPropertyValue(name) { return values.get(name) ?? ''; },
      removeProperty(name) { values.delete(name); },
    },
    ownerDocument: {
      documentElement,
      querySelector(selector) { return selector === 'meta[name="theme-color"]' ? meta : null; },
    },
    querySelector(selector) { return nodes[selector] ?? null; },
    dataset: {},
  };
  return { root, nodes, values, docValues, attributes };
}

test('resolveTheme merges partial token patches with the config baseline', () => {
  const base = resolveTheme({
    brand: { name: 'Base', logoText: 'B' },
    palette: { accent: '#112233', background: '#eeeeee', surface: '#ffffff', text: '#111111' },
  });
  const next = resolveTheme(base, {
    brand: { name: 'Next', logoUrl: '/logo.png' },
    palette: { accent: '#ff0066' },
  });
  assert.equal(next.brand.name, 'Next');
  assert.equal(next.brand.logoText, 'B', 'unspecified brand fields keep the baseline');
  assert.equal(next.brand.logoUrl, '/logo.png');
  assert.equal(next.palette.accent, '#ff0066');
  assert.equal(next.palette.background, '#eeeeee', 'unspecified palette fields keep the baseline');
});

test('resolveTheme rejects invalid colors, unknown fields and unsafe logo URLs', () => {
  assert.throws(() => resolveTheme(DEFAULT_THEME, { palette: { accent: 'orange' } }), /accent.*hex/);
  assert.throws(() => resolveTheme(DEFAULT_THEME, { palette: { tone: '#ffffff' } }), /未知主题字段/);
  assert.throws(() => resolveTheme(DEFAULT_THEME, { brand: { monogram: 'V' } }), /未知主题字段/);
  assert.throws(
    () => resolveTheme(DEFAULT_THEME, { brand: { logoUrl: 'javascript:alert(1)' } }),
    /logoUrl/,
  );
  assert.equal(isSafeLogoUrl('/office-sky.jpg'), true);
  assert.equal(isSafeLogoUrl('https://example.com/logo.png'), true);
  assert.equal(isSafeLogoUrl('data:image/png;base64,AAAA'), false);
  assert.equal(isSafeLogoUrl('javascript:alert(1)'), false);
  assert.equal(isSafeLogoUrl('//evil.example/logo.png'), false);
});

test('themeCssVariables exposes exactly the four palette tokens', () => {
  const theme = resolveTheme(DEFAULT_THEME, {
    palette: { accent: '#010203', background: '#111213', surface: '#212223', text: '#313233' },
  });
  assert.deepEqual(themeCssVariables(theme), {
    '--f11-accent': '#010203',
    '--f11-background': '#111213',
    '--f11-surface': '#212223',
    '--f11-text': '#313233',
  });
});

test('applyTheme writes CSS variables and brand text without injecting markup', () => {
  const { root, nodes, values, docValues, attributes } = fakeRoot();
  const theme = resolveTheme(DEFAULT_THEME, {
    brand: { name: '<b>Brand</b>', logoText: '<script>x</script>', logoUrl: '/logo.png' },
    palette: { accent: '#123456', background: '#abcdef' },
  });
  applyTheme(root, theme);

  assert.equal(values.get('--f11-accent'), '#123456');
  assert.equal(values.get('--f11-background'), '#abcdef');
  assert.equal(docValues.get('--f11-accent'), '#123456', 'document root variables are updated too');
  // 品牌文字走 textContent：尖括号原样显示，不会变成 HTML。
  assert.equal(nodes['#brand-logo-text'].textContent, '<script>x</script>');
  assert.equal(nodes['#brand-name'].textContent, '<b>Brand</b>');
  assert.equal(nodes['#brand-logo'].src, '/logo.png');
  assert.equal(nodes['#brand-logo'].hidden, false);
  assert.equal(attributes.get('content'), '#abcdef');
});

test('applyAccentColor updates registered shared materials', () => {
  const material = registerAccentMaterial(new THREE.MeshStandardMaterial({
    color: '#000000', emissive: '#000000',
  }));
  const basic = registerAccentMaterial(new THREE.MeshBasicMaterial({ color: '#000000' }));
  applyAccentColor('#a1b2c3');
  assert.equal(material.color.getHexString(), 'a1b2c3');
  assert.equal(material.emissive.getHexString(), 'a1b2c3');
  assert.equal(basic.color.getHexString(), 'a1b2c3');
});