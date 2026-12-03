import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {brokerContactState, mergeBrokerContacts, readFirstBrokerArchive} from '../import/broker-contacts.mjs';

const url = id => 'https://www.avito.ru/moskva/predlozheniya_uslug/service_' + id;
const current = (id, name, city, ...listings) =>
  ({id, name, cities: [city], ads: listings.map(id => ({url: url(id)}))});
const first = (id, seller, city, listing) => ({id, seller, city, link: url(listing)});

test('one card keeps current ID, archive aliases and alternative listings', () => {
  const [broker] = mergeBrokerContacts(
    [current('avito-10', 'Север Авто', 'Москва', 10)],
    [first('b_1', 'Север Авто', 'Москва', 12)],
    [current('crm-1', 'СЕВЕР-АВТО', 'Москва', 11, 12)],
  );
  assert.equal(broker.id, 'avito-10');
  assert.deepEqual(broker.ads.map(ad => ad.url), [url(10), url(11), url(12)]);
  assert.deepEqual(broker.records.map(record => record.id), ['avito-10', 'crm-1', 'b_1']);
});

test('listing ID matches changed slugs and names, generic names stay separate', () => {
  const newListing = current('avito-10', 'Владимир', 'Москва', 10);
  newListing.ads[0].url = 'https://www.avito.ru/moskva/other_title_10?x=1';
  const contacts = mergeBrokerContacts(
    [newListing, current('avito-20', 'Таможенный брокер', 'Москва', 20)],
    [first('b_1', 'Пользователь', 'Москва', 10), first('b_2', 'Таможенный брокер', 'Москва', 21)],
    [current('crm-3', 'Владимир', 'Москва', 31)],
  );
  assert.deepEqual(contacts.map(x => x.records.length), [2, 1, 1, 1]);
});

test('archive history distinguishes prior outreach, agreements and refusals', () => {
  const [broker] = mergeBrokerContacts(
    [current('avito-10', 'Север Авто', 'Москва', 10)],
    [first('b_1', 'Север Авто', 'Москва', 12)],
    [current('crm-1', 'Север Авто', 'Москва', 11)],
  );
  const firstState = {b_1: '2026-09-10'};
  assert.deepEqual(brokerContactState(broker, {first: firstState}), {status: 'sent', note: ''});
  const second = {'crm-1': {status: 'agreed', note: 'Договорились'}};
  assert.deepEqual(brokerContactState(broker, {first: firstState, second}), {status: 'agreed', note: 'Договорились'});
  assert.equal(brokerContactState(broker, {first: {b_1: {status: 'lost'}}}).status, 'closed');
  const currentState = {'avito-10': {status: 'new', note: ''}};
  assert.deepEqual(brokerContactState(broker, {first: firstState, second, current: currentState}), {status: 'new', note: ''});
});

test('reads existing published archive and merges both exports without changing them', () => {
  const localFile = path => readFileSync(new URL(path, import.meta.url), 'utf8');
  const first = readFirstBrokerArchive(localFile('../brokery.html'));
  const second = JSON.parse(localFile('../import/brokery2-data.json')).contacts;
  const docs = JSON.parse(localFile('../import/avito-nov2026.json')).docs;
  const merged = mergeBrokerContacts(docs, first, second);
  assert.ok(first.length && second.length && docs.length);
  assert.ok(merged.length < first.length + second.length + docs.length);
  assert.equal(merged.flatMap(card => card.records).length, first.length + second.length + docs.length);
  assert.equal(new Set(merged.map(card => card.id)).size, merged.length);
});
