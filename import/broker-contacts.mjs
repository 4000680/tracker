const archiveStatuses = {
  new: 'new', sent: 'sent', replied: 'sent', negotiating: 'sent',
  won: 'agreed', agreed: 'agreed', deal: 'agreed',
  lost: 'closed', irrelevant: 'closed', closed: 'closed', declined: 'closed',
};

const weights = {new: 0, sent: 1, agreed: 2, closed: 2};

function normalize(text) {
  return (text ?? '').toLowerCase().replace(/ё/g, 'е')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function listingId(url) {
  return /_([0-9]+)(?:[?#].*)?$/.exec(url ?? '')?.[1];
}

function identityKeys(contact) {
  const keys = contact.ads.flatMap(({url}) => {
    const id = listingId(url);
    return id ? ['listing:' + id] : [];
  });
  for (const rawName of [contact.name, ...(contact.sellerNames ?? [])]) {
    const name = normalize(rawName);
    // Generic labels and disambiguated personal names don't identify an Avito seller.
    if (rawName.includes('·') || !name.includes(' ') ||
        /^(пользователь|частное лицо|продавец|таможенный брокер|оформление авто|эптс|сбктс|утильсбор)(?: |$)/u.test(name)) continue;
    for (const city of contact.cities.map(normalize).filter(Boolean)) {
      keys.push('seller:' + JSON.stringify([name, city]));
    }
  }
  return keys;
}

export function readFirstBrokerArchive(html) {
  // The original archive embeds its data as a single JSON array. Read it without running its scripts.
  const source = /^const DATA = (\[.*\]);\r?$/m.exec(html)?.[1];
  if (!source) throw new Error('Не найдены карточки архива «Брокеры»');
  return JSON.parse(source);
}

export function mergeBrokerContacts(current, archiveOne, archiveTwo) {
  const inputs = [
    ...current.map(contact => ({contact, source: 'current'})),
    ...archiveTwo.map(contact => ({contact, source: 'second'})),
    ...archiveOne.map(item => ({
      contact: {
        id: item.id, name: item.seller, cities: [item.city].filter(Boolean),
        ads: item.link ? [{url: item.link, city: item.city, views: item.views}] : [],
      },
      source: 'first',
    })),
  ];
  const owners = new Map();
  const parents = inputs.map((_, index) => index);
  function representative(index) {
    while (parents[index] !== index) index = parents[index];
    return index;
  }
  inputs.forEach(({contact}, index) => {
    for (const key of identityKeys(contact)) {
      if (!owners.has(key)) {
        owners.set(key, index);
        continue;
      }
      const first = representative(owners.get(key));
      const second = representative(index);
      parents[Math.max(first, second)] = Math.min(first, second);
    }
  });
  const groups = new Map();
  inputs.forEach(({contact, source}, index) => {
    const key = representative(index);
    if (!groups.has(key)) {
      groups.set(key, {...contact, ads: [], cities: [], records: [], seenAds: new Set()});
    }
    const group = groups.get(key);
    group.records.push({id: contact.id, source});
    group.cities.push(...contact.cities);
    for (const ad of contact.ads) {
      const key = listingId(ad.url) || ad.url;
      if (!group.seenAds.has(key)) {
        group.seenAds.add(key);
        group.ads.push(ad);
      }
    }
  });
  return [...groups.values()].map(({seenAds, ...contact}) =>
    ({...contact, cities: [...new Set(contact.cities)]}));
}

function normalizeEntry(entry) {
  if (typeof entry === 'string') return {status: 'sent', updatedAt: entry};
  const status = archiveStatuses[entry?.status];
  return entry && typeof entry === 'object' ? {...entry, status} : {};
}

export function brokerContactState(contact, states) {
  const current = [];
  const archived = [];
  for (const {id, source} of contact.records) {
    const entry = normalizeEntry(states[source]?.[id]);
    (source === 'current' ? current : archived).push(entry);
    if (source !== 'current') current.push(normalizeEntry(states.current?.[id]));
  }
  const override = current.find(entry => entry.status);
  const history = archived.filter(entry => entry.status && entry.status !== 'new').sort((a, b) => {
    const aDate = Date.parse(a.updatedAt);
    const bDate = Date.parse(b.updatedAt);
    if (Number.isFinite(aDate) && Number.isFinite(bDate) && aDate !== bDate) return bDate - aDate;
    return weights[b.status] - weights[a.status] ||
      Number(b.status === 'closed') - Number(a.status === 'closed');
  });
  const editedNote = current.find(entry => typeof entry.note === 'string');
  const notes = editedNote ? [editedNote.note] :
    [...new Set(archived.map(entry => entry.note).filter(note => typeof note === 'string' && note))];
  return {status: override?.status || history[0]?.status || 'new', note: notes.join(' / ')};
}
