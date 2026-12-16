// Imports a spreadsheet straight into a data folder (no window), for testing.
// Run:  set ELECTRON_RUN_AS_NODE=1 && electron scripts/seed.js <data dir> <file.xlsx> [user]
const fs = require('fs');
const path = require('path');
const { Store } = require('../lib/store');
const importer = require('../lib/importer');

const [dir, file, user = 'Seed'] = process.argv.slice(2);
const store = new Store(dir);
store.user = user;
const buf = fs.readFileSync(file);
const sheet = importer.bestSheet(importer.read(buf));
const mapping = importer.detect(sheet.headers);
const res = importer.importRecords(store, { categoryName: importer.categoryNameFromFile(file), fileHash: store.putFile(buf), fileName: path.basename(file), sheetName: sheet.name, mapping, records: importer.toRecords(sheet, mapping) });
console.log(res);
store.db.close();
