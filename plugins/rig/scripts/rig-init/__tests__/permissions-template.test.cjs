#!/usr/bin/env node
/** Tests for permissions-template.json: shape, no duplicates, and parity with the dev settings (one list, two homes). */
const { describe, it } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..', '..', '..');
const template = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'permissions-template.json'), 'utf8'));

describe('permissions-template.json', () => {
  it('holds only ask and deny string rules, without duplicates, and nothing that allows', () => {
    assert.deepStrictEqual(Object.keys(template.permissions).sort(), ['ask', 'deny']);
    assert.deepStrictEqual(Object.keys(template).sort(), ['_comment', 'permissions', 'retire']);
    for (const list of ['ask', 'deny']) {
      const rules = template.permissions[list];
      assert.ok(rules.length > 0 && rules.every((r) => typeof r === 'string' && /^(Read|Edit)\(.+\)$/.test(r)), list);
      assert.strictEqual(new Set(rules).size, rules.length, `${list} has duplicates`);
    }
  });

  it('covers the secret files and build dirs the red team named', () => {
    const { ask, deny } = template.permissions;
    for (const rule of ['Read(**/.env)', 'Read(**/*.pem)', 'Read(**/id_rsa*)', 'Edit(**/.env)']) assert.ok(ask.includes(rule), rule);
    for (const rule of ['Read(**/.venv/**)', 'Edit(**/node_modules/**)', 'Edit(**/coverage/**)']) assert.ok(deny.includes(rule), rule);
    // every secret Read rule has its Edit twin; dependency output is ask to read, deny to edit
    for (const r of ask.filter((x) => x.startsWith('Read(') && !/node_modules|coverage/.test(x))) assert.ok(ask.includes(`Edit(${r.slice(5)}`), r);
    for (const rule of ['Read(**/node_modules/**)', 'Read(**/coverage/**)']) assert.ok(ask.includes(rule) && !deny.includes(rule), rule);
    assert.deepStrictEqual(template.retire, { deny: ['Read(**/node_modules/**)', 'Read(**/coverage/**)'] });
  });

  it('matches the permissions of the repo dev settings', () => {
    const dev = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude', 'settings.json'), 'utf8'));
    assert.deepStrictEqual(dev.permissions, template.permissions);
  });
});
