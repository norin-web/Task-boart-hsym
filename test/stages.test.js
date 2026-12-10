// «Изменить этапы» → «Добавить этап»: без повторов (была «Интеграция» дважды и трижды).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stageOptions, stageDef } from '../web/src/stages.js';
import { DEFAULT_FLOWS } from '../web/src/backend.js';

const titles = list => list.map(x => x.title);

test('свой флоу юнита с «Интеграцией» под своим ключом — одна строка', () => {
  const flows = {
    update: [
      { key: 'design', title: 'Design' }, { key: 's1', title: 'Animation' }, { key: 's2', title: 'Интеграция' },
      { key: 'release', title: 'Релиз', release: true },
    ],
    new_app: [{ key: 's3', title: 'PW/ASO/Icon' }, { key: 'store', title: 'Метаданные' }, { key: 's4', title: ' интеграция ' }],
  };
  const got = stageOptions(flows, 'update', [{ step: 'design', name: 'Design' }, { step: 's1', name: 'Animation' }]);
  assert.deepEqual(titles(got), ['Интеграция', 'PW/ASO/Icon', 'Метаданные', 'Релиз']);
  assert.equal(got[0].key, 's2', 'берём этап своего флоу — с его позицией');
});

test('этап уже в запросе под другим ключом — не предлагаем', () => {
  const flows = { update: [{ key: 's2', title: 'Интеграция' }], new_app: [] };
  assert.deepEqual(titles(stageOptions(flows, 'update', [{ step: 'integr', name: 'Интеграция' }, { step: 'release', name: 'Release' }])), []);
});

test('в карточке этап назван по-английски («Integration») — русская «Интеграция» из флоу не предлагается', () => {
  const flows = { update: [{ key: 's2', title: 'Интеграция' }, { key: 's5', title: 'Моушн дизайн' }], new_app: [] };
  assert.deepEqual(titles(stageOptions(flows, 'update', [{ step: 'integr', name: 'Integration' }, { step: 's9', name: 'Motion Design' }, { step: 'release', name: 'Release' }])), []);
});

test('флоу по умолчанию: апдейт без интеграции — она одна, релиза нет', () => {
  const got = stageOptions(DEFAULT_FLOWS, 'update', ['design', 'ios', 'qa', 'release'].map(step => ({ step })));
  assert.equal(titles(got).filter(t => t === 'Интеграция').length, 1);
  assert.ok(!got.some(x => x.key === 'release'));
  assert.equal(new Set(got.map(x => x.key)).size, got.length);
});

test('меню и addStage берут один вариант этапа: свой флоу, потом New App юнита, потом по умолчанию', () => {
  const flows = { update: [{ key: 'design', title: 'Design' }], new_app: [{ key: 'ios', title: 'iOS (юнит)', positionId: 'p_unit' }] };
  for (const o of stageOptions(flows, 'update', [{ step: 'design', name: 'Design' }])) {
    assert.equal(stageDef(flows, DEFAULT_FLOWS, 'update', o.key).def.title, o.title, o.key);
  }
  assert.equal(stageDef(flows, DEFAULT_FLOWS, 'update', 'ios').def.positionId, 'p_unit');
  assert.equal(stageDef(flows, DEFAULT_FLOWS, 'update', 'integr').def.positionId, 'd_ios');
  assert.equal(stageDef(flows, DEFAULT_FLOWS, 'update', 'nope'), null);
});

test('запрос разложен без релиза — «Релиз» последним пунктом; есть релиз — не предлагаем', () => {
  const flows = { update: [{ key: 'design', title: 'Design' }, { key: 'release', title: 'Релиз', release: true }], new_app: [] };
  const done = [{ step: 'design', name: 'Design' }, { step: 'integr', name: 'Integration' }];
  assert.deepEqual(stageOptions(flows, 'update', done).at(-1), { key: 'release', title: 'Релиз' });
  assert.ok(!stageOptions(flows, 'update', [...done, { step: 'release', name: 'Release' }]).some(x => x.key === 'release'));
});
