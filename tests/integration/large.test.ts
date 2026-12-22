import { createDemoProvider } from '@mailnest/demo-provider';
import { groupMail, NO_CORRECTIONS } from '@mailnest/core';
import { expect, it } from 'vitest';
import { MailService } from '../../apps/desktop/src/main/mail-service';
import { message } from '../unit/helpers';

it('stays quick with 10,000 messages and 60 groups', async () => {
  const messages = Array.from({ length: 10_000 }, (_, index) => message(`m${index}`, `a@s${index % 90}.example`, { internalDateMs: index % 500, unread: index % 3 === 0 }));
  const service = new MailService({ createDemo: () => ({ ...createDemoProvider(), load: async (sink) => sink.apply({ upserts: messages, removedIds: [] }) }) });
  await service.startDemo();
  for (let index = 0; index < 60; index += 1) service.create({ name: `Group ${index}`, senders: [`s${index}.example`], includeSubdomains: false, subjectPhrases: [], messageIds: [] });
  const started = performance.now();
  const listing = service.list({ view: { kind: 'inbox' }, mode: 'grouped', search: null });
  const took = performance.now() - started;
  const shown = listing.rows.flatMap((row) => (row.type === 'group' ? row.items.map((item) => item.id) : [row.item.id]));
  expect(new Set(shown).size).toBe(10_000);
  expect(listing.rows.filter((row) => row.type === 'group')).toHaveLength(60);
  console.log(`Listing 10,000 messages took ${Math.round(took)} ms`);
  expect(took).toBeLessThan(1500);
}, 20_000);

it('sorts 10,000 messages into automatic groups quickly', () => {
  const messages = Array.from({ length: 10_000 }, (_, index) => message(`m${index}`, `a@mail.s${index % 300}.example`));
  const started = performance.now();
  const { auto, membership } = groupMail(messages, [], NO_CORRECTIONS, { automatic: true, owner: null });
  const took = performance.now() - started;
  console.log(`Automatic grouping of 10,000 messages took ${Math.round(took)} ms`);
  expect(auto).toHaveLength(300);
  expect([...membership.values()].every((entry) => entry.groupId?.startsWith('auto:'))).toBe(true);
  expect(took).toBeLessThan(3000);
}, 20_000);
