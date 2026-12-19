import { expect, test } from 'bun:test';
import { joinScripts } from '../core/platform/pdf';

// Line boxes in PDF points: a body line 20–32, a superscript raised to 27–35, a subscript lowered to 17–25, and the next
// body line well below.
const body = { bottom: 20, top: 32 };

test('a raised or lowered glyph on its own line joins the line it belongs to', () => {
  const raw = 'Nc\r\n2\r\n个电子\r\nnext line';
  expect(joinScripts(raw, [body, { bottom: 27, top: 35 }, body, { bottom: 0, top: 12 }])).toBe('Nc2个电子\nnext line');
  expect(joinScripts('x\r\ni\r\n= 0', [body, { bottom: 17, top: 25 }, body])).toBe('xi= 0');
});

test('separate lines, blank lines and lines without visible glyphs keep their breaks', () => {
  expect(joinScripts('first\nsecond', [body, { bottom: 0, top: 12 }])).toBe('first\nsecond');
  expect(joinScripts('first\n\nsecond', [body, null, { bottom: 0, top: 12 }])).toBe('first\n\nsecond');
});

test('boxes that do not match the lines leave the text as PDFium wrote it', () => {
  expect(joinScripts('a\r\nb', [body])).toBe('a\nb');
});
