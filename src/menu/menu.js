// C4 Menu Manager — categories, items, options, prices, availability, translations
// (FR-02 to FR-04, FR-12, FR-13, FR-24, FR-25).
'use strict';
const { AppError } = require('../errors');

function pick(lang, en, es) {
  return lang === 'es' && es ? es : en;
}

function createMenu(db) {
  function optionsFor(itemId, lang) {
    return db.prepare('SELECT * FROM item_options WHERE item_id = ? ORDER BY id').all(itemId).map((o) => ({
      id: o.id,
      group: o.group_name,
      name: pick(lang, o.name, o.name_es),
      priceDeltaCents: o.price_delta_cents,
    }));
  }

  function itemView(row, lang) {
    return {
      id: row.id,
      categoryId: row.category_id,
      name: pick(lang, row.name, row.name_es),
      description: pick(lang, row.description, row.description_es),
      priceCents: row.price_cents,
      allergens: row.allergens ? row.allergens.split(',').map((a) => a.trim()).filter(Boolean) : [],
      available: row.available === 1,
      options: optionsFor(row.id, lang),
    };
  }

  // The customer menu, grouped by category in display order (FR-02, FR-03).
  function getMenu(lang = 'en') {
    const cats = db.prepare('SELECT * FROM categories ORDER BY position, id').all();
    const items = db.prepare('SELECT * FROM items WHERE deleted = 0 ORDER BY id').all();
    return cats
      .map((c) => ({
        id: c.id,
        name: pick(lang, c.name, c.name_es),
        items: items.filter((i) => i.category_id === c.id).map((i) => itemView(i, lang)),
      }))
      .filter((c) => c.items.length > 0);
  }

  function getItemRow(itemId) {
    const row = db.prepare('SELECT * FROM items WHERE id = ? AND deleted = 0').get(Number(itemId));
    if (!row) throw new AppError(404, 'NO_ITEM', 'No such menu item');
    return row;
  }

  function getItem(itemId, lang = 'en') {
    return itemView(getItemRow(itemId), lang);
  }

  // Price of one unit with the chosen options. Throws if an option is not this item's,
  // or if two options of the same group are chosen.
  function unitPrice(itemId, optionIds = []) {
    const item = getItemRow(itemId);
    const options = db.prepare('SELECT * FROM item_options WHERE item_id = ?').all(item.id);
    const groups = new Set();
    let price = item.price_cents;
    for (const oid of optionIds) {
      const opt = options.find((o) => o.id === Number(oid));
      if (!opt) throw new AppError(400, 'BAD_OPTION', 'That option does not belong to this item');
      if (groups.has(opt.group_name)) throw new AppError(400, 'BAD_OPTION', `Choose only one ${opt.group_name}`);
      groups.add(opt.group_name);
      price += opt.price_delta_cents;
    }
    return price;
  }

  function optionsText(itemId, optionIds = []) {
    if (!optionIds.length) return '';
    const rows = db.prepare('SELECT * FROM item_options WHERE item_id = ?').all(Number(itemId));
    return optionIds.map((id) => rows.find((o) => o.id === Number(id))).filter(Boolean).map((o) => o.name).join(', ');
  }

  function setAvailability(itemId, available) {
    getItemRow(itemId);
    db.prepare('UPDATE items SET available = ? WHERE id = ?').run(available ? 1 : 0, Number(itemId));
    return getItem(itemId);
  }

  function validateItem(f) {
    if (!f.name || !String(f.name).trim()) throw new AppError(400, 'BAD_ITEM', 'Name is required');
    const price = Number(f.priceCents);
    if (!Number.isInteger(price) || price < 0) throw new AppError(400, 'BAD_ITEM', 'Price must be a whole number of cents, 0 or more');
    const cat = db.prepare('SELECT id FROM categories WHERE id = ?').get(Number(f.categoryId));
    if (!cat) throw new AppError(400, 'BAD_ITEM', 'Unknown category');
  }

  // Manager editing (FR-12). Photos are not supported (declared in P3 §2.2).
  function addItem(f) {
    validateItem(f);
    const r = db.prepare(`INSERT INTO items (category_id, name, name_es, description, description_es, price_cents, allergens)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(Number(f.categoryId), f.name.trim(), f.nameEs || null, f.description || '',
      f.descriptionEs || null, Number(f.priceCents), (f.allergens || []).join(','));
    const id = Number(r.lastInsertRowid);
    for (const o of f.options || []) {
      db.prepare('INSERT INTO item_options (item_id, group_name, name, name_es, price_delta_cents) VALUES (?, ?, ?, ?, ?)')
        .run(id, o.group, o.name, o.nameEs || null, Number(o.priceDeltaCents || 0));
    }
    return getItem(id);
  }

  function editItem(itemId, f) {
    const row = getItemRow(itemId);
    const merged = {
      categoryId: f.categoryId ?? row.category_id,
      name: f.name ?? row.name,
      priceCents: f.priceCents ?? row.price_cents,
    };
    validateItem(merged);
    db.prepare(`UPDATE items SET category_id = ?, name = ?, name_es = ?, description = ?, description_es = ?,
      price_cents = ?, allergens = ? WHERE id = ?`).run(Number(merged.categoryId), String(merged.name).trim(),
      f.nameEs ?? row.name_es, f.description ?? row.description, f.descriptionEs ?? row.description_es,
      Number(merged.priceCents), f.allergens ? f.allergens.join(',') : row.allergens, row.id);
    return getItem(row.id);
  }

  // Soft delete: past orders keep pointing at the item.
  function removeItem(itemId) {
    getItemRow(itemId);
    db.prepare('UPDATE items SET deleted = 1 WHERE id = ?').run(Number(itemId));
  }

  function listCategories() {
    return db.prepare('SELECT id, name, name_es AS nameEs FROM categories ORDER BY position, id').all();
  }

  return { getMenu, getItem, getItemRow, unitPrice, optionsText, setAvailability, addItem, editItem, removeItem, listCategories };
}

module.exports = { createMenu };
