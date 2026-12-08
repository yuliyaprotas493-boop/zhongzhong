import { expect, test } from 'bun:test';
import { KEY } from '../src/wanshi/text/storageKeys';
import { paperScene, readBackground } from '../src/wanshi/ui/paperScene';

function readSavedBackground(saved: unknown) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (key: string) => key === KEY.background ? JSON.stringify(saved) : null },
  });
  try {
    return readBackground();
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
}

test('legacy color preferences render the plain paper background', () => {
  const background = readSavedBackground({ mode: 'color', color: 'midnight-indigo', blur: 24 });
  expect(background).toEqual({ mode: 'plain', blur: 4 });
  expect(paperScene(false, background, background.blur)['--scene-image']).toBe('none');
  expect(paperScene(false, background, background.blur)['--scene-wash']).toBe('none');
});

test('saved image and plain blur preferences are preserved', () => {
  const image = 'data:image/png;base64,AA==';
  const background = readSavedBackground({ mode: 'image', image, blur: 12 });
  expect(background).toEqual({ mode: 'image', image, blur: 12 });
  expect(paperScene(false, background, background.blur)).toMatchObject({
    '--scene-image': `url("${image}")`,
    '--scene-filter': 'blur(12px)',
  });
  expect(readSavedBackground({ mode: 'gate', blur: 8 })).toEqual({ mode: 'plain', blur: 8 });
});

test('IndexedDB background reference is read as an image with the zz-user-bg fallback', () => {
  const background = readSavedBackground({ mode: 'image', assetId: 'bg-abc123', blur: 8 });
  expect(background).toEqual({ mode: 'image', image: '', assetId: 'bg-abc123', blur: 8 });
  expect(paperScene(false, background, background.blur)).toMatchObject({
    '--scene-image': 'var(--zz-user-bg, none)',
    '--scene-filter': 'blur(8px)',
  });
  // 没 assetId、也没图的 image 记录不是合法背景，按默认纯色处理。
  expect(readSavedBackground({ mode: 'image', blur: 8 })).toEqual({ mode: 'plain', blur: 4 });
});
