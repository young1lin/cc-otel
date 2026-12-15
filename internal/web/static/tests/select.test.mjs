import test from 'node:test';
import assert from 'node:assert/strict';
import { matchingOptions, pickerPosition } from '../js/select.js';

const options = [
    { value: '', label: 'All Models' },
    { value: 'glm-4.7', label: 'GLM-4.7' },
    { value: 'glm-flash', label: 'glm-5.3-flash' },
    { value: 'deepseek', label: 'deepseek-v4.1-flash' },
];

test('search matches multiple words without altering labels, values or source order', () => {
    assert.deepEqual(matchingOptions(options, '  '), options);
    assert.deepEqual(matchingOptions(options, 'GLm'), options.slice(1, 3));
    assert.deepEqual(matchingOptions(options, ' flash  GLM '), [options[2]]);
    assert.deepEqual(matchingOptions(options, 'all'), [options[0]]);
    assert.deepEqual(matchingOptions(options, 'missing'), []);
});

test('inline search shares both edges and the bottom seam with its list', () => {
    const pos = pickerPosition({ width: 240, right: 950, top: 120, bottom: 150 },
        { width: 1000, height: 800 }, 220, 268, true);
    assert.equal(pos.joined, true);
    assert.deepEqual(pos.style, { left: '710px', top: '150px', bottom: 'auto', width: '240px', maxHeight: '268px' });
});

test('inline search joins the upper edge when the menu opens upwards', () => {
    const pos = pickerPosition({ width: 270, right: 710, top: 640, bottom: 670 },
        { width: 850, height: 720 }, 220, 268, true);
    assert.equal(pos.joined, true);
    assert.equal(pos.flip, true);
    assert.equal(pos.style.bottom, '80px');
});

test('picker flips above the trigger and fits a narrow viewport', () => {
    const pos = pickerPosition({ width: 110, right: 122, top: 240, bottom: 270 },
        { width: 300, height: 370 }, 306, 268, true);
    assert.equal(pos.joined, false);
    assert.deepEqual(pos.style, { left: '10px', top: 'auto', bottom: '134px', width: '280px', maxHeight: '226px' });
});

test('picker respects a wide field and the available space on the larger side', () => {
    const pos = pickerPosition({ width: 330, right: 480, top: 100, bottom: 130 },
        { width: 480, height: 320 }, 306, 309);
    assert.equal(pos.style.left, '140px');
    assert.equal(pos.style.top, '134px');
    assert.equal(pos.style.width, '330px');
    assert.equal(pos.style.maxHeight, '176px');
});
