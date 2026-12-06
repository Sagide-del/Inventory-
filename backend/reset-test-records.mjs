import {backup} from 'node:sqlite';
import {mkdirSync,chmodSync} from 'node:fs';
import {dirname,join} from 'node:path';

const operation = 'medistra-opening-reset-2026-12-06';

export async function resetTestRecords(db,filename) {
  db.exec('CREATE TABLE IF NOT EXISTS maintenance_runs (id TEXT PRIMARY KEY)');
  const completed = db.prepare('SELECT id FROM maintenance_runs WHERE id=?');
  if (completed.get(operation)) return true;
  const directory = join(dirname(filename),'private-backups');
  mkdirSync(directory,{mode:0o700,recursive:true});
  const snapshot = join(directory,operation + '-' + Date.now() + '.sqlite');
  await backup(db,snapshot);
  chmodSync(snapshot,0o600);

  db.exec('BEGIN IMMEDIATE');
  try {
    const state = JSON.parse(db.prepare('SELECT state FROM workspace WHERE id=1').get().state);
    state.numberOffsets = {
      quotes:(state.numberOffsets?.quotes || 0) + state.quotes.length,
      sales:(state.numberOffsets?.sales || 0) + state.sales.length
    };
    for (const register of ['products','quotes','sales','receipts','rentals']) state[register] = [];
    db.exec('DELETE FROM care_appointments; DELETE FROM care_visits; DELETE FROM patients;');
    db.prepare('UPDATE workspace SET state=? WHERE id=1').run(JSON.stringify(state));
    db.prepare('INSERT INTO maintenance_runs VALUES (?)').run(operation);
    db.exec('COMMIT');
    return true;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
